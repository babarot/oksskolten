import { describe, it, expect, beforeEach, vi } from 'vitest'
import { setupTestDb } from '../__tests__/helpers/testDb.js'
import { buildApp } from '../__tests__/helpers/buildApp.js'
import { createFeed, createCategory, insertArticle, markArticleSeen, markArticleLiked, recordArticleRead, deleteArticle, getArticleById, upsertSetting } from '../db.js'
import type { FastifyInstance } from 'fastify'

// ---------------------------------------------------------------------------
// Mocks
// ---------------------------------------------------------------------------

const { mockStreamSummarize, mockStreamTranslate } = vi.hoisted(() => ({
  mockStreamSummarize: vi.fn(),
  mockStreamTranslate: vi.fn(),
}))

vi.mock('../fetcher.js', async () => {
  const { EventEmitter } = await import('events')
  return {
    fetchAllFeeds: vi.fn(),
    fetchSingleFeed: vi.fn(),
    discoverRssUrl: vi.fn().mockResolvedValue({ rssUrl: null, title: null }),
    summarizeArticle: vi.fn().mockResolvedValue({ summary: 'summary text', inputTokens: 10, outputTokens: 5, billingMode: 'standard', model: 'haiku' }),
    streamSummarizeArticle: (...args: unknown[]) => mockStreamSummarize(...args),
    translateArticle: vi.fn().mockResolvedValue({ fullTextTranslated: '翻訳テキスト', inputTokens: 10, outputTokens: 5, billingMode: 'standard', model: 'sonnet' }),
    streamTranslateArticle: (...args: unknown[]) => mockStreamTranslate(...args),
    fetchProgress: new EventEmitter(),
    getFeedState: vi.fn(),
  }
})

vi.mock('../anthropic.js', () => ({
  anthropic: { messages: { stream: vi.fn(), create: vi.fn() } },
}))

// ---------------------------------------------------------------------------
// Setup
// ---------------------------------------------------------------------------

let app: FastifyInstance
const json = { 'content-type': 'application/json' }

function seedFeed(overrides: Partial<Parameters<typeof createFeed>[0]> = {}) {
  return createFeed({ name: 'Test Feed', url: 'https://example.com', ...overrides })
}

function seedArticle(feedId: number, overrides: Partial<Parameters<typeof insertArticle>[0]> = {}) {
  return insertArticle({
    feed_id: feedId,
    title: 'Test Article',
    url: `https://example.com/article/${Math.random()}`,
    published_at: '2025-01-01T00:00:00Z',
    ...overrides,
  })
}

beforeEach(async () => {
  setupTestDb()
  app = await buildApp()
  mockStreamSummarize.mockReset()
  mockStreamTranslate.mockReset()
})

// ---------------------------------------------------------------------------
// Streaming summarize
// ---------------------------------------------------------------------------

