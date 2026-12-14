import { createHash } from 'node:crypto'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { parseEnv } from 'node:util'
import { DEFAULT_PORT, MODCAP_STORE_URL } from '@modfactory/shared'

/** The install folder (repo root): this file is in apps/server/src, the build in apps/server/dist. */
export const installDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../..')

// npm start (scripts/launch.mjs) saves the port and data folder it asks about to .env in the
// install folder. Variables set in the environment win. Tests don't read it, so they stay isolated.
const envFile = path.join(installDir, '.env')
if (!process.env.VITEST && fs.existsSync(envFile)) {
  const vars = parseEnv(fs.readFileSync(envFile, 'utf8')) as Record<string, string>
  for (const [key, value] of Object.entries(vars)) process.env[key] ??= value
}

/** `~` is the home folder; relative paths are relative to the install folder. Same rule as launch.mjs. */
const resolveDir = (p: string) =>
  p.startsWith('~')
    ? path.resolve(path.join(os.homedir(), p.slice(1)))
    : path.resolve(installDir, p)

const port = Number(process.env.MODFACTORY_PORT ?? DEFAULT_PORT)
const host = process.env.MODFACTORY_HOST ?? '127.0.0.1'
const dataDir = resolveDir(process.env.MODFACTORY_DATA_DIR ?? '~/.modfactory')

export const config = {
  port,
  host,
  dataDir,
  /**
   * Identifies the data folder without revealing its path. /healthz reports it, so npm start can
   * tell whether a ModFactory already running on its port uses the same data. Same as launch.mjs.
   */
  instanceId: createHash('sha256').update(dataDir).digest('hex').slice(0, 16),
  /** The address participants' browsers and AI clients use to reach this server. */
  publicUrl: (process.env.MODFACTORY_PUBLIC_URL ?? `http://localhost:${port}`).replace(/\/$/, ''),
  /** Where the built console lives. Set by the build; overridable for custom layouts. */
  consoleDir: process.env.MODFACTORY_CONSOLE_DIR,
  /** Where the built ModCap extension lives (contains chrome-mv3/ and the zip). */
  modcapDir: process.env.MODFACTORY_MODCAP_DIR,
  /**
   * Where people install ModCap: the Chrome Web Store listing. Set it empty to offer only this
   * server's own build (a zip to load unpacked), e.g. on a network without the store.
   */
  modcapInstallUrl: process.env.MODFACTORY_MODCAP_INSTALL_URL ?? MODCAP_STORE_URL,
  /**
   * Where invite emails go out, e.g. smtps://resend:re_KEY@smtp.resend.com:465. Empty: the
   * console shows each invite for the admin to send themselves. Holds a password: never log it.
   */
  smtpUrl: process.env.MODFACTORY_SMTP_URL ?? '',
  /** The From of invite emails, e.g. "ModFactory <modfactory@example.com>". */
  emailFrom: process.env.MODFACTORY_EMAIL_FROM ?? '',
  openBrowser: process.env.MODFACTORY_OPEN !== '0' && process.env.NODE_ENV !== 'development',
  sessionTtlDays: 30,
} as const
