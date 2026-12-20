// screenkit doctor: each check reports what is wrong and how to fix it.
//
// Fixtures that need the real Vite sit inside the repo, so the app resolves the
// workspace's hoisted vite, plugin-legacy and @screenkit/vite-plugin.

import assert from 'node:assert/strict'
import { chmodSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { after, describe, test } from 'node:test'
import { fileURLToPath } from 'node:url'

import { doctor } from '../src/commands/doctor.js'
import { installedVersion } from '../src/bundlers/vite.js'
import { hermescBytecodeVersion, pinnedHermesc } from '../src/hermesc.js'

const IN_REPO = fileURLToPath(new URL('./', import.meta.url))
const made = []
after(() => made.forEach((dir) => rmSync(dir, { recursive: true, force: true })))

function fixture(files, base = tmpdir()) {
  const dir = mkdtempSync(join(base, base === tmpdir() ? 'screenkit-doctor-' : '.doctor-'))
  made.push(dir)
  for (const [name, contents] of Object.entries(files)) {
    mkdirSync(join(dir, name, '..'), { recursive: true })
    writeFileSync(join(dir, name), typeof contents === 'string' ? contents : JSON.stringify(contents))
  }
  return dir
}

function fakeHost(version) {
  const dir = fixture({})
  const path = join(dir, 'screenkit-host')
  writeFileSync(path, `#!/bin/sh\n[ "$1" = --bytecode-version ] && echo ${version}\n`)
  chmodSync(path, 0o755)
  return path
}

const byName = (results) => Object.fromEntries(results.map((r) => [r.name, r]))

describe('screenkit doctor', () => {
  const bytecode = hermescBytecodeVersion(pinnedHermesc())

  test('a healthy Vite app passes every check', async () => {
    const root = fixture(
      {
        'package.json': { type: 'module', devDependencies: { vite: '*' } },
        'vite.config.js': 'export default {}\n',
        'vite.screenkit.config.js':
          "import { defineConfig } from 'vite'\nimport screenkit from '@screenkit/vite-plugin'\nexport default defineConfig({ plugins: [screenkit()] })\n",
      },
      IN_REPO,
    )
    const results = await doctor({ root, host: fakeHost(bytecode) })
    assert.deepEqual(results.filter((r) => !r.ok), [])
    assert.match(byName(results)['ScreenKit config'].detail, /vite\.screenkit\.config\.js loads/)
  })

  test('a config that does not load fails, naming the file and pointing at init --force', async () => {
    const root = fixture(
      { 'package.json': { type: 'module', devDependencies: { vite: '*' } }, 'vite.screenkit.config.js': 'export default {\n' },
      IN_REPO,
    )
    const check = byName(await doctor({ root, host: fakeHost(bytecode) }))['ScreenKit config']
    assert.equal(check.ok, false)
    assert.match(check.detail, /vite\.screenkit\.config\.js does not load/)
    assert.match(check.fix, /init --force/)
  })

  test('plugin-legacy must match the Vite major; a missing config says run init', async () => {
    const root = fixture({
      'package.json': { devDependencies: { vite: '^8' } },
      'node_modules/vite/package.json': { version: '8.1.0' },
      'node_modules/@vitejs/plugin-legacy/package.json': { version: '7.2.0' },
    })
    assert.equal(installedVersion(root, '@vitejs/plugin-legacy'), '7.2.0')
    const checks = byName(await doctor({ root, host: fakeHost(bytecode) }))
    assert.equal(checks['@vitejs/plugin-legacy'].ok, false)
    assert.equal(checks['@vitejs/plugin-legacy'].fix, 'npm install -D @vitejs/plugin-legacy@8')
    assert.equal(checks['ScreenKit config'].fix, 'npx screenkit init')
  })

  test('a host built for another bytecode version fails, naming both', async () => {
    const root = fixture({ 'package.json': { devDependencies: { vite: '^8' } } })
    const host = byName(await doctor({ root, host: fakeHost(bytecode + 1) }))['screenkit-host (macos)']
    assert.equal(host.ok, false)
    assert.match(host.detail, new RegExp(`runs bytecode version ${bytecode + 1}; the pinned hermesc emits ${bytecode}`))
  })

  test('no bundler: that check fails and the adapter checks are skipped, the rest still run', async () => {
    const root = fixture({ 'package.json': {} })
    const results = byName(await doctor({ root, host: fakeHost(bytecode) }))
    assert.equal(results.bundler.ok, false)
    assert.match(results.bundler.detail, /no bundler found/)
    assert.equal(results.Vite, undefined)
    assert.equal(results.hermesc.ok, true)
  })
})
