import { defineConfig } from 'tsup'

export default defineConfig({
  // The Mermaid checker runs in a worker thread, so it is its own entry (see src/lib/mermaid.ts).
  entry: { index: 'src/index.ts', 'mermaid-worker': 'src/lib/mermaid-worker.ts' },
  format: 'esm',
  target: 'node22',
  platform: 'node',
  clean: true,
  // Shared is a source-only workspace package: bundle it in.
  noExternal: ['@modfactory/shared'],
  banner: { js: '#!/usr/bin/env node' },
})
