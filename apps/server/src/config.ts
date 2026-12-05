import os from 'node:os'
import path from 'node:path'
import { DEFAULT_PORT } from '@modfactory/shared'

const expandHome = (p: string) => (p.startsWith('~') ? path.join(os.homedir(), p.slice(1)) : p)

const port = Number(process.env.MODFACTORY_PORT ?? DEFAULT_PORT)
const host = process.env.MODFACTORY_HOST ?? '127.0.0.1'

export const config = {
  port,
  host,
  dataDir: path.resolve(expandHome(process.env.MODFACTORY_DATA_DIR ?? '~/.modfactory')),
  /** The address participants' browsers and AI clients use to reach this server. */
  publicUrl: (process.env.MODFACTORY_PUBLIC_URL ?? `http://localhost:${port}`).replace(/\/$/, ''),
  /** Where the built console lives. Set by the build; overridable for custom layouts. */
  consoleDir: process.env.MODFACTORY_CONSOLE_DIR,
  /** Where the built ModCap extension lives (contains chrome-mv3/ and the zip). */
  modcapDir: process.env.MODFACTORY_MODCAP_DIR,
  /** Chrome Web Store (or other) install URL for ModCap. Empty until it is published. */
  modcapInstallUrl: process.env.MODFACTORY_MODCAP_INSTALL_URL ?? '',
  openBrowser: process.env.MODFACTORY_OPEN !== '0' && process.env.NODE_ENV !== 'development',
  sessionTtlDays: 30,
} as const
