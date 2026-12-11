import fs from 'node:fs'
import { parseEnv } from 'node:util'
import tailwindcss from '@tailwindcss/vite'
import react from '@vitejs/plugin-react'
import { defineConfig } from 'vite'

// The server's port: the environment, else .env in the install folder (npm start saves it there).
const envFile = new URL('../../.env', import.meta.url)
const fileEnv = fs.existsSync(envFile)
  ? (parseEnv(fs.readFileSync(envFile, 'utf8')) as Record<string, string>)
  : {}
const port = process.env.MODFACTORY_PORT ?? fileEnv.MODFACTORY_PORT ?? '6633'
const target = process.env.MODFACTORY_DEV_SERVER ?? `http://localhost:${port}`

export default defineConfig({
  plugins: [react(), tailwindcss()],
  server: {
    port: 5173,
    proxy: {
      '/api': {
        target,
        changeOrigin: true,
        // Keep the SSE stream flowing: don't let the proxy buffer it.
        configure: (proxy) => {
          proxy.on('proxyRes', (res) => {
            if (res.headers['content-type']?.includes('text/event-stream')) {
              res.headers['cache-control'] = 'no-cache'
              res.headers['x-accel-buffering'] = 'no'
            }
          })
        },
      },
      '/mcp': { target, changeOrigin: true },
      '/connect': { target, changeOrigin: true },
      '/healthz': { target, changeOrigin: true },
    },
  },
  build: { outDir: 'dist', emptyOutDir: true },
})