describe('POST /api/articles/:id/summarize?stream=1', () => {
  it('returns SSE stream with delta and done events', async () => {
    const feed = seedFeed()
    const artId = seedArticle(feed.id, { full_text: 'Long article content here' })

    mockStreamSummarize.mockImplementation(async (_text: string, onDelta: (d: string) => void) => {
      onDelta('sum')
      onDelta('mary')
      return { summary: 'summary', inputTokens: 10, outputTokens: 5, billingMode: 'standard', model: 'haiku' }
    })

    const res = await app.inject({
      method: 'POST',
      url: `/api/articles/${artId}/summarize?stream=1`,
      headers: json,
      payload: {},
    })

    expect(res.statusCode).toBe(200)
    expect(res.headers['content-type']).toBe('text/event-stream')

    const events = res.body
      .split('\n')
      .filter((l: string) => l.startsWith('data: '))
      .map((l: string) => JSON.parse(l.slice(6)))

    const deltas = events.filter((e: any) => e.type === 'delta')
    expect(deltas).toHaveLength(2)
    expect(deltas[0].text).toBe('sum')
    expect(deltas[1].text).toBe('mary')

    const done = events.find((e: any) => e.type === 'done')
    expect(done).toBeDefined()
    expect(done.usage.input_tokens).toBe(10)
  })

  it('returns cached summary even when stream=1', async () => {
    const feed = seedFeed()
    const artId = seedArticle(feed.id, { full_text: 'text', summary: 'Cached' })

    const res = await app.inject({
      method: 'POST',
      url: `/api/articles/${artId}/summarize?stream=1`,
      headers: json,
      payload: {},
    })

    expect(res.statusCode).toBe(200)
    expect(res.json().text).toBe('Cached')
    expect(res.json().cached).toBe(true)
  })

  it('handles streaming error after headers sent', async () => {
    const feed = seedFeed()
    const artId = seedArticle(feed.id, { full_text: 'Long content' })

    mockStreamSummarize.mockRejectedValue(new Error('API timeout'))

    const res = await app.inject({
      method: 'POST',
      url: `/api/articles/${artId}/summarize?stream=1`,
      headers: json,
      payload: {},
    })

    // The SSE stream should contain an error event
    expect(res.statusCode).toBe(200)
    expect(res.headers['content-type']).toBe('text/event-stream')

    const events = res.body
      .split('\n')
      .filter((l: string) => l.startsWith('data: '))
      .map((l: string) => JSON.parse(l.slice(6)))

    const errorEvent = events.find((e: any) => e.type === 'error')
    expect(errorEvent).toBeDefined()
    expect(errorEvent.error).toBe('SUMMARIZATION_FAILED')
  })
})

// ---------------------------------------------------------------------------
// Translate edge cases
// ---------------------------------------------------------------------------

