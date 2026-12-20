import assert from 'node:assert/strict'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'

import { appConfig } from '../src/config.js'
import { describeEngine, resolveEngine } from '../src/engines.js'

function app(t, pkg, files = []) {
  const dir = mkdtempSync(join(tmpdir(), 'sk-config-'))
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  writeFileSync(join(dir, 'package.json'), JSON.stringify(pkg))
  for (const file of files) {
    mkdirSync(join(dir, file, '..'), { recursive: true })
    writeFileSync(join(dir, file), '')
  }
  return dir
}

test('config: command line over platform block over shared block over package fields', (t) => {
  const dir = app(t, {
    name: 'sudoku', version: '1.4.2', productName: 'Sudoku!',
    screenkit: {
      appId: 'com.example.sudoku', icon: 'resources/icon.png', backgroundColor: '#112233',
      engine: { linux: 'spidermonkey', android: 'hermes' },
      macos: { name: 'Sudoku for Mac' },
    },
  }, ['resources/icon.png'])
  const linux = appConfig(dir, 'linux')
  assert.equal(linux.appId, 'com.example.sudoku')
  assert.equal(linux.name, 'Sudoku!')
  assert.equal(linux.versionName, '1.4.2')
  assert.equal(linux.versionCode, 10402)
  assert.equal(linux.icon, join(dir, 'resources/icon.png'))
  assert.equal(linux.splash, null)
  assert.equal(linux.engine, 'spidermonkey')
  assert.equal(appConfig(dir, 'android').engine, 'hermes')
  assert.equal(appConfig(dir, 'windows').engine, null)
  assert.equal(appConfig(dir, 'macos').name, 'Sudoku for Mac')
  assert.equal(appConfig(dir, 'macos', { name: 'X' }).name, 'X')
  assert.equal(appConfig(dir, 'linux', { engine: 'hermes' }).engine, 'hermes')
})

test('config: a single engine for every platform, derived ids, and refusals', (t) => {
  const dir = app(t, { name: '@acme/3d-demo', screenkit: { engine: 'hermes' } })
  const config = appConfig(dir, 'linux')
  assert.equal(config.engine, 'hermes')
  assert.match(config.appId, /^dev\.screenkit\.app\.[a-z]/)
  assert.equal(config.backgroundColor, '#0b1020')
  assert.throws(() => appConfig(dir, 'linux', { appId: 'nodots' }), /not an application id/)
  assert.throws(() => appConfig(dir, 'linux', { icon: 'missing.png' }), /no such file/)
  assert.throws(() => appConfig(dir, 'linux', { backgroundColor: 'blue' }), /backgroundColor/)
})

test('engines: Apple TV and iOS are Hermes only; elsewhere SpiderMonkey where it is built', () => {
  assert.deepEqual(resolveEngine('tvos', 'arm64'), { engine: 'hermes', jit: false, requested: null, note: null })
  assert.throws(() => resolveEngine('ios', 'arm64', 'spidermonkey'), /no JIT/)

  const linux = resolveEngine('linux', 'arm64')
  assert.equal(linux.engine, 'spidermonkey')
  assert.equal(linux.jit, true)
  assert.equal(resolveEngine('linux', 'arm64', 'hermes').engine, 'hermes')

  const android = resolveEngine('android', 'arm32')
  assert.equal(android.engine, 'hermes')
  assert.match(android.note, /not built for android \(arm32\) yet; using Hermes/)
  assert.throws(() => resolveEngine('android', 'arm32', 'spidermonkey'), /not built for android/)
  assert.throws(() => resolveEngine('linux', 'arm64', 'v8'), /one of hermes, spidermonkey/)

  assert.match(describeEngine(linux), /SpiderMonkey .*JIT/)
  assert.match(describeEngine(android), /Hermes .*no JIT/)
})
