import { defineConfig } from 'tsup'

export default defineConfig({
  entry: ['src/index.ts'],
  format: 'esm',
  target: 'node22',
  platform: 'node',
  clean: true,
  // Shared is a source-only workspace package: bundle it in.
  noExternal: ['@modfactory/shared'],
  banner: { js: '#!/usr/bin/env node' },
})