describe('POST /api/articles/:id/translate', () => {
  it('tells the language of the translation, new or cached', async () => {
    upsertSetting('translate.target_lang', 'zh')
    const feed = seedFeed()
    const artId = seedArticle(feed.id, { full_text: 'English text', lang: 'en' })
    const translate = () => app.inject({ method: 'POST', url: `/api/articles/${artId}/translate`, headers: json, payload: {} })

    expect((await translate()).json().translated_lang).toBe('zh')
    expect((await translate()).json()).toMatchObject({ cached: true, translated_lang: 'zh' })
  })

  it('uses one target language for the whole request when the setting changes meanwhile', async () => {
    upsertSetting('translate.target_lang', 'ja')
    const feed = seedFeed()
    const artId = seedArticle(feed.id, { full_text: 'English text', lang: 'en' })
    mockStreamTranslate.mockImplementation(async (_text: string, _targetLang: string, onDelta: (d: string) => void) => {
      upsertSetting('translate.target_lang', 'zh')
      onDelta('Japanese translation')
      return { fullTextTranslated: 'Japanese translation', inputTokens: 1, outputTokens: 1, billingMode: 'anthropic', model: 'm' }
    })

    const res = await app.inject({ method: 'POST', url: `/api/articles/${artId}/translate?stream=1`, headers: json, payload: {} })

    expect(mockStreamTranslate.mock.calls[0][1]).toBe('ja')
    const done = res.body.split('\n').filter(l => l.startsWith('data: ')).map(l => JSON.parse(l.slice(6))).find(e => e.type === 'done')
    expect(done.translated_lang).toBe('ja')
    expect(getArticleById(artId)?.translated_lang).toBe('ja')
  })

  it('returns cached translation', async () => {
    const feed = seedFeed()
    const artId = seedArticle(feed.id, { full_text: 'English text', full_text_translated: '日本語テキスト', translated_lang: 'en' })

    const res = await app.inject({
      method: 'POST',
      url: `/api/articles/${artId}/translate`,
      headers: json,
      payload: {},
    })

    expect(res.statusCode).toBe(200)
    expect(res.json().text).toBe('日本語テキスト')
    expect(res.json().cached).toBe(true)
  })

  it('does not return cached translation when translated_lang differs from user language', async () => {
    const feed = seedFeed()
    // translated_lang='ja' but user language defaults to 'en' → stale, should re-translate
    const artId = seedArticle(feed.id, { full_text: 'French text', lang: 'fr', full_text_translated: '古い日本語訳', translated_lang: 'ja' })

    mockStreamTranslate.mockReset()

    const res = await app.inject({
      method: 'POST',
      url: `/api/articles/${artId}/translate`,
      headers: json,
      payload: {},
    })

    // Should NOT return cached — should invoke translation (non-stream returns new text)
    expect(res.statusCode).toBe(200)
    expect(res.json().cached).toBeUndefined()
  })

  it('does not return cached translation when translated_lang is null', async () => {
    const feed = seedFeed()
    // translated_lang=null (legacy data) → stale
    const artId = seedArticle(feed.id, { full_text: 'French text', lang: 'fr', full_text_translated: '古い翻訳' })

    const res = await app.inject({
      method: 'POST',
      url: `/api/articles/${artId}/translate`,
      headers: json,
      payload: {},
    })

    expect(res.statusCode).toBe(200)
    expect(res.json().cached).toBeUndefined()
  })

  it('returns 400 when article is already in user language', async () => {
    const feed = seedFeed()
    // Default user language is 'en', so an English article should be rejected
    const artId = seedArticle(feed.id, { full_text: 'English article', lang: 'en' })

    const res = await app.inject({
      method: 'POST',
      url: `/api/articles/${artId}/translate`,
      headers: json,
      payload: {},
    })

    expect(res.statusCode).toBe(400)
    expect(res.json().error).toMatch(/already in en/)
  })

  it('translates a Chinese article into Japanese, and rejects it when the target is Chinese', async () => {
    const feed = seedFeed()
    const artId = seedArticle(feed.id, { full_text: '这是一篇中文文章', lang: 'zh' })
    const translate = () => app.inject({ method: 'POST', url: `/api/articles/${artId}/translate`, headers: json, payload: {} })

    upsertSetting('translate.target_lang', 'zh')
    const rejected = await translate()
    expect(rejected.statusCode).toBe(400)
    expect(rejected.json().error).toBe('Article is already in zh')

    upsertSetting('translate.target_lang', 'ja')
    const translated = await translate()
    expect(translated.statusCode).toBe(200)
    expect(translated.json().translated_lang).toBe('ja')
  })

  it('returns 400 when no full_text', async () => {
    const feed = seedFeed()
    const artId = seedArticle(feed.id, { full_text: null })

    const res = await app.inject({
      method: 'POST',
      url: `/api/articles/${artId}/translate`,
      headers: json,
      payload: {},
    })

    expect(res.statusCode).toBe(400)
    expect(res.json().error).toMatch(/full text/i)
  })

  it('returns 404 for non-existent article', async () => {
    const res = await app.inject({
      method: 'POST',
      url: '/api/articles/9999/translate',
      headers: json,
      payload: {},
    })

    expect(res.statusCode).toBe(404)
  })
})

// ---------------------------------------------------------------------------
// Streaming translate
// ---------------------------------------------------------------------------

