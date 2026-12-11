import fs from 'node:fs'
import http from 'node:http'
import type { AddressInfo } from 'node:net'
import os from 'node:os'
import path from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import {
  canListen,
  findFreePort,
  ownerOf,
  probe,
  readEnvFile,
  resolveDataDir,
  updateEnvFile,
} from '../launch.mjs'

const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'modfactory-launch-'))

describe('updateEnvFile', () => {
  it('creates the file with a header', () => {
    const file = path.join(tmp(), '.env')
    updateEnvFile(file, { MODFACTORY_PORT: '6634' })
    expect(fs.readFileSync(file, 'utf8')).toMatch(
      /^# ModFactory settings[\s\S]*\nMODFACTORY_PORT=6634\n$/,
    )
    expect(readEnvFile(file)).toEqual({ MODFACTORY_PORT: '6634' })
  })

  it('changes a key where it stands and keeps comments and other settings', () => {
    const file = path.join(tmp(), '.env')
    fs.writeFileSync(
      file,
      '# mine\nMODFACTORY_PORT=6633\nMODFACTORY_TRANSCRIBE=0\n# MODFACTORY_DATA_DIR=~/x\n',
    )
    updateEnvFile(file, { MODFACTORY_PORT: '6640', MODFACTORY_DATA_DIR: './.modfactory' })
    expect(fs.readFileSync(file, 'utf8')).toBe(
      '# mine\nMODFACTORY_PORT=6640\nMODFACTORY_TRANSCRIBE=0\n# MODFACTORY_DATA_DIR=~/x\nMODFACTORY_DATA_DIR=./.modfactory\n',
    )
  })

  it('quotes values with spaces so they read back the same', () => {
    const file = path.join(tmp(), '.env')
    updateEnvFile(file, { MODFACTORY_DATA_DIR: '/Volumes/My Disk/mf' })
    expect(readEnvFile(file).MODFACTORY_DATA_DIR).toBe('/Volumes/My Disk/mf')
  })
})

describe('resolveDataDir', () => {
  it('expands ~ and resolves relative paths against the install folder', () => {
    expect(resolveDataDir('~/.modfactory/', '/srv/mf')).toBe(path.join(os.homedir(), '.modfactory'))
    expect(resolveDataDir('./.modfactory', '/srv/mf')).toBe(path.resolve('/srv/mf/.modfactory'))
    expect(resolveDataDir('/data/mf', '/srv/mf')).toBe(path.resolve('/data/mf'))
  })
})

describe('ownerOf', () => {
  it('reads install.json, and is null without it', () => {
    const dir = tmp()
    expect(ownerOf(dir)).toBeNull()
    fs.writeFileSync(path.join(dir, 'install.json'), JSON.stringify({ installDir: '/srv/mf' }))
    expect(ownerOf(dir)).toBe('/srv/mf')
  })
})

describe('probe', () => {
  const servers: http.Server[] = []
  afterEach(() => {
    for (const s of servers.splice(0)) s.close()
  })
  const listen = (handler: http.RequestListener) =>
    new Promise<number>((resolve) => {
      const s = http.createServer(handler)
      servers.push(s)
      s.listen(0, '127.0.0.1', () => resolve((s.address() as AddressInfo).port))
    })
  const reply = (body: unknown) => (_: http.IncomingMessage, res: http.ServerResponse) =>
    res.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify(body))

  it('recognizes ModFactory and the data folder it uses', async () => {
    const port = await listen(
      reply({ ok: true, app: 'modfactory', version: '0.1.1', instance: 'abc' }),
    )
    expect(await probe(port, '127.0.0.1')).toEqual({
      kind: 'modfactory',
      version: '0.1.1',
      instance: 'abc',
    })
  })

  it('recognizes earlier ModFactory versions, which only said ok', async () => {
    const port = await listen(reply({ ok: true }))
    expect(await probe(port, '127.0.0.1')).toEqual({ kind: 'modfactory' })
  })

  it('reports other programs', async () => {
    const port = await listen((_, res) => res.writeHead(404).end('nope'))
    expect(await probe(port, '127.0.0.1')).toEqual({ kind: 'other' })
  })

  it('reports a free port, and finds the next free one', async () => {
    const taken = await listen(reply({ ok: true }))
    expect(await canListen(taken, '127.0.0.1')).toBe(false)
    const next = await findFreePort(taken - 1, '127.0.0.1', new Set())
    expect(next).not.toBe(taken)
    expect(await probe(next, '127.0.0.1')).toEqual({ kind: 'free' })
  })
})
