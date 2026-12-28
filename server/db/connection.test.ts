import { describe, it, expect, beforeEach } from 'vitest'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { setupTestDb } from '../__tests__/helpers/testDb.js'
import { bindNamedParams, runNamed, getNamed, allNamed, getDb, runMigrations, _resetDb } from './connection.js'
import { createFeed } from './feeds.js'

beforeEach(() => {
  setupTestDb()
})

// --- local database pragmas ---

describe('openDb pragmas for a local file', () => {
  it('waits for a busy database and pairs WAL with synchronous=NORMAL', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'oksskolten-db-'))
    try {
      _resetDb(`file:${path.join(dir, 'rss.db')}`)
      const pragma = (name: string) =>
        Object.values(getDb().prepare(`PRAGMA ${name}`).get() as Record<string, unknown>)[0]
      expect(pragma('journal_mode')).toBe('wal')
      expect(pragma('busy_timeout')).toBe(5000)
      // 1 = NORMAL
      expect(pragma('synchronous')).toBe(1)
    } finally {
      setupTestDb()
      fs.rmSync(dir, { recursive: true, force: true })
    }
  })
})

// --- bindNamedParams ---

describe('bindNamedParams', () => {
  it('replaces named params with positional placeholders', () => {
    const result = bindNamedParams('SELECT * FROM t WHERE a = @foo AND b = @bar', { foo: 1, bar: 'x' })
    expect(result.sql).toBe('SELECT * FROM t WHERE a = ? AND b = ?')
    expect(result.args).toEqual([1, 'x'])
  })

  it('handles same param used multiple times', () => {
    const result = bindNamedParams('SELECT * FROM t WHERE a = @foo OR b = @foo', { foo: 42 })
    expect(result.sql).toBe('SELECT * FROM t WHERE a = ? OR b = ?')
    expect(result.args).toEqual([42, 42])
  })

  it('throws on missing parameter', () => {
    expect(() => bindNamedParams('SELECT * FROM t WHERE a = @missing', {}))
      .toThrow('Missing SQL parameter: missing')
  })

  it('handles params with underscores', () => {
    const result = bindNamedParams('SELECT * FROM t WHERE col = @my_param', { my_param: 'val' })
    expect(result.sql).toBe('SELECT * FROM t WHERE col = ?')
    expect(result.args).toEqual(['val'])
  })

  it('returns original SQL when no params present', () => {
    const result = bindNamedParams('SELECT 1', {})
    expect(result.sql).toBe('SELECT 1')
    expect(result.args).toEqual([])
  })
})

// --- runNamed / getNamed / allNamed ---

describe('runNamed', () => {
  it('executes an INSERT with named params', () => {
    getDb().exec('CREATE TABLE test_rn (id INTEGER PRIMARY KEY, val TEXT)')
    runNamed('INSERT INTO test_rn (val) VALUES (@v)', { v: 'hello' })
    const row = getDb().prepare('SELECT val FROM test_rn').get() as { val: string }
    expect(row.val).toBe('hello')
  })
})

describe('getNamed', () => {
  it('returns a single row', () => {
    getDb().exec('CREATE TABLE test_gn (id INTEGER PRIMARY KEY, val TEXT)')
    getDb().prepare('INSERT INTO test_gn (val) VALUES (?)').run('world')
    const row = getNamed<{ val: string }>('SELECT val FROM test_gn WHERE val = @v', { v: 'world' })
    expect(row.val).toBe('world')
  })

  it('returns undefined when no match', () => {
    getDb().exec('CREATE TABLE test_gn2 (id INTEGER PRIMARY KEY, val TEXT)')
    const row = getNamed<{ val: string }>('SELECT val FROM test_gn2 WHERE val = @v', { v: 'nope' })
    expect(row).toBeUndefined()
  })
})

