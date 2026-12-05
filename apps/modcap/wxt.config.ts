import { defineConfig } from 'wxt'

export default defineConfig({
  manifest: {
    name: 'ModCap',
    description: 'Capture how your legacy app is really used, for ModFactory.',
    version: '0.2.0',
    permissions: ['storage', 'activeTab', 'tabs', 'scripting', 'offscreen'],
    host_permissions: ['<all_urls>'],
    action: { default_title: 'ModCap' },
    icons: { 16: 'icon/16.png', 32: 'icon/32.png', 48: 'icon/48.png', 128: 'icon/128.png' },
  },
  webExt: { disabled: true },
  // The server looks for this name to offer the download in the setup wizard.
  zip: { artifactTemplate: 'modcap-{{version}}-{{browser}}.zip' },
  vite: () => ({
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