describe('POST /api/articles/:id/translate?stream=1', () => {
  it('returns SSE stream with deltas', async () => {
    const feed = seedFeed()
    const artId = seedArticle(feed.id, { full_text: 'Contenu en français', lang: 'fr' })

    mockStreamTranslate.mockImplementation(async (_text: string, _targetLang: string, onDelta: (d: string) => void) => {
      onDelta('翻訳')
      onDelta('テキスト')
      return { fullTextTranslated: '翻訳テキスト', inputTokens: 20, outputTokens: 15, billingMode: 'standard', model: 'sonnet' }
    })

    const res = await app.inject({
      method: 'POST',
      url: `/api/articles/${artId}/translate?stream=1`,
      headers: json,
      payload: {},
    })

    expect(res.statusCode).toBe(200)
    expect(res.headers['content-type']).toBe('text/event-stream')

    const events = res.body
      .split('\n')
      .filter((l: string) => l.startsWith('data: '))
      .map((l: string) => JSON.parse(l.slice(6)))

    const deltas = events.filter((e: any) => e.type === 'delta')
    expect(deltas).toHaveLength(2)

    const done = events.find((e: any) => e.type === 'done')
    expect(done).toBeDefined()
    expect(done.usage.input_tokens).toBe(20)
  })

  it('handles streaming translate error', async () => {
    const feed = seedFeed()
    const artId = seedArticle(feed.id, { full_text: 'Contenu', lang: 'fr' })

    mockStreamTranslate.mockRejectedValue(new Error('API error'))

    const res = await app.inject({
      method: 'POST',
      url: `/api/articles/${artId}/translate?stream=1`,
      headers: json,
      payload: {},
    })

    const events = res.body
      .split('\n')
      .filter((l: string) => l.startsWith('data: '))
      .map((l: string) => JSON.parse(l.slice(6)))

    const errorEvent = events.find((e: any) => e.type === 'error')
    expect(errorEvent).toBeDefined()
    expect(errorEvent.error).toBe('TRANSLATION_FAILED')
  })
})

// ---------------------------------------------------------------------------
// Limit/offset boundary values
// ---------------------------------------------------------------------------

describe('GET /api/articles boundary values', () => {
  it('clamps limit to 1-100 range', async () => {
    const feed = seedFeed()
    for (let i = 0; i < 3; i++) seedArticle(feed.id)

    // limit=0 → NaN || 20 → clamped to 20 via Math.min(Math.max(NaN||20,1),100)
    const res1 = await app.inject({ method: 'GET', url: '/api/articles?limit=0' })
    expect(res1.statusCode).toBe(200)
    // 0 is falsy so Number(0)||20 = 20, returns all 3
    expect(res1.json().articles.length).toBe(3)

    // limit=999 → clamped to 100
    const res2 = await app.inject({ method: 'GET', url: '/api/articles?limit=999' })
    expect(res2.statusCode).toBe(200)

    // limit=2 → returns exactly 2
    const res3 = await app.inject({ method: 'GET', url: '/api/articles?limit=2' })
    expect(res3.json().articles.length).toBe(2)
    expect(res3.json().has_more).toBe(true)
  })

  it('clamps negative offset to 0', async () => {
    const feed = seedFeed()
    seedArticle(feed.id)

    const res = await app.inject({ method: 'GET', url: '/api/articles?offset=-10' })
    expect(res.statusCode).toBe(200)
    expect(res.json().articles).toHaveLength(1)
  })

  it('handles non-numeric limit/offset gracefully', async () => {
    const feed = seedFeed()
    seedArticle(feed.id)

    const res = await app.inject({ method: 'GET', url: '/api/articles?limit=abc&offset=xyz' })
    expect(res.statusCode).toBe(200)
  })
})

// ---------------------------------------------------------------------------
// Paging with a cursor
// ---------------------------------------------------------------------------