describe('allNamed', () => {
  it('returns all matching rows', () => {
    getDb().exec('CREATE TABLE test_an (id INTEGER PRIMARY KEY, val TEXT)')
    getDb().prepare('INSERT INTO test_an (val) VALUES (?)').run('a')
    getDb().prepare('INSERT INTO test_an (val) VALUES (?)').run('b')
    const rows = allNamed<{ val: string }>('SELECT val FROM test_an WHERE val IN (@v1, @v2)', { v1: 'a', v2: 'b' })
    expect(rows).toHaveLength(2)
  })
})

// --- runMigrations ---

describe('runMigrations', () => {
  it('creates _migrations table', () => {
    // setupTestDb already runs migrations, so _migrations should exist
    const tables = getDb()
      .prepare("SELECT name FROM sqlite_master WHERE type='table' AND name='_migrations'")
      .all() as { name: string }[]
    expect(tables).toHaveLength(1)
  })

  it('is idempotent — running twice does not fail', () => {
    expect(() => runMigrations()).not.toThrow()
  })

  it('records applied migrations', () => {
    const applied = getDb().prepare('SELECT name FROM _migrations').all() as { name: string }[]
    expect(applied.length).toBeGreaterThan(0)
  })

  it('url_normalize_v1 canonicalizes legacy article URLs (consecutive slashes, lowercase percent-hex)', () => {
    // Reproduce a legacy DB: fresh schema + migrations applied, then LEGACY non-canonical URLs
    // inserted directly (bypassing insertArticle, which now normalizes on save).
    const feed = createFeed({ name: 'X', url: 'https://x.example' })
    const db = getDb()
    db.prepare(
      "INSERT INTO articles (feed_id, category_id, title, url, published_at) VALUES (?, NULL, 'a', 'https://x.example//kiji/horai', '2025-01-01T00:00:00Z')"
    ).run(feed.id)
    db.prepare(
      "INSERT INTO articles (feed_id, category_id, title, url, published_at) VALUES (?, NULL, 'b', 'https://x.example/%e8%a8%98', '2025-01-01T00:00:00Z')"
    ).run(feed.id)

    // Pretend the URL normalization migration hasn't run yet, then run it.
    db.prepare("DELETE FROM _migrations WHERE name = 'url_normalize_v1'").run()
    runMigrations()

    const urls = (db.prepare('SELECT url FROM articles ORDER BY id').all() as { url: string }[]).map(r => r.url)
    expect(urls).toContain('https://x.example/kiji/horai')        // // collapsed
    expect(urls).toContain('https://x.example/%E8%A8%98')          // percent-hex uppercased
    // Idempotent: running again doesn't throw or duplicate.
    expect(() => runMigrations()).not.toThrow()
  })

  it('url_normalize_v1 dedupes rows that collapse onto the same canonical URL', () => {
    const feed = createFeed({ name: 'X', url: 'https://x.example' })
    const db = getDb()
    // Same article stored under two spellings (a pre-existing duplicate in legacy DB).
    db.prepare(
      "INSERT INTO articles (feed_id, category_id, title, url, published_at) VALUES (?, NULL, 'legacy-//','https://x.example//kiji/a', '2025-01-01T00:00:00Z')"
    ).run(feed.id)
    db.prepare(
      "INSERT INTO articles (feed_id, category_id, title, url, published_at) VALUES (?, NULL, 'legacy-/','https://x.example/kiji/a', '2025-01-01T00:00:00Z')"
    ).run(feed.id)

    db.prepare("DELETE FROM _migrations WHERE name = 'url_normalize_v1'").run()
    // Should not throw on the UNIQUE(url) collision: it keeps one row and drops the other.
    expect(() => runMigrations()).not.toThrow()

    const rows = db.prepare("SELECT url FROM articles WHERE url = 'https://x.example/kiji/a'").all() as { url: string }[]
    expect(rows).toHaveLength(1) // exactly one survives
  })

  describe('detect_chinese_v1', () => {
    const ZH = '这是一篇关于人工智能的文章，介绍了最近的研究成果。'
    const JA = 'これは日本語で書かれた記事です。'

    function insert(url: string, lang: string | null, fullText: string | null): number {
      const feedId = (getDb().prepare('SELECT id FROM feeds LIMIT 1').get() as { id: number } | undefined)?.id
        ?? createFeed({ name: 'X', url: 'https://x.example' }).id
      return Number(getDb().prepare(`
        INSERT INTO articles (feed_id, title, url, published_at, lang, full_text, full_text_translated, translated_lang, summary, read_at)
        VALUES (?, 't', ?, '2025-01-01T00:00:00Z', ?, ?, 'translation', 'en', 'summary', '2025-01-02T00:00:00Z')
      `).run(feedId, url, lang, fullText).lastInsertRowid)
    }
    const row = (id: number) => {
      const { _metadata, ...columns } = getDb().prepare('SELECT * FROM articles WHERE id = ?').get(id) as Record<string, unknown>
      return columns // without the timing that libsql adds
    }
    const isApplied = () => getDb().prepare("SELECT 1 FROM _migrations WHERE name = 'detect_chinese_v1'").get() !== undefined
    const forget = () => getDb().prepare("DELETE FROM _migrations WHERE name = 'detect_chinese_v1'").run()

    it('is applied to a new database', () => {
      expect(isApplied()).toBe(true)
    })

    it('changes only the language, and only of Chinese articles stored as Japanese', () => {
      const zh = insert('https://x.example/zh', 'ja', ZH)
      const others = [
        insert('https://x.example/ja', 'ja', JA),
        insert('https://x.example/en', 'en', ZH),
        insert('https://x.example/null', null, ZH),
        insert('https://x.example/empty', 'ja', null),
      ]
      const zhBefore = row(zh)
      const othersBefore = others.map(row)

      forget()
      runMigrations()

      expect(row(zh)).toEqual({ ...zhBefore, lang: 'zh' })
      expect(others.map(row)).toEqual(othersBefore)
      expect(isApplied()).toBe(true)
    })

    it('reads every page of a larger database', () => {
      const ids = getDb().transaction(() =>
        Array.from({ length: 1201 }, (_, i) => insert(`https://x.example/${i}`, 'ja', i % 2 ? JA : ZH)))()
      forget()
      runMigrations()
      expect(ids.map(id => row(id).lang)).toEqual(ids.map((_, i) => i % 2 ? 'ja' : 'zh'))
    })

    it('runs once', () => {
      const id = insert('https://x.example/later', 'ja', ZH)
      runMigrations()
      expect(row(id).lang).toBe('ja')
    })

    it('changes nothing when it fails midway, and starts over the next time', () => {
      const ids = [insert('https://x.example/1', 'ja', ZH), insert('https://x.example/2', 'ja', ZH)]
      forget()
      getDb().exec(`
        CREATE TRIGGER fail_second BEFORE UPDATE OF lang ON articles WHEN NEW.id = ${ids[1]}
        BEGIN SELECT RAISE(ABORT, 'stopped'); END
      `)
      expect(() => runMigrations()).toThrow('stopped')
      expect(ids.map(id => row(id).lang)).toEqual(['ja', 'ja'])
      expect(isApplied()).toBe(false)

      getDb().exec('DROP TRIGGER fail_second')
      runMigrations()
      expect(ids.map(id => row(id).lang)).toEqual(['zh', 'zh'])
    })
  })
})

// --- WAL and foreign keys ---

describe('database pragmas', () => {
  it('has foreign_keys enabled', () => {
    const row = getDb().pragma('foreign_keys') as { foreign_keys: number }[]
    expect(row[0].foreign_keys).toBe(1)
  })
})

// --- execSafe (tested indirectly via migrations) ---

describe('duplicate column migration handling', () => {
  it('handles duplicate column gracefully in migration context', () => {
    // Simulate a duplicate column scenario
    getDb().exec('CREATE TABLE test_dup (id INTEGER PRIMARY KEY, col1 TEXT)')
    // Adding the same column again should be handled by execSafe logic
    expect(() => {
      getDb().exec('ALTER TABLE test_dup ADD COLUMN col1 TEXT')
    }).toThrow(/duplicate column/)
  })
})
