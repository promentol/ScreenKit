// loadAppConfig: the app's own config, resolved and without a browser legacy().

import assert from 'node:assert/strict'
import { test } from 'node:test'

import { loadAppConfig } from '../src/config.js'

const legacy = () => [{ name: 'vite:legacy-config' }, { name: 'vite:legacy-generate-polyfill-chunk' }, { name: 'vite:legacy-post-process' }]
const env = { command: 'build', mode: 'production' }

test('a config function is called with the env; an async one is awaited', async () => {
  let seen
  const got = await loadAppConfig(async (e) => ((seen = e), { base: '/x/' }), env)
  assert.equal(seen, env)
  assert.deepEqual(got, { base: '/x/' })
  assert.deepEqual(await loadAppConfig(Promise.resolve({ base: '/y/' }), env), { base: '/y/' })
  assert.deepEqual(await loadAppConfig(undefined, env), {})
})

test('legacy() is left out wherever it sits -- nested arrays and promises -- and the rest is kept in order', async () => {
  const warnings = []
  const app = { plugins: [{ name: 'blits' }, [Promise.resolve(legacy()), { name: 'msdf' }], Promise.resolve({ name: 'last' })] }
  const got = await loadAppConfig(app, env, { warn: (m) => warnings.push(m) })
  assert.deepEqual(got.plugins, [{ name: 'blits' }, [[], { name: 'msdf' }], { name: 'last' }])
  assert.equal(warnings.length, 1)
  assert.match(warnings[0], /left out the app config's own @vitejs\/plugin-legacy \(3 plugin\(s\)\)/)
})

test('no legacy, no warning; falsy plugins pass through as Vite allows', async () => {
  const warnings = []
  const got = await loadAppConfig({ plugins: [false, null, { name: 'a' }] }, env, { warn: (m) => warnings.push(m) })
  assert.deepEqual(got.plugins, [false, null, { name: 'a' }])
  assert.deepEqual(warnings, [])
})