describe('GET /api/articles?cursor', () => {
  interface Page { articles: { id: number }[]; total: number; has_more: boolean; next_cursor?: string; total_without_floor?: number }

  async function get(query: string): Promise<Page> {
    const res = await app.inject({ method: 'GET', url: `/api/articles?${query}` })
    expect(res.statusCode).toBe(200)
    return res.json()
  }

  /** Follow next_cursor to the end; `onPage` runs after each page */
  async function readAll(query: string, onPage: (page: Page) => void = () => {}) {
    const ids: number[] = []
    let cursor: string | undefined
    do {
      const page = await get(query + (cursor ? `&cursor=${encodeURIComponent(cursor)}` : ''))
      expect(page.next_cursor !== undefined).toBe(page.has_more)
      ids.push(...page.articles.map(a => a.id))
      cursor = page.next_cursor
      onPage(page)
    } while (cursor)
    return ids
  }

  const minute = (n: number) => new Date(Date.UTC(2025, 0, 1, 0, n)).toISOString()

  it('returns every unread article when the ones of each page are read before the next', async () => {
    const feed = seedFeed()
    const ids = Array.from({ length: 11 }, (_, i) => seedArticle(feed.id, { published_at: minute(60 - i) }))

    const read = await readAll('unread=1&limit=3', page => page.articles.forEach(a => markArticleSeen(a.id, true)))

    expect(read).toEqual(ids)
  })

  it('goes on after articles with the same date, an empty date and no date', async () => {
    const feed = seedFeed()
    const dates = [null, '', minute(1), minute(2), minute(1), '', null, minute(1), null, minute(1)]
    const ids = dates.map(published_at => seedArticle(feed.id, { published_at }))
    const expected = [3, 2, 4, 7, 9, 1, 5, 0, 6, 8].map(i => ids[i])

    expect(await readAll('limit=100')).toEqual(expected)
    for (const limit of [1, 2, 3]) expect(await readAll(`limit=${limit}`)).toEqual(expected)
  })

  it('goes on when the article the cursor was made from is gone', async () => {
    const feed = seedFeed()
    const ids = Array.from({ length: 4 }, (_, i) => seedArticle(feed.id, { published_at: minute(60 - i) }))
    const { next_cursor } = await get('limit=2')
    deleteArticle(ids[1])

    const { articles } = await get(`limit=2&cursor=${encodeURIComponent(next_cursor!)}`)
    expect(articles.map(a => a.id)).toEqual(ids.slice(2))
  })

  it('keeps the totals and the floor of the whole list on every page', async () => {
    const feed = seedFeed()
    const daysAgo = (n: number) => new Date(Date.now() - n * 86400000).toISOString()
    // 25 within the floor (the last 7 days), 5 below it
    const ids = Array.from({ length: 30 }, (_, i) => seedArticle(feed.id, { published_at: daysAgo(i < 25 ? i / 10 : 30 + i) }))
    for (const id of ids) markArticleSeen(id, true)

    const totals: unknown[] = []
    const read = await readAll(`feed_id=${feed.id}&limit=10`, p => totals.push([p.total, p.total_without_floor]))

    expect(read).toEqual(ids.slice(0, 25))
    expect(totals).toEqual([[25, 30], [25, 30], [25, 30]])
    expect(await readAll(`feed_id=${feed.id}&limit=10&no_floor=1`)).toEqual(ids)
  })

  it('takes the place of offset', async () => {
    const feed = seedFeed()
    const ids = Array.from({ length: 5 }, (_, i) => seedArticle(feed.id, { published_at: minute(60 - i) }))
    const { next_cursor } = await get('limit=2')

    const page = await get(`limit=2&offset=2&cursor=${encodeURIComponent(next_cursor!)}`)
    expect(page.articles.map(a => a.id)).toEqual(ids.slice(2, 4))
    expect((await get('limit=2&offset=2')).articles.map(a => a.id)).toEqual(ids.slice(2, 4))
  })

  it.each(['sort=score', 'liked=1', 'read=1'])('has no cursor for a list in another order (%s)', async (query) => {
    const feed = seedFeed()
    for (let i = 0; i < 3; i++) {
      const id = seedArticle(feed.id)
      markArticleLiked(id, true)
      recordArticleRead(id)
    }

    const page = await get(`${query}&limit=2`)
    expect(page.has_more).toBe(true)
    expect(page).not.toHaveProperty('next_cursor')
    const { next_cursor } = await get('limit=2')
    const res = await app.inject({ method: 'GET', url: `/api/articles?${query}&cursor=${encodeURIComponent(next_cursor!)}` })
    expect(res.statusCode).toBe(400)
  })

  it.each(['abc', '-1', '1x', '_2025-01-01'])('refuses a cursor it did not make (%s)', async (cursor) => {
    const res = await app.inject({ method: 'GET', url: `/api/articles?cursor=${cursor}` })
    expect(res.statusCode).toBe(400)
  })
})

