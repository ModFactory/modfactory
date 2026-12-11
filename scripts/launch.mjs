/**
 * npm start: decide where this install runs, build it, then start the server.
 *
 * Before building it checks two things, and asks only when there is a choice to make:
 *
 *  - The port (6633 unless MODFACTORY_PORT says otherwise).
 *      free                    start there
 *      this install's server   it's already running: open it in the browser
 *      another ModFactory      open that one, or start this install separately
 *                              (its own port and data folder)
 *      another program         use the next free port, or quit to free it
 *
 *  - The data folder (~/.modfactory unless MODFACTORY_DATA_DIR says otherwise). Every install
 *    on this machine would use it, so a new install that finds another install's data there
 *    asks whether to share it or keep its own. <dataDir>/install.json records which install
 *    the folder belongs to.
 *
 * Choices are saved to .env in the install folder. The server reads that file too (see
 * apps/server/src/config.ts), so later starts, and npm run dev, don't ask again.
 * Without a terminal (CI, scripts) it never asks: it starts as configured, or stops and says
 * what to change.
 *
 * Plain Node with no dependencies, so it runs before anything is built.
 */
import { spawn, spawnSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import fs from 'node:fs'
import net from 'node:net'
import os from 'node:os'
import path from 'node:path'
import { createInterface } from 'node:readline/promises'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { parseEnv } from 'node:util'

export const INSTALL_DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')

// Same values as packages/shared/src/constants.ts (this script can't import TypeScript).
export const DEFAULT_PORT = 6633
const DEFAULT_DATA_DIR = '~/.modfactory'
/** The data folder a separate install gets: inside its own folder. */
const LOCAL_DATA_DIR = './.modfactory'
/** Ports near ours that Chrome refuses to connect to (ERR_UNSAFE_PORT). */
const CHROME_UNSAFE_PORTS = new Set([6665, 6666, 6667, 6668, 6669, 6697])
const OWNER_FILE = 'install.json'

/* ------------------------------ helpers ------------------------------ */

/** `~` is the home folder; relative paths are relative to the install folder. Same rule as config.ts. */
export const resolveDataDir = (p, installDir = INSTALL_DIR) =>
  p.startsWith('~')
    ? path.resolve(path.join(os.homedir(), p.slice(1)))
    : path.resolve(installDir, p)

/** What the server's /healthz reports as `instance` for a data folder. Same as config.ts. */
export const instanceId = (absDataDir) =>
  createHash('sha256').update(absDataDir).digest('hex').slice(0, 16)

const tilde = (p) => {
  const home = os.homedir()
  return p === home || p.startsWith(home + path.sep) ? `~${p.slice(home.length)}` : p
}

export function readEnvFile(file) {
  return fs.existsSync(file) ? parseEnv(fs.readFileSync(file, 'utf8')) : {}
}

/**
 * Set keys in a .env file, keeping everything else (comments, other settings) as it is.
 * A key that's already set is changed where it stands; a new one goes at the end.
 */
export function updateEnvFile(file, updates) {
  const exists = fs.existsSync(file)
  const lines = exists
    ? fs.readFileSync(file, 'utf8').replace(/\n$/, '').split('\n')
    : [
        '# ModFactory settings for this install. npm start saves its choices here.',
        '# The server reads this file too. All settings: .env.example',
      ]
  for (const [key, value] of Object.entries(updates)) {
    const v = /[\s#"']/.test(value) ? JSON.stringify(value) : value
    const at = lines.findIndex((l) => new RegExp(`^\\s*(export\\s+)?${key}\\s*=`).test(l))
    if (at >= 0) lines[at] = `${key}=${v}`
    else lines.push(`${key}=${v}`)
  }
  fs.writeFileSync(file, `${lines.join('\n')}\n`)
}

/** The install a data folder belongs to, from <dataDir>/install.json. */
export function ownerOf(absDataDir) {
  try {
    return JSON.parse(fs.readFileSync(path.join(absDataDir, OWNER_FILE), 'utf8')).installDir ?? null
  } catch {
    return null
  }
}

function claim(absDataDir, installDir) {
  fs.mkdirSync(absDataDir, { recursive: true })
  fs.writeFileSync(
    path.join(absDataDir, OWNER_FILE),
    `${JSON.stringify({ installDir, note: 'The ModFactory install this data belongs to. npm start reads it.' }, null, 2)}\n`,
  )
}

/** Can we listen on this port? */
export function canListen(port, host) {
  return new Promise((resolve) => {
    const s = net.createServer()
    s.once('error', () => resolve(false))
    s.listen({ port, host, exclusive: true }, () => s.close(() => resolve(true)))
  })
}

/** GET /healthz. The JSON body if something answers over HTTP ({} if it isn't JSON), else null. */
async function health(port, host) {
  try {
    const res = await fetch(`http://${host}:${port}/healthz`, { signal: AbortSignal.timeout(1500) })
    return await res.json().catch(() => ({}))
  } catch {
    return null
  }
}

/**
 * What's on a port:
 *   { kind: 'free' }
 *   { kind: 'modfactory', version?, instance? }   (no instance: a version from before this check)
 *   { kind: 'other' }
 */
export async function probe(port, host) {
  const probeHost = host === '0.0.0.0' || host === '::' ? '127.0.0.1' : host
  const h = await health(port, probeHost)
  if (h?.app === 'modfactory')
    return { kind: 'modfactory', version: h.version, instance: h.instance }
  // ModFactory before 0.1.1 answered { ok: true } and nothing else.
  if (h && h.ok === true && Object.keys(h).length === 1) return { kind: 'modfactory' }
  if (h || !(await canListen(port, host))) return { kind: 'other' }
  return { kind: 'free' }
}

/** The first port after `from` that nothing uses and Chrome will connect to. */
export async function findFreePort(from, host, avoid = new Set()) {
  for (let p = from + 1; p < from + 200; p++) {
    if (CHROME_UNSAFE_PORTS.has(p) || avoid.has(p)) continue
    if ((await probe(p, host)).kind === 'free') return p
  }
  throw new Error(`No free port found after ${from}. Set MODFACTORY_PORT.`)
}

function openBrowser(url) {
  if (process.env.MODFACTORY_OPEN === '0') return
  const [cmd, ...args] =
    process.platform === 'darwin'
      ? ['open', url]
      : process.platform === 'win32'
        ? ['cmd', '/c', 'start', '', url]
        : ['xdg-open', url]
  spawn(cmd, args, { stdio: 'ignore', detached: true })
    .on('error', () => {})
    .unref()
}

/** Ask a numbered question. Enter picks the default. Returns the chosen option's `value`. */
async function choose(question, options, defaultIndex = 0) {
  console.log(`\n  ${question}\n`)
  options.forEach((o, i) => {
    console.log(`    ${i + 1}) ${o.label}`)
    if (o.detail) console.log(`       ${o.detail}`)
  })
  const rl = createInterface({ input: process.stdin, output: process.stdout })
  rl.on('SIGINT', () => {
    console.log()
    process.exit(130)
  })
  try {
    for (;;) {
      const answer = (
        await rl.question(`\n  Choose 1-${options.length} [${defaultIndex + 1}]: `)
      ).trim()
      const n = answer === '' ? defaultIndex + 1 : Number(answer)
      if (Number.isInteger(n) && n >= 1 && n <= options.length) return options[n - 1].value
    }
  } finally {
    rl.close()
  }
}

const say = (msg) => console.log(`\n  ${msg}`)
function fail(msg) {
  console.error(`\n  ✘ ${msg}\n`)
  process.exit(1)
}

function portUserHint(port) {
  return process.platform === 'win32'
    ? `netstat -ano | findstr :${port}`
    : `lsof -nP -iTCP:${port} -sTCP:LISTEN`
}

/* ------------------------------- main ------------------------------- */

async function main() {
  const envFile = path.join(INSTALL_DIR, '.env')
  const fileEnv = readEnvFile(envFile)
  const setting = (key) => process.env[key] ?? fileEnv[key]
  const interactive = !!(process.stdin.isTTY && process.stdout.isTTY) && !process.env.CI

  const host = setting('MODFACTORY_HOST') ?? '127.0.0.1'
  let port = Number(setting('MODFACTORY_PORT') ?? DEFAULT_PORT)
  const dataSetting = setting('MODFACTORY_DATA_DIR') ?? DEFAULT_DATA_DIR
  let dataDir = resolveDataDir(dataSetting)

  // Could this data folder be another install's? Not if someone chose it (in .env or the
  // environment). Otherwise: install.json names another install that still exists, or there's
  // data with no install.json (an earlier version, or started without npm start).
  const dataChosen = setting('MODFACTORY_DATA_DIR') !== undefined
  const owner = ownerOf(dataDir)
  const ownedElsewhere =
    !dataChosen && owner !== null && owner !== INSTALL_DIR && fs.existsSync(owner)
  const unclaimed =
    !dataChosen && owner === null && fs.existsSync(path.join(dataDir, 'modfactory.db'))

  const updates = {}
  let separated = false
  /** Give this install its own data folder and port. */
  const separate = async (newPort) => {
    dataDir = resolveDataDir(LOCAL_DATA_DIR)
    port = newPort ?? (await findFreePort(DEFAULT_PORT, host, new Set([port])))
    updates.MODFACTORY_DATA_DIR = LOCAL_DATA_DIR
    updates.MODFACTORY_PORT = String(port)
    separated = true
  }
  const localDir = tilde(resolveDataDir(LOCAL_DATA_DIR))

  // 1. The port.
  const found = await probe(port, host)
  if (found.kind === 'modfactory') {
    const runningUrl = `http://localhost:${port}`
    const sameData = found.instance === instanceId(dataDir)
    if (sameData && (!(ownedElsewhere || unclaimed) || !interactive)) {
      say(`◆ ModFactory is already running at ${runningUrl}. Opening it.`)
      console.log(
        '    To restart it, press Ctrl+C in the terminal where it runs, then npm start again.\n',
      )
      openBrowser(runningUrl)
      return
    }
    if (!interactive)
      fail(
        `Another ModFactory is running on port ${port}. Set MODFACTORY_PORT and MODFACTORY_DATA_DIR for this one.`,
      )
    const next = await findFreePort(port, host)
    // Keep this install's data if it's its own and not the running server's.
    const ownData = !sameData && found.instance !== undefined && !ownedElsewhere && !unclaimed
    const title = !found.instance
      ? `An earlier version of ModFactory is already running on port ${port}.`
      : sameData
        ? `ModFactory v${found.version} is already running on port ${port}, with the data in ${tilde(dataDir)}${ownedElsewhere ? ` (from the install in ${tilde(owner)})` : ''}.`
        : `ModFactory v${found.version} from another install is already running on port ${port}.`
    const choice = await choose(title, [
      {
        label: 'Open the running ModFactory',
        detail: "This install doesn't start.",
        value: 'open',
      },
      {
        label: `Start this install separately, on port ${next}`,
        detail: ownData
          ? `It keeps its data in ${tilde(dataDir)}.`
          : `With its own data in ${localDir}, and its own setup.`,
        value: 'separate',
      },
      { label: 'Quit', value: 'quit' },
    ])
    if (choice === 'open') {
      say(`Opening ${runningUrl}\n`)
      openBrowser(runningUrl)
      return
    }
    if (choice === 'quit') return
    if (ownData) {
      port = next
      updates.MODFACTORY_PORT = String(port)
    } else {
      await separate(next)
    }
  } else if (found.kind === 'other') {
    if (!interactive)
      fail(
        `Port ${port} is used by another program. Free it, or set MODFACTORY_PORT. To see what's on it: ${portUserHint(port)}`,
      )
    const next = await findFreePort(port, host)
    const choice = await choose(`Another program is using port ${port}.`, [
      {
        label: `Use port ${next} instead`,
        detail: 'Saved for this install, so it keeps using that port.',
        value: 'move',
      },
      {
        label: 'Quit, so I can free the port',
        detail: `To see what's on it: ${portUserHint(port)}`,
        value: 'quit',
      },
    ])
    if (choice === 'quit') return
    port = next
    updates.MODFACTORY_PORT = String(port)
  }

  // 2. The data folder, unless the port step already gave this install its own.
  if (!separated && interactive && ownedElsewhere) {
    const choice = await choose(
      `${tilde(dataDir)} holds the data of the ModFactory install in ${tilde(owner)}.`,
      [
        {
          label: 'Keep separate data for this install',
          detail: `In ${localDir}, with its own setup and its own port.`,
          value: 'separate',
        },
        {
          label: 'Share that data',
          detail: 'Both installs see the same projects and recordings. Only one can run at a time.',
          value: 'share',
        },
      ],
    )
    if (choice === 'separate') await separate()
    else updates.MODFACTORY_DATA_DIR = dataSetting
  } else if (!separated && interactive && unclaimed) {
    const choice = await choose(
      `There is ModFactory data in ${tilde(dataDir)} already, from this install or another one.`,
      [
        {
          label: 'Use it',
          detail: 'Pick this if you used ModFactory from this folder before.',
          value: 'use',
        },
        {
          label: 'Keep separate data for this install',
          detail: `In ${localDir}, with its own setup and its own port.`,
          value: 'separate',
        },
      ],
    )
    if (choice === 'separate') await separate()
  }

  if (Object.keys(updates).length) {
    updateEnvFile(envFile, updates)
    say(
      `Saved to .env: ${Object.entries(updates)
        .map(([k, v]) => `${k}=${v}`)
        .join(', ')}`,
    )
    const publicUrl = setting('MODFACTORY_PUBLIC_URL')
    if (updates.MODFACTORY_PORT && publicUrl)
      console.log(
        `    MODFACTORY_PUBLIC_URL is set to ${publicUrl}. Change it if it should use port ${port}.`,
      )
  }
  // Record that this data belongs to this install, unless another install that still exists has it.
  const current = ownerOf(dataDir)
  if (current !== INSTALL_DIR && !(current && fs.existsSync(current))) claim(dataDir, INSTALL_DIR)

  // 3. Build, then start.
  if (!process.argv.includes('--no-build')) {
    const npm = process.env.npm_execpath
    const build = npm
      ? spawnSync(process.execPath, [npm, 'run', 'build:app'], {
          cwd: INSTALL_DIR,
          stdio: 'inherit',
        })
      : spawnSync('npm', ['run', 'build:app'], {
          cwd: INSTALL_DIR,
          stdio: 'inherit',
          shell: process.platform === 'win32',
        })
    if (build.status !== 0) process.exit(build.status ?? 1)
  }

  const serverDir = path.join(INSTALL_DIR, 'apps/server')
  const child = spawn(process.execPath, [path.join(serverDir, 'dist/index.js')], {
    cwd: serverDir,
    stdio: 'inherit',
    env: { ...process.env, MODFACTORY_PORT: String(port), MODFACTORY_DATA_DIR: dataDir },
  })
  // Ctrl+C reaches the server too (same terminal); wait for it to finish shutting down.
  for (const sig of ['SIGINT', 'SIGTERM', 'SIGHUP']) process.on(sig, () => child.kill(sig))
  child.on('exit', (code, signal) => process.exit(code ?? (signal ? 0 : 1)))
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().catch((err) => fail(err?.message ?? String(err)))
}
