// Where the prod folder is registered. `mise run prod:init` writes it; prod:* and the dev tasks read it.
// Uses only built-in modules (see scripts/prod.ts).

import { existsSync, readFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'

export const REGISTRATION = join(process.env.XDG_CONFIG_HOME || join(homedir(), '.config'), 'oksskolten', 'prod-dir')

/** The registered prod folder, or null when none is registered */
export function registeredProdFolder(): string | null {
  if (!existsSync(REGISTRATION)) return null
  const path = readFileSync(REGISTRATION, 'utf8').trim()
  return path === '' ? null : path
}