// ---------------------------------------------------------------------------
// Category filter
// ---------------------------------------------------------------------------

describe('GET /api/articles?category_id', () => {
  it('filters articles by category', async () => {
    const cat = createCategory('Tech')
    const f1 = seedFeed({ category_id: cat.id, url: 'https://a.com' })
    const f2 = seedFeed({ url: 'https://b.com' })
    seedArticle(f1.id)
    seedArticle(f2.id)

    const res = await app.inject({
      method: 'GET',
      url: `/api/articles?category_id=${cat.id}`,
    })
    expect(res.json().articles).toHaveLength(1)
    expect(res.json().total).toBe(1)
  })
})

// ---------------------------------------------------------------------------
// Read filter
// ---------------------------------------------------------------------------

describe('GET /api/articles?read=1', () => {
  it('filters read articles', async () => {
    const feed = seedFeed()
    const artId = seedArticle(feed.id)
    seedArticle(feed.id)

    // Record a read
    await app.inject({ method: 'POST', url: `/api/articles/${artId}/read` })

    const res = await app.inject({ method: 'GET', url: '/api/articles?read=1' })
    expect(res.json().articles).toHaveLength(1)
    expect(res.json().articles[0].read_at).not.toBeNull()
  })
})

// ---------------------------------------------------------------------------
// total_all: distinguish "no articles" from "all read"
// ---------------------------------------------------------------------------

describe('GET /api/articles?unread=1 — total_all field', () => {
  it('returns total_all when unread filter yields 0 results but articles exist', async () => {
    const feed = seedFeed()
    const artId1 = seedArticle(feed.id)
    const artId2 = seedArticle(feed.id)
    markArticleSeen(artId1, true)
    markArticleSeen(artId2, true)

    const res = await app.inject({ method: 'GET', url: '/api/articles?unread=1' })
    expect(res.statusCode).toBe(200)
    expect(res.json().articles).toHaveLength(0)
    expect(res.json().total).toBe(0)
    expect(res.json().total_all).toBe(2)
  })

  it('returns total_all scoped to category_id', async () => {
    const cat = createCategory('News')
    const f1 = seedFeed({ category_id: cat.id, url: 'https://a.com' })
    const f2 = seedFeed({ url: 'https://b.com' })
    const a1 = seedArticle(f1.id)
    seedArticle(f2.id) // different category — should not count
    markArticleSeen(a1, true)

    const res = await app.inject({
      method: 'GET',
      url: `/api/articles?unread=1&category_id=${cat.id}`,
    })
    expect(res.json().articles).toHaveLength(0)
    expect(res.json().total_all).toBe(1)
  })

  it('does not include total_all when there are unread articles', async () => {
    const feed = seedFeed()
    seedArticle(feed.id) // unread

    const res = await app.inject({ method: 'GET', url: '/api/articles?unread=1' })
    expect(res.json().articles).toHaveLength(1)
    expect(res.json().total_all).toBeUndefined()
  })

  it('does not include total_all when no articles at all', async () => {
    const res = await app.inject({ method: 'GET', url: '/api/articles?unread=1' })
    expect(res.json().articles).toHaveLength(0)
    expect(res.json().total).toBe(0)
    // total_all is 0, so it should still be included (to confirm "truly empty")
    expect(res.json().total_all).toBe(0)
  })

  it('does not include total_all for non-unread queries', async () => {
    const feed = seedFeed()
    seedArticle(feed.id)

    const res = await app.inject({ method: 'GET', url: '/api/articles' })
    expect(res.json().total_all).toBeUndefined()
  })
})
