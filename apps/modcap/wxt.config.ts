import { defineConfig } from 'wxt'

export default defineConfig({
  manifest: {
    name: 'ModCap',
    description:
      "Record how people really use your legacy web app, with their narration, and send it to your team's ModFactory server.",
    version: '0.2.2',
    homepage_url: 'https://modfactory.dev',
    // runtime.getContexts (offscreen recorder check) needs Chrome 116.
    minimum_chrome_version: '116',
    // Each one is justified for Chrome Web Store review in store/listing.md: keep that in step.
    // tabs/activeTab are not needed: <all_urls> already gives tab URLs and captureVisibleTab.
    permissions: ['storage', 'scripting', 'offscreen'],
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
