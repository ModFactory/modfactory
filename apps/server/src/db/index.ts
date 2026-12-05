import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import Database from 'better-sqlite3'
import { drizzle } from 'drizzle-orm/better-sqlite3'
import { migrate } from 'drizzle-orm/better-sqlite3/migrator'
import { config } from '../config.ts'
import * as schema from './schema.ts'

fs.mkdirSync(path.join(config.dataDir, 'blobs'), { recursive: true })

export const dbFile = path.join(config.dataDir, 'modfactory.db')
const sqlite = new Database(dbFile)
sqlite.pragma('journal_mode = WAL')
sqlite.pragma('foreign_keys = ON')
sqlite.pragma('busy_timeout = 5000')

export const db = drizzle(sqlite, { schema })
export { schema }

/** Migrations ship next to the code: ../drizzle from src/db (dev) and from dist (build). */
function migrationsDir(): string {
  const here = path.dirname(fileURLToPath(import.meta.url))
  for (const candidate of [path.resolve(here, '../../drizzle'), path.resolve(here, '../drizzle')]) {
    if (fs.existsSync(path.join(candidate, 'meta/_journal.json'))) return candidate
  }
  throw new Error('Could not find the drizzle migrations folder.')
}

export function runMigrations() {
  migrate(db, { migrationsFolder: migrationsDir() })
}

export const now = () => new Date().toISOString()
