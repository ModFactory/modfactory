import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { serveStatic } from '@hono/node-server/serve-static'
import { Hono } from 'hono'
import { HTTPException } from 'hono/http-exception'
import { logger } from 'hono/logger'
import { config } from '../config.ts'
import { DomainError } from '../domain.ts'
import { findModcapBuild } from '../lib/modcap.ts'
import { mcp } from '../mcp/route.ts'
import { VERSION } from '../version.ts'
import { api } from './api.ts'
import { connect } from './connect.ts'
import { ext } from './ext.ts'

function consoleDir(): string | undefined {
  const here = path.dirname(fileURLToPath(import.meta.url))
  const candidates = [
    config.consoleDir,
    path.resolve(here, '../../../console/dist'),
    path.resolve(here, '../../console/dist'),
  ]
  return candidates.find((d): d is string => !!d && fs.existsSync(path.join(d, 'index.html')))
}

export function createApp() {
  const app = new Hono()

  if (process.env.MODFACTORY_LOG !== '0') app.use('*', logger())

  app.onError((err, c) => {
    if (err instanceof DomainError) return c.json({ error: err.message }, err.status)
    if (err instanceof HTTPException) return err.getResponse()
    console.error(err)
    return c.json({ error: 'Internal error' }, 500)
  })

  // npm start (scripts/launch.mjs) reads this to recognize a ModFactory already on its port.
  app.get('/healthz', (c) =>
    c.json({ ok: true, app: 'modfactory', version: VERSION, instance: config.instanceId }),
  )
  app.route('/api/ext', ext)
  app.route('/api', api)
  app.route('/mcp', mcp)
  app.route('/connect', connect)

  // The ModCap build bundled with this server, for installs before it's on the Chrome Web Store.
  app.get('/downloads/modcap.zip', (c) => {
    const build = findModcapBuild()
    if (!build?.zipPath)
      return c.text('ModCap has not been built. Run `npm run build:modcap`.', 404)
    return c.body(fs.readFileSync(build.zipPath), 200, {
      'content-type': 'application/zip',
      'content-disposition': `attachment; filename="modcap-${build.version}.zip"`,
      'cache-control': 'no-store',
    })
  })

  // The admin console (React SPA). In dev, Vite serves it on :5173 and proxies here.
  const dir = consoleDir()
  if (dir) {
    const root = path.relative(process.cwd(), dir)
    app.use('/*', serveStatic({ root }))
    app.get('*', serveStatic({ root, path: 'index.html' }))
  } else {
    app.get('/', (c) =>
      c.text(
        'ModFactory server is running. The console is not built: run `npm run build:app`, or `npm run dev` for development.',
      ),
    )
  }

  return app
}
