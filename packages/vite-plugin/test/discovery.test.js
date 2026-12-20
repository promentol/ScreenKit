// LAN discovery and the lobby (src/discovery.js, src/dev.js).

import assert from 'node:assert/strict'
import { EventEmitter } from 'node:events'
import { mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'

import { createLobby, formatDeviceLog } from '../src/dev.js'
import { DEV_PROTOCOL, advertise, describeService, lanAddress } from '../src/discovery.js'

test('the service: unique name, port, and a TXT record with the LAN URL and protocol', () => {
  const root = mkdtempSync(join(tmpdir(), 'screenkit-disc-'))
  writeFileSync(join(root, 'package.json'), JSON.stringify({ name: 'tv-app' }))
  assert.deepEqual(describeService({ root, port: 5173, viteVersion: '8.3.0', address: '10.0.0.2', host: 'studio.local' }), {
    name: 'tv-app on studio',
    type: 'screenkit',
    protocol: 'tcp',
    port: 5173,
    txt: { name: 'tv-app', path: '/', vite: '8.3.0', proto: String(DEV_PROTOCOL), url: 'http://10.0.0.2:5173/' },
  })
})

test('lanAddress skips internal and IPv6 addresses', () => {
  assert.equal(
    lanAddress({
      lo0: [{ family: 'IPv4', address: '127.0.0.1', internal: true }],
      en0: [{ family: 'IPv6', address: 'fe80::1', internal: false }, { family: 'IPv4', address: '192.168.1.9', internal: false }],
    }),
    '192.168.1.9',
  )
  assert.equal(lanAddress({}), undefined)
})

test('advertise publishes once listening and stops when the server closes', async () => {
  const root = mkdtempSync(join(tmpdir(), 'screenkit-disc-'))
  writeFileSync(join(root, 'package.json'), JSON.stringify({ name: 'tv-app' }))
  const httpServer = new EventEmitter()
  httpServer.listening = false
  httpServer.address = () => ({ port: 5180 })
  const published = []
  const service = { stopped: false, stop() { this.stopped = true }, on() {} }
  const bonjour = { publish: (s) => (published.push(s), service) }
  const logs = []
  const server = { httpServer, config: { root, base: '/', logger: { info: (m) => logs.push(m), warn() {} } } }
  await advertise(server, { viteVersion: '7.3.6', bonjour })
  assert.equal(published.length, 0, 'nothing before listening')
  httpServer.listening = true
  httpServer.emit('listening')
  await new Promise((r) => setImmediate(r))
  assert.equal(published[0].port, 5180)
  assert.equal(published[0].txt.vite, '7.3.6')
  assert.match(logs[0], /advertised as "tv-app on /)
  httpServer.emit('close')
  assert.equal(service.stopped, true)
})

test('the lobby lists, pushes to and drops devices', () => {
  const lobby = createLobby()
  const res = () => {
    const r = new EventEmitter()
    r.lines = []
    r.write = (line) => r.lines.push(line)
    r.end = () => r.emit('close')
    return r
  }
  const tv = res()
  const id = lobby.join(tv, { id: 'tv-1', name: 'Living Room', platform: 'android' })
  assert.equal(id, 'tv-1')
  assert.deepEqual(lobby.list().map(({ id: i, name, platform }) => ({ i, name, platform })), [
    { i: 'tv-1', name: 'Living Room', platform: 'android' },
  ])
  assert.equal(lobby.push('tv-1', { type: 'open' }), true)
  assert.deepEqual(tv.lines, ['data: {"type":"open"}\n\n'])
  assert.equal(lobby.push('nope', { type: 'open' }), false)
  // The same device again replaces its old stream.
  const again = res()
  lobby.join(again, { id: 'tv-1', name: 'Living Room' })
  assert.equal(lobby.list().length, 1)
  assert.equal(lobby.broadcast({ type: 'reload' }), 1)
  again.emit('close')
  assert.deepEqual(lobby.list(), [])
})

test('device log lines name the device and the level', () => {
  assert.equal(formatDeviceLog({ device: 'Living Room', level: 'warn', text: 'low memory' }), '[Living Room] warn: low memory')
  assert.equal(formatDeviceLog({ device: 'Living Room', level: 'log', text: 'hi' }), '[Living Room] hi')
})
