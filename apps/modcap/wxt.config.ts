import { defineConfig } from 'wxt'

export default defineConfig({
  manifest: {
    name: 'ModCap',
    description:
      'Record real workflows in legacy web apps: clicks, screens, API calls and narration in sync, ready for your AI to turn into specs.',
    version: '0.4.0',
    homepage_url: 'https://modfactory.dev',
    // runtime.getContexts (offscreen recorder check) needs Chrome 116.
    minimum_chrome_version: '116',
    // Each one is justified for Chrome Web Store review in store/listing.md: keep that in step.
    // tabs/activeTab are not needed: <all_urls> already gives tab URLs and captureVisibleTab.
    // alarms: check for new capture requests every minute. Shows no install warning.
    permissions: ['storage', 'scripting', 'offscreen', 'alarms'],
    host_permissions: ['<all_urls>'],
    // 'wasm-unsafe-eval' lets ModCap's own pages run WebAssembly: the offscreen recorder and the
    // mic test transcribe narration with Whisper on ONNX Runtime. Scripts stay 'self'.
    content_security_policy: {
      extension_pages: "script-src 'self' 'wasm-unsafe-eval'; object-src 'self';",
    },
    action: { default_title: 'ModCap' },
    icons: { 16: 'icon/16.png', 32: 'icon/32.png', 48: 'icon/48.png', 128: 'icon/128.png' },
  },
  // Not .output (WXT's default): a dot folder is hidden in file pickers, e.g. the store upload.
  outDir: 'dist',
  webExt: { disabled: true },
  // The server looks for this name to offer the download in the setup wizard.
  zip: { artifactTemplate: 'modcap-{{version}}-{{browser}}.zip' },
  vite: () => ({
    resolve: {
      alias: [
        // transformers.js asks for ONNX Runtime's WebGPU build (28 MB of WebAssembly). Whisper
        // base.en runs fine on the CPU build (14 MB): ship that one. It's the same API.
        { find: /^onnxruntime-web\/webgpu$/, replacement: 'onnxruntime-web/wasm' },
      ],
    },
    worker: { format: 'es' },
    build: {
      rollupOptions: {
        // @modfactory/shared is pure (schemas + constants). Let unused zod schemas tree-shake
        // out of the content scripts, which load on every page.
        treeshake: {
          moduleSideEffects: (id: string) => !/packages[\\/]shared[\\/]/.test(id),
          manualPureFunctions: ['z'],
        },
      },
    },
  }),
})
