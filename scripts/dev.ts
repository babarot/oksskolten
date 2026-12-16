// Dev environments: one per worktree, with data copied from prod minus its secrets.
//
//   node scripts/dev.ts template [--source <path to rss.db>]
//
// template copies the prod database, removes every secret from the copy and installs it as
// ~/.local/share/oksskolten/dev/template.db, which dev environments start from. The prod database is
// opened read-only; its content is never changed (SQLite may still create the -shm file next to it).
//
// Runs with Node's built-in type stripping and uses only built-in modules, so it works in a checkout
// that has no node_modules.

import { backup, DatabaseSync } from 'node:sqlite'
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, renameSync, rmSync } from 'node:fs'
import { homedir } from 'node:os'
import { join, resolve } from 'node:path'
import { REGISTRATION, registeredProdFolder } from './lib/prod-folder.ts'

const DEV_HOME = join(process.env.XDG_DATA_HOME || join(homedir(), '.local', 'share'), 'oksskolten', 'dev')
const TEMPLATE = join(DEV_HOME, 'template.db')
const WORK_PREFIX = 'template-work-'
const CLEANUP_SIGNALS: NodeJS.Signals[] = ['SIGINT', 'SIGTERM', 'SIGHUP']

// --- What the template keeps ---

// Settings are kept only when listed here; everything else is removed. Listing what to keep rather than
// what to remove means a secret added to settings later never reaches the template.
const KEEP_SETTING_PREFIXES = ['appearance.', 'reading.', 'general.', 'profile.']
const KEEP_SETTING_KEYS = new Set([
  'custom_themes',
  'chat.provider',
  'chat.model',
  'summary.provider',
  'summary.model',
  'translate.provider',
  'translate.model',
  'translate.store_as_html',
])

function keepSetting(key: string): boolean {
  return KEEP_SETTING_KEYS.has(key) || KEEP_SETTING_PREFIXES.some((prefix) => key.startsWith(prefix))
}

// Every table is classified. A table not listed stops the run, so a new table is looked at before it
// can carry a secret into the template. A listed table may be missing (an older schema).
const KEEP_TABLES = new Set([
  '_migrations',
  'feeds',
  'categories',
  'articles',
  'article_similarities',
  'conversations',
  'chat_messages',
])
const EMPTY_TABLES = ['users', 'credentials', 'api_keys'] // passwords, passkeys, API tokens
const FILTERED_TABLE = 'settings'

// Values that are secrets. After the copy is written, none of them may appear anywhere in its bytes,
// which also catches a secret that sits somewhere the classification above did not foresee.
const SECRET_SETTING_PREFIXES = ['api_key.']
const SECRET_SETTING_KEYS = new Set([
  'auth.github_client_secret',
  'system.jwt_secret',
  'images.upload_headers',
  'ollama.custom_headers',
])
const SECRET_COLUMNS = [
  { table: 'users', column: 'password_hash' },
  { table: 'api_keys', column: 'key_hash' },
]
// Shorter values (an empty header object such as "{}") also occur in ordinary article text, so they
// are not searched for; their key names are logged instead.
const MIN_SCANNED_BYTES = 16

// --- Helpers ---

function fail(message: string): never {
  throw new Error(message)
}

function log(message: string): void {
  process.stdout.write(`dev: ${message}\n`)
}

function tableNames(db: DatabaseSync): string[] {
  // GLOB, not LIKE: in LIKE "_" matches any character, which would also hide a table such as sqliteFoo
  const rows = db.prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT GLOB 'sqlite_*'").all()
  return rows.map((row) => String(row.name))
}

function count(db: DatabaseSync, table: string): number {
  const row = db.prepare(`SELECT COUNT(*) AS n FROM "${table}"`).get()
  return Number(row?.n ?? 0)
}

interface Secret {
  label: string
  value: string
}

function collectSecrets(db: DatabaseSync, tables: Set<string>): Secret[] {
  const secrets: Secret[] = []
  if (tables.has(FILTERED_TABLE)) {
    for (const row of db.prepare('SELECT key, value FROM settings').all()) {
      const key = String(row.key)
      if (SECRET_SETTING_KEYS.has(key) || SECRET_SETTING_PREFIXES.some((prefix) => key.startsWith(prefix))) {
        secrets.push({ label: `settings.${key}`, value: String(row.value ?? '') })
      }
    }
  }
  for (const { table, column } of SECRET_COLUMNS) {
    if (!tables.has(table)) continue
    for (const row of db.prepare(`SELECT "${column}" AS v FROM "${table}"`).all()) {
      secrets.push({ label: `${table}.${column}`, value: String(row.v ?? '') })
    }
  }
  return secrets
}

function scrub(db: DatabaseSync, tables: string[]): void {
  const unknown = tables.filter((t) => !KEEP_TABLES.has(t) && !EMPTY_TABLES.includes(t) && t !== FILTERED_TABLE)
  if (unknown.length > 0) {
    fail(`unclassified tables: ${unknown.join(', ')}. Decide whether they hold secrets and list them in scripts/dev.ts`)
  }
  for (const table of EMPTY_TABLES) {
    if (tables.includes(table)) db.exec(`DELETE FROM "${table}"`)
  }
  if (tables.includes(FILTERED_TABLE)) {
    const remove = db.prepare('DELETE FROM settings WHERE key = ?')
    for (const row of db.prepare('SELECT key FROM settings').all()) {
      const key = String(row.key)
      if (!keepSetting(key)) remove.run(key)
    }
  }
}

