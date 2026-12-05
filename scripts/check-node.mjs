// Runs before install and start. On an older Node, native modules crash with a bare
// "Segmentation fault", so stop early and say what to do.
const [major] = process.versions.node.split('.').map(Number)
if (major < 22) {
  console.error(`
  ✘ ModFactory needs Node.js 22 or newer. This terminal is using Node ${process.versions.node}.

    With nvm:   nvm install       (reads .nvmrc, installs and switches to Node 24)
    Then:       rm -rf node_modules && npm install && npm start
`)
  process.exit(1)
}
