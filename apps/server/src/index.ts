import { exec } from 'node:child_process'
import { serve } from '@hono/node-server'
import { MCP_PATH } from '@modfactory/shared'
import { config } from './config.ts'
import { dbFile, runMigrations } from './db/index.ts'
import { createApp } from './http/app.ts'
import { VERSION } from './version.ts'

runMigrations()

const app = createApp()

serve({ fetch: app.fetch, port: config.port, hostname: config.host }, () => {
  const url = config.publicUrl
  console.log(`
  ◆ ModFactory v${VERSION}

  Console   ${url}
  MCP       ${url}${MCP_PATH}
  Data      ${dbFile}
`)
  if (config.openBrowser && process.stdout.isTTY) {
    const cmd =
      process.platform === 'darwin'
        ? 'open'
        : process.platform === 'win32'
          ? 'start ""'
          : 'xdg-open'
    exec(`${cmd} ${url}`)
  }
})
