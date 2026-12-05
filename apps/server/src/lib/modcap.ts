/**
 * Finds the ModCap build that ships with this server, so the setup wizard can offer it
 * as a download and check that the installed extension is current.
 */
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { config } from '../config.ts'

export interface ModcapBuild {
  version: string
  /** Absolute path of the zip, if `npm run zip -w @modfactory/modcap` has run. */
  zipPath: string | null
}

function modcapDir(): string | undefined {
  const here = path.dirname(fileURLToPath(import.meta.url))
  // src/lib (dev) and dist (build) both sit under apps/server.
  const candidates = [
    config.modcapDir,
    path.resolve(here, '../../../modcap/.output'),
    path.resolve(here, '../../modcap/.output'),
  ]
  return candidates.find((d): d is string => !!d && fs.existsSync(d))
}

/** Read on each call (cheap): rebuilding the extension shouldn't need a server restart. */
export function findModcapBuild(): ModcapBuild | null {
  const dir = modcapDir()
  if (!dir) return null
  try {
    const manifest = JSON.parse(fs.readFileSync(path.join(dir, 'chrome-mv3/manifest.json'), 'utf8'))
    const version = String(manifest.version)
    const zip = path.join(dir, `modcap-${version}-chrome.zip`)
    return { version, zipPath: fs.existsSync(zip) ? zip : null }
  } catch {
    return null
  }
}
