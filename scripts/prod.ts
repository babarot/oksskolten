// Decides which folder is the prod folder, the only place where `mise run prod:*` may run.
//
//   node scripts/prod.ts init [--force]  register this checkout as the prod folder
//   node scripts/prod.ts check           exit non-zero unless this checkout is the registered prod folder
//
// The prod compose project is always named oksskolten-prod. Started from any other checkout, it would
// replace the running prod server with one that uses that checkout's (empty) ./data-prod. Whether
// ./data-prod/rss.db exists is not used: a first-time prod has no DB yet, and an old copy of the folder
// may have one. Instead, the real path of the prod folder is registered outside the repository, where
// copying or cloning the folder does not carry it along.
//
// Runs with Node's built-in type stripping and uses only built-in modules, so it works in a checkout
// that has no node_modules.

import { execFileSync } from 'node:child_process'
import { existsSync, mkdirSync, readFileSync, realpathSync, writeFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { dirname, join, resolve } from 'node:path'

const REGISTRATION = join(process.env.XDG_CONFIG_HOME || join(homedir(), '.config'), 'oksskolten', 'prod-dir')

// GIT_DIR, GIT_WORK_TREE and the like would let git answer for another folder than the one the
// task runs in, so they are dropped
function git(...args: string[]): string {
  const env = Object.fromEntries(Object.entries(process.env).filter(([key]) => !key.startsWith('GIT_')))
  return execFileSync('git', args, { encoding: 'utf8', env }).trim()
}

function fail(message: string): never {
  process.stderr.write(`prod: ${message}\n`)
  process.exit(1)
}

// The folder the task runs in. mise runs tasks from the folder of mise.toml, and docker compose
// resolves ./data-prod against it, so this is the folder the guard has to compare, not what git
// reports as the top of the work tree.
function taskFolder(): string {
  const folder = realpathSync(process.cwd())
  if (realpathSync(git('rev-parse', '--show-toplevel')) !== folder) {
    fail(`run this from the top of the checkout (${folder} is not)`)
  }
  return folder
}

function isLinkedWorktree(): boolean {
  const gitDir = resolve(git('rev-parse', '--git-dir'))
  const commonDir = resolve(git('rev-parse', '--git-common-dir'))
  return gitDir !== commonDir
}

function registered(): string | null {
  if (!existsSync(REGISTRATION)) return null
  const path = readFileSync(REGISTRATION, 'utf8').trim()
  return path === '' ? null : path
}

function init(force: boolean): void {
  if (isLinkedWorktree()) {
    fail('this is a linked worktree; run prod:init in the checkout that holds data-prod')
  }
  const root = taskFolder()
  const current = registered()
  if (current === root) {
    process.stdout.write(`prod: ${root} is already the prod folder\n`)
    return
  }
  if (current !== null && !force) {
    fail(`the prod folder is already registered as ${current}; pass --force to replace it`)
  }
  mkdirSync(dirname(REGISTRATION), { recursive: true })
  writeFileSync(REGISTRATION, `${root}\n`)
  process.stdout.write(`prod: registered ${root} as the prod folder (${REGISTRATION})\n`)
}

function check(): void {
  const current = registered()
  if (current === null) {
    fail(`no prod folder is registered; run "mise run prod:init" in the prod folder (${REGISTRATION})`)
  }
  const root = taskFolder()
  let target: string
  try {
    target = realpathSync(current)
  } catch {
    fail(`the registered prod folder ${current} does not exist`)
  }
  if (root !== target) {
    fail(`prod:* runs only in the prod folder ${target}; this is ${root}`)
  }
}

const [command, ...rest] = process.argv.slice(2)
switch (command) {
  case 'init':
    init(rest.includes('--force'))
    break
  case 'check':
    check()
    break
  default:
    fail('usage: node scripts/prod.ts init [--force] | check')
}