function verify(path: string, secrets: Secret[]): void {
  const db = new DatabaseSync(path, { readOnly: true })
  try {
    const tables = tableNames(db)
    const unknown = tables.filter((t) => !KEEP_TABLES.has(t) && !EMPTY_TABLES.includes(t) && t !== FILTERED_TABLE)
    if (unknown.length > 0) fail(`check failed: unclassified tables ${unknown.join(', ')}`)
    for (const table of EMPTY_TABLES) {
      if (tables.includes(table) && count(db, table) > 0) fail(`check failed: ${table} is not empty`)
    }
    if (tables.includes(FILTERED_TABLE)) {
      const extra = db.prepare('SELECT key FROM settings').all().map((row) => String(row.key)).filter((key) => !keepSetting(key))
      if (extra.length > 0) fail(`check failed: settings still has ${extra.join(', ')}`)
    }
  } finally {
    db.close()
  }

  // A value long enough to spill into SQLite overflow pages would be split and could not match; the
  // secrets here are far shorter than a page.
  const bytes = readFileSync(path)
  const skipped = new Set<string>()
  for (const { label, value } of secrets) {
    const needle = Buffer.from(value, 'utf8')
    if (needle.length < MIN_SCANNED_BYTES) {
      skipped.add(label)
      continue
    }
    // Only the key name is reported, never the value
    if (bytes.includes(needle)) fail(`check failed: the value of ${label} is still in the file`)
  }
  if (skipped.size > 0) log(`not searched for (shorter than ${MIN_SCANNED_BYTES} bytes): ${[...skipped].join(', ')}`)
}

// --- template ---

function sourcePath(args: string[]): string {
  const i = args.indexOf('--source')
  if (i >= 0) {
    const given = args[i + 1]
    if (!given) fail('--source needs a path to rss.db')
    return resolve(given)
  }
  const folder = registeredProdFolder()
  if (folder === null) {
    fail(`no prod folder is registered (${REGISTRATION}); run "mise run prod:init" in it, or pass --source`)
  }
  return join(folder, 'data-prod', 'rss.db')
}

async function template(args: string[]): Promise<void> {
  const source = sourcePath(args)
  if (!existsSync(source)) fail(`${source} does not exist`)

  // The work directory holds a full copy of prod with every secret, so it is private and always removed.
  // It sits next to the template so the final rename stays on one filesystem.
  mkdirSync(DEV_HOME, { recursive: true })
  // A run killed outright (SIGKILL) cannot clean up after itself; the next run does
  for (const name of readdirSync(DEV_HOME)) {
    if (name.startsWith(WORK_PREFIX)) rmSync(join(DEV_HOME, name), { recursive: true, force: true })
  }
  const work = mkdtempSync(join(DEV_HOME, WORK_PREFIX))
  chmodSync(work, 0o700)
  const cleanup = () => rmSync(work, { recursive: true, force: true })
  const onSignal = (signal: NodeJS.Signals) => {
    cleanup()
    process.kill(process.pid, signal)
  }
  for (const signal of CLEANUP_SIGNALS) process.once(signal, onSignal)

  try {
    log(`copying ${source}`)
    const src = new DatabaseSync(source, { readOnly: true })
    try {
      await backup(src, join(work, 'work.db'))
    } finally {
      src.close()
    }

    const db = new DatabaseSync(join(work, 'work.db'))
    let secrets: Secret[]
    try {
      const tables = tableNames(db)
      secrets = collectSecrets(db, new Set(tables))
      scrub(db, tables)
      // A new file with no free pages and no WAL, so removed rows leave nothing behind
      db.exec(`VACUUM INTO '${join(work, 'template.db').replaceAll("'", "''")}'`)
    } finally {
      db.close()
    }

    verify(join(work, 'template.db'), secrets)
    chmodSync(join(work, 'template.db'), 0o600)
    // A WAL left by an earlier template would otherwise be replayed onto the new one
    for (const suffix of ['-wal', '-shm']) rmSync(TEMPLATE + suffix, { force: true })
    renameSync(join(work, 'template.db'), TEMPLATE)

    const done = new DatabaseSync(TEMPLATE, { readOnly: true })
    try {
      log(`wrote ${TEMPLATE} (${count(done, 'feeds')} feeds, ${count(done, 'articles')} articles)`)
    } finally {
      done.close()
    }
  } finally {
    cleanup()
    for (const signal of CLEANUP_SIGNALS) process.off(signal, onSignal)
  }
}

// --- main ---

const [command, ...rest] = process.argv.slice(2)
try {
  switch (command) {
    case 'template':
      await template(rest)
      break
    default:
      fail('usage: node scripts/dev.ts template [--source <path to rss.db>]')
  }
} catch (err) {
  process.stderr.write(`dev: ${err instanceof Error ? err.message : String(err)}\n`)
  process.exit(1)
}
