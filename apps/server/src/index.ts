import { exec } from 'node:child_process'
import { serve } from '@hono/node-server'
import { MCP_PATH } from '@modfactory/shared'
import { config } from './config.ts'
import { dbFile, runMigrations } from './db/index.ts'
import { createApp } from './http/app.ts'
import { WHISPER_MODEL, warmUp } from './lib/transcribe.ts'
import { VERSION } from './version.ts'

runMigrations()

const app = createApp()

const server = serve({ fetch: app.fetch, port: config.port, hostname: config.host }, () => {
  const url = config.publicUrl
  console.log(`
  ◆ ModFactory v${VERSION}

  Console   ${url}
  MCP       ${url}${MCP_PATH}
  Data      ${dbFile}
`)
  // Load the speech model in the background (downloads ~80 MB the first time).
  void warmUp().then((asr) => {
    if (asr) console.log(`  Voice     transcribing locally with ${WHISPER_MODEL}`)
  })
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

// npm start checks the port first, but the server can also be started directly, or the port
// can be taken while npm start builds. Say what to do instead of printing a stack trace.
server.on('error', (err: NodeJS.ErrnoException) => {
  if (err.code !== 'EADDRINUSE') throw err
  console.error(`
  ✘ Port ${config.port} is already in use, so ModFactory can't start.

    Run npm start again: it finds out what's on the port and offers another one.
    Or choose a port yourself: MODFACTORY_PORT=6640 npm start
`)
  process.exit(1)
})
