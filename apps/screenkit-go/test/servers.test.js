// The launcher's data layer: rows from discovered servers, and the lobbies.

import assert from 'node:assert/strict'
import { test } from 'node:test'

import { DEV_PROTOCOL, createLobbies, describe, devApi, rowsFor } from '../src/servers.js'

const server = (name, url, txt) => ({ name, url, host: 'mac.local', port: 5173, txt })
const ok = { name: 'tv-app', vite: '8.3.0', proto: String(DEV_PROTOCOL) }

test('a row says what the server is and where; an incompatible one says why', () => {
  assert.deepEqual(describe(server('tv-app on mac', 'http://10.0.0.2:5173/', ok)), {
    key: 'tv-app on mac',
    url: 'http://10.0.0.2:5173/',
    title: 'tv-app',
    detail: '10.0.0.2:5173  |  Vite 8.3.0',
    compatible: true,
  })
  assert.match(describe(server('a', 'http://h/', { ...ok, proto: String(DEV_PROTOCOL + 1) })).detail, /needs a newer ScreenKit Go/)
  assert.match(describe(server('a', 'http://h/', { ...ok, proto: '0' })).detail, /update @screenkit\/vite-plugin/)
  assert.equal(describe(server('a', 'http://h/', {})).compatible, false)
})

test('rows: one per URL (the latest), sorted by title', () => {
  const rows = rowsFor([
    server('zeta on mac', 'http://10.0.0.2:5174/', { ...ok, name: 'zeta' }),
    server('alpha on mac', 'http://10.0.0.2:5173/', { ...ok, name: 'alpha' }),
    server('alpha on mac (2)', 'http://10.0.0.2:5173/', { ...ok, name: 'alpha' }),
  ])
  assert.deepEqual(rows.map((r) => r.key), ['alpha on mac (2)', 'zeta on mac'])
})

test('lobbies follow the compatible servers, and a push opens the lobby\'s own server', () => {
  const made = []
  class FakeEventSource {
    constructor(url) {
      this.url = url
      this.closed = false
      made.push(this)
    }
    close() {
      this.closed = true
    }
  }
  const opened = []
  const lobbies = createLobbies({
    device: { id: 'tv 1', name: 'Living Room', platform: 'android' },
    onOpen: (url) => opened.push(url),
    EventSourceImpl: FakeEventSource,
  })
  const a = server('a', 'http://10.0.0.2:5173/', ok)
  const old = server('b', 'http://10.0.0.3:5173/', { ...ok, proto: '0' })
  lobbies.sync(rowsFor([a, old]))
  assert.equal(made.length, 1)
  assert.equal(made[0].url, 'http://10.0.0.2:5173/@screenkit/lobby?device=tv%201&name=Living%20Room&platform=android')
  made[0].onmessage({ data: JSON.stringify({ type: 'open', url: 'http://localhost:5173/' }) })
  made[0].onmessage({ data: 'not json' })
  assert.deepEqual(opened, ['http://10.0.0.2:5173/'])
  lobbies.sync([])
  assert.equal(made[0].closed, true)
  assert.equal(lobbies.size, 0)
})

test('devApi is null outside a ScreenKit Go host', () => {
  assert.equal(devApi({}), null)
  const dev = { servers: () => [] }
  assert.equal(devApi({ __screenkit: { dev } }), dev)
})
