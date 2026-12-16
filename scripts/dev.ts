// Dev environments: one per worktree, with data copied from prod minus its secrets.
//
//   node scripts/dev.ts template [--source <path to rss.db>]
//   node scripts/dev.ts new <name> [--fresh] [--cron]
//   node scripts/dev.ts up [--name <name>] [--fresh] [--cron] [--build]
//   node scripts/dev.ts down [--name <name>]
//   node scripts/dev.ts reset [--name <name>] [--fresh] [--cron] [--build]
//   node scripts/dev.ts ls
//   node scripts/dev.ts prune
//
// template copies the prod database, removes every secret from the copy and installs it as
// ~/.local/share/oksskolten/dev/template.db, which dev environments start from. The prod database is
// opened read-only; its content is never changed (SQLite may still create the -shm file next to it).
//
// An environment (compose.dev.yaml, project oksskolten-dev-<name>) runs the code of the worktree it is
// started in and keeps its database in <worktree>/.dev/data. It is never started in the prod folder or
// in a folder that holds data-prod/rss.db: the environment bind-mounts the folder, so prod's data and
// .env would be visible inside it.
//
// Runs with Node's built-in type stripping and uses only built-in modules, so it works in a checkout
// that has no node_modules.

import { backup, DatabaseSync } from 'node:sqlite'
import { spawnSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { chmodSync, copyFileSync, existsSync, lstatSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, renameSync, rmSync } from 'node:fs'
import { homedir } from 'node:os'
import { basename, dirname, join, resolve } from 'node:path'
import { REGISTRATION, registeredProdFolder } from './lib/prod-folder.ts'

const DEV_HOME = join(process.env.XDG_DATA_HOME || join(homedir(), '.local', 'share'), 'oksskolten', 'dev')
const TEMPLATE = join(DEV_HOME, 'template.db')
const WORK_PREFIX = 'template-work-'
const CLEANUP_SIGNALS: NodeJS.Signals[] = ['SIGINT', 'SIGTERM', 'SIGHUP']

// --- What the template keeps ---

// Settings are kept only when listed here, key by key; everything else is removed. Listing what to keep
// rather than what to remove, and not whole prefixes, means a setting added later (a secret included)
// never reaches the template until it is added here.
const KEEP_SETTING_KEYS = new Set([
  'appearance.color_theme',
  'appearance.font_family',
  'appearance.highlight_theme',
  'appearance.list_layout',
  'appearance.mascot',
  'custom_themes',
  'general.language',
  'profile.account_name',
  'profile.avatar_seed',
  'reading.article_open_mode',
  'reading.auto_mark_read',
  'reading.category_unread_only',
  'reading.chat_position',
  'reading.date_mode',
  'reading.internal_links',
  'reading.keybindings',
  'reading.keyboard_navigation',
  'reading.show_feed_activity',
  'reading.show_thumbnails',
  'reading.unread_indicator',
  'chat.provider',
  'chat.model',
  'summary.provider',
  'summary.model',
  'translate.provider',
  'translate.model',
  'translate.store_as_html',
])

function keepSetting(key: string): boolean {
  return KEEP_SETTING_KEYS.has(key)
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

// --- Environments ---

// The worktree this script is in
const REPO = dirname(import.meta.dirname)
const PROJECT_PREFIX = 'oksskolten-dev-'
const SHARED_PROJECT = 'oksskolten-dev-shared'
const IMAGE = 'oksskolten-dev'
const DEV_PORT = process.env.OKSSKOLTEN_DEV_PORT || '8100'
// A DNS label and a compose project name at once
const NAME_PATTERN = /^[a-z0-9](?:[a-z0-9-]{0,40}[a-z0-9])?$/

function flag(args: string[], name: string): boolean {
  return args.includes(name)
}

function option(args: string[], name: string): string | undefined {
  const i = args.indexOf(name)
  if (i < 0) return undefined
  const value = args[i + 1]
  if (!value || value.startsWith('--')) fail(`${name} needs a value`)
  return value
}

// Environment for the commands run here: GIT_DIR and the like would make git answer for another folder,
// and COMPOSE_* would change which files and project compose uses.
function childEnv(extra: Record<string, string> = {}): NodeJS.ProcessEnv {
  const env = Object.fromEntries(
    Object.entries(process.env).filter(([key]) => !key.startsWith('GIT_') && !key.startsWith('COMPOSE_') && !key.startsWith('OKSSKOLTEN_DEV_')),
  )
  return { ...env, ...extra }
}

function run(cmd: string, args: string[], cwd: string, extra: Record<string, string> = {}): void {
  const result = spawnSync(cmd, args, { cwd, env: childEnv(extra), stdio: 'inherit' })
  if (result.error) fail(`${cmd}: ${result.error.message}`)
  if (result.status !== 0) fail(`${cmd} ${args.join(' ')} exited with ${result.status}`)
}

function capture(cmd: string, args: string[], cwd: string): { ok: boolean; out: string } {
  const result = spawnSync(cmd, args, { cwd, env: childEnv(), encoding: 'utf8' })
  return { ok: result.status === 0, out: (result.stdout ?? '').trim() }
}

function git(args: string[], cwd: string): string {
  const { ok, out } = capture('git', args, cwd)
  if (!ok) fail(`git ${args.join(' ')} failed in ${cwd}`)
  return out
}

/** The worktree the task runs in, after checking that an environment may run there */
function envFolder(): string {
  const folder = realpathSync(process.cwd())
  if (realpathSync(git(['rev-parse', '--show-toplevel'], folder)) !== folder) {
    fail(`run this from the top of a worktree (${folder} is not)`)
  }
  const prod = registeredProdFolder()
  if (prod !== null && existsSync(prod) && realpathSync(prod) === folder) {
    fail(`${folder} is the prod folder; dev environments run in other worktrees (mise run dev:new <name>)`)
  }
  if (existsSync(join(folder, 'data-prod', 'rss.db'))) {
    fail(`${folder} holds data-prod/rss.db, which the environment would see; run it from another worktree`)
  }
  return folder
}

function envName(args: string[], folder: string): string {
  const name = option(args, '--name') ?? basename(folder).toLowerCase()
  if (!NAME_PATTERN.test(name)) fail(`"${name}" cannot be an environment name: use a-z, 0-9 and -, as --name if needed`)
  if (name === 'shared') fail('"shared" is taken by the shared services')
  return name
}

// The dev image installs the dependencies, so it is tagged by the files that decide them
function imageTag(folder: string): string {
  const hash = createHash('sha256')
  for (const file of ['package.json', 'package-lock.json', 'Dockerfile']) hash.update(readFileSync(join(folder, file)))
  return hash.digest('hex').slice(0, 12)
}

interface Env {
  folder: string
  name: string
  tag: string
  project: string
}

function compose(env: Env, args: string[], cron = false): void {
  run('docker', [
    'compose', '--env-file', '/dev/null', '-f', 'compose.dev.yaml', '-p', env.project, ...args,
  ], env.folder, {
    OKSSKOLTEN_DEV_NAME: env.name,
    OKSSKOLTEN_DEV_IMAGE_TAG: env.tag,
    OKSSKOLTEN_DEV_CRON: cron ? 'true' : 'false',
  })
}

function resolveEnv(args: string[]): Env {
  const folder = envFolder()
  const name = envName(args, folder)
  const project = PROJECT_PREFIX + name
  // An environment belongs to the worktree it was started in. Without this, --name or two worktree
  // folders of the same name would let one worktree take over or remove another's environment.
  const { ok, out } = capture('docker', [
    'ps', '-a', '--filter', `label=com.docker.compose.project=${project}`,
    '--format', '{{.Label "com.docker.compose.project.working_dir"}}',
  ], folder)
  if (!ok) fail('docker ps failed')
  for (const owner of new Set(out.split('\n').filter(Boolean))) {
    const same = existsSync(owner) ? realpathSync(owner) === folder : false
    if (!same) {
      fail(`${project} belongs to ${owner}; run the task there, or use another --name here (dev:prune removes it once that worktree is gone)`)
    }
  }
  return { folder, name, tag: imageTag(folder), project }
}

function lstatExists(path: string): boolean {
  try {
    lstatSync(path)
    return true
  } catch {
    return false
  }
}

function dataDir(folder: string): string {
  const dir = join(folder, '.dev', 'data')
  mkdirSync(dir, { recursive: true })
  // Not a link to somewhere else, such as a prod data folder
  if (realpathSync(dir) !== dir) fail(`${dir} must be a plain directory inside the worktree`)
  return dir
}

function ensureImage(env: Env, rebuild: boolean): void {
  const ref = `${IMAGE}:${env.tag}`
  if (!rebuild && capture('docker', ['image', 'inspect', ref], env.folder).ok) return
  log(`building ${ref}`)
  run('docker', ['build', '--target', 'dev', '-t', ref, '.'], env.folder)
}

function ensureShared(folder: string): void {
  run('docker', ['compose', '--env-file', '/dev/null', '-f', 'compose.dev-shared.yaml', '-p', SHARED_PROJECT, 'up', '-d'], folder, {
    OKSSKOLTEN_DEV_PORT: DEV_PORT,
  })
}

/** Creates the database from the template unless it exists; says where the data came from */
function prepareData(folder: string, fresh: boolean): string {
  const db = join(dataDir(folder), 'rss.db')
  // A link could point at prod's database
  for (const suffix of ['', '-wal', '-shm']) {
    if (lstatExists(db + suffix) && lstatSync(db + suffix).isSymbolicLink()) fail(`${db}${suffix} is a link; it must be a plain file`)
  }
  if (existsSync(db)) return 'the existing .dev/data/rss.db'
  // A WAL left from a removed database would be replayed onto the new one
  for (const suffix of ['-wal', '-shm']) rmSync(db + suffix, { force: true })
  if (!fresh && existsSync(TEMPLATE)) {
    copyFileSync(TEMPLATE, db)
    chmodSync(db, 0o600)
    return `a copy of the template (${TEMPLATE})`
  }
  if (fresh) return 'an empty database with the demo seed (--fresh)'
  return 'an empty database with the demo seed, since there is no template (mise run dev:template makes one)'
}

// node_modules lives in a volume seeded from the image when the volume is created. When the
// dependencies change, compose keeps the old volume, so it is removed here.
function refreshDeps(env: Env): void {
  const volume = `${env.project}_node_modules`
  const { ok, out } = capture('docker', ['volume', 'inspect', volume, '--format', '{{ index .Labels "oksskolten.dev.deps" }}'], env.folder)
  if (!ok || out === env.tag) return
  log('dependencies changed; recreating node_modules')
  compose(env, ['down'])
  run('docker', ['volume', 'rm', volume], env.folder)
}

function up(args: string[]): void {
  const env = resolveEnv(args)
  const cron = flag(args, '--cron')
  ensureImage(env, flag(args, '--build'))
  ensureShared(env.folder)
  const data = prepareData(env.folder, flag(args, '--fresh'))
  refreshDeps(env)
  compose(env, ['up', '-d', '--remove-orphans'], cron)
  log(`data: ${data}`)
  log(`cron: ${cron ? 'on' : 'off (--cron turns it on)'}`)
  log(`ready: http://${env.name}.oksskolten.localhost:${DEV_PORT}`)
}

function down(args: string[]): void {
  const env = resolveEnv(args)
  compose(env, ['down', '-v', '--remove-orphans'])
  log(`removed ${env.project}; .dev/data is kept (dev:reset recreates it)`)
}

function reset(args: string[]): void {
  const env = resolveEnv(args)
  // Also removes the search index, which would not be rebuilt for the new data otherwise
  compose(env, ['down', '-v', '--remove-orphans'])
  const dir = dataDir(env.folder)
  for (const suffix of ['', '-wal', '-shm']) rmSync(join(dir, `rss.db${suffix}`), { force: true })
  up(args)
}

interface Project {
  name: string
  folder: string
  states: Set<string>
}

function projects(): Project[] {
  const { ok, out } = capture('docker', [
    'ps', '-a', '--filter', 'label=com.docker.compose.project',
    '--format', '{{.Label "com.docker.compose.project"}}\t{{.Label "com.docker.compose.project.working_dir"}}\t{{.State}}',
  ], process.cwd())
  if (!ok) fail('docker ps failed')
  const byName = new Map<string, Project>()
  for (const line of out.split('\n').filter(Boolean)) {
    const [project, folder, state] = line.split('\t')
    if (!project.startsWith(PROJECT_PREFIX)) continue
    const entry = byName.get(project) ?? { name: project, folder, states: new Set<string>() }
    entry.states.add(state)
    byName.set(project, entry)
  }
  return [...byName.values()].sort((a, b) => a.name.localeCompare(b.name))
}

function ls(): void {
  const list = projects()
  if (list.length === 0) {
    log('no dev environment')
    return
  }
  for (const p of list) {
    const states = [...p.states].join(',')
    if (p.name === SHARED_PROJECT) {
      process.stdout.write(`shared\t${states}\thttp://*.oksskolten.localhost:${DEV_PORT}\n`)
      continue
    }
    const name = p.name.slice(PROJECT_PREFIX.length)
    const gone = existsSync(p.folder) ? '' : ' (folder gone)'
    process.stdout.write(`${name}\t${states}\thttp://${name}.oksskolten.localhost:${DEV_PORT}\t${p.folder}${gone}\n`)
  }
}

function prune(): void {
  envFolder()
  let removed = 0
  for (const p of projects()) {
    if (p.name === SHARED_PROJECT || existsSync(p.folder)) continue
    log(`removing ${p.name} (${p.folder} is gone)`)
    // The worktree is gone, so this worktree's compose.dev.yaml names the volumes to remove
    const name = p.name.slice(PROJECT_PREFIX.length)
    compose({ folder: REPO, name, tag: 'unused', project: p.name }, ['down', '-v', '--remove-orphans'])
    removed++
  }
  log(removed === 0 ? 'nothing to remove' : `removed ${removed} environment(s)`)
}

function newEnv(args: string[]): void {
  const name = args.find((a, i) => !a.startsWith('--') && (i === 0 || !['--name'].includes(args[i - 1])))
  if (!name) fail('usage: dev:new <name>')
  if (!NAME_PATTERN.test(name) || name === 'shared') fail(`"${name}" cannot be an environment name: use a-z, 0-9 and -`)
  const here = realpathSync(process.cwd())
  const mainRoot = realpathSync(dirname(resolve(here, git(['rev-parse', '--git-common-dir'], here))))
  const dir = resolve(mainRoot, process.env.OKSSKOLTEN_DEV_WORKTREE_DIR || '.claude/worktrees', name)
  // <git user name>/<name> by default, when that name can be part of a branch name
  const user = capture('git', ['config', 'user.name'], here).out
  const prefix = process.env.OKSSKOLTEN_DEV_BRANCH_PREFIX ?? (/^[A-Za-z0-9._-]+$/.test(user) ? `${user}/` : '')
  const branch = `${prefix}${name}`
  if (existsSync(dir)) fail(`${dir} already exists`)
  if (capture('git', ['rev-parse', '--verify', '--quiet', `refs/heads/${branch}`], here).ok) fail(`branch ${branch} already exists`)

  run('git', ['fetch', 'origin'], mainRoot)
  const head = capture('git', ['symbolic-ref', '--short', 'refs/remotes/origin/HEAD'], mainRoot)
  const base = head.ok && head.out ? head.out : 'origin/main'
  run('git', ['worktree', 'add', '-b', branch, dir, base], mainRoot)
  log(`created ${dir} on ${branch} from ${base}`)

  const pass = ['--fresh', '--cron'].filter((f) => flag(args, f))
  run(process.execPath, ['--no-warnings=ExperimentalWarning', join(dir, 'scripts', 'dev.ts'), 'up', ...pass], dir)
}

// --- main ---

const [command, ...rest] = process.argv.slice(2)
try {
  switch (command) {
    case 'template':
      await template(rest)
      break
    case 'new':
      newEnv(rest)
      break
    case 'up':
      up(rest)
      break
    case 'down':
      down(rest)
      break
    case 'reset':
      reset(rest)
      break
    case 'ls':
      ls()
      break
    case 'prune':
      prune()
      break
    default:
      fail('usage: node scripts/dev.ts template | new | up | down | reset | ls | prune (see the top of scripts/dev.ts)')
  }
} catch (err) {
  process.stderr.write(`dev: ${err instanceof Error ? err.message : String(err)}\n`)
  process.exit(1)
}
