// `screenkit build android`: the parts that decide what Gradle is asked for.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import {
  DEFAULT_ABIS, androidIdentity, gradleOutput, gradleProperties, gradleTask, parseAbis, versionCodeOf,
} from '../src/android.js'

function app(pkg) {
  const dir = mkdtempSync(join(tmpdir(), 'screenkit-android-'))
  writeFileSync(join(dir, 'package.json'), JSON.stringify(pkg))
  return dir
}

test('the default ABIs are arm64-v8a and x86_64', () => {
  assert.deepEqual(parseAbis(), ['arm64-v8a', 'armeabi-v7a', 'x86_64'])
  assert.deepEqual(DEFAULT_ABIS, ['arm64-v8a', 'armeabi-v7a', 'x86_64'])
})

test('--abi takes a list, drops duplicates, and refuses an ABI with no prebuilts', () => {
  assert.deepEqual(parseAbis('arm64-v8a, x86_64,arm64-v8a'), ['arm64-v8a', 'x86_64'])
  assert.deepEqual(parseAbis('armeabi-v7a'), ['armeabi-v7a'])
  assert.throws(() => parseAbis('x86'), /the host builds arm64-v8a, armeabi-v7a, x86_64/)
  assert.throws(() => parseAbis('mips'), /--abi mips/)
})

test('versionCode follows semver', () => {
  assert.equal(versionCodeOf('1.2.3'), 10203)
  assert.equal(versionCodeOf('0.0.0'), 1)
  assert.equal(versionCodeOf('2.10'), 21000)
  assert.equal(versionCodeOf(undefined), 1)
})

test('identity from package.json screenkit.android, then the package itself', () => {
  const full = app({ name: 'pixi-sudoku', version: '1.4.0',
                     screenkit: { android: { appId: 'com.example.sudoku', name: 'Sudoku' } } })
  assert.deepEqual(androidIdentity(full),
                   { appId: 'com.example.sudoku', name: 'Sudoku', versionName: '1.4.0', versionCode: 10400 })
  const bare = app({ name: '@acme/tv-game', version: '2.0.1' })
  assert.deepEqual(androidIdentity(bare),
                   { appId: 'dev.screenkit.app.acme_tv_game', name: '@acme/tv-game', versionName: '2.0.1', versionCode: 20001 })
})

test('command-line overrides win, and a bad id or versionCode is refused', () => {
  const dir = app({ name: 'x', version: '1.0.0', screenkit: { android: { appId: 'com.a.b' } } })
  assert.equal(androidIdentity(dir, { appId: 'com.c.d', versionCode: '7' }).appId, 'com.c.d')
  assert.equal(androidIdentity(dir, { versionCode: '7' }).versionCode, 7)
  assert.throws(() => androidIdentity(dir, { appId: 'sudoku' }), /not an Android application id/)
  assert.throws(() => androidIdentity(dir, { appId: 'com.1bad' }), /not an Android application id/)
  assert.throws(() => androidIdentity(dir, { versionCode: '0' }), /versionCode 0/)
})

test('task and output for each kind of build', () => {
  assert.equal(gradleTask({}), 'assembleDebug')
  assert.equal(gradleTask({ release: true }), 'assembleRelease')
  assert.equal(gradleTask({ release: true, aab: true }), 'bundleRelease')
  assert.match(gradleOutput('/p', { release: true, signed: false }), /apk\/release\/app-release-unsigned\.apk$/)
  assert.match(gradleOutput('/p', { release: true, signed: true }), /apk\/release\/app-release\.apk$/)
  assert.match(gradleOutput('/p', { release: true, aab: true }), /bundle\/release\/app-release\.aab$/)
})

test('the Gradle properties carry the app, the ABIs, the identity and the keystore -- never a password', () => {
  const props = gradleProperties({
    app: '/apps/sudoku', abis: ['arm64-v8a', 'x86_64'],
    identity: { appId: 'com.example.sudoku', name: 'Sudoku', versionName: '1.4.0', versionCode: 10400 },
    keystore: '/keys/release.jks', keyAlias: 'upload',
  })
  assert.deepEqual(props, [
    '-Pscreenkit.app=/apps/sudoku', '-Pscreenkit.skipAppBuild', '-Pscreenkit.abis=arm64-v8a,x86_64',
    '-Pscreenkit.applicationId=com.example.sudoku', '-Pscreenkit.appName=Sudoku', '-Pscreenkit.versionName=1.4.0',
    '-Pscreenkit.versionCode=10400', '-Pscreenkit.keystore=/keys/release.jks', '-Pscreenkit.keyAlias=upload',
  ])
  assert.ok(!props.join(' ').toLowerCase().includes('password'))
})

test('abisIn reads the lib/<abi>/ directories out of a real zip', async () => {
  const { abisIn } = await import('../src/android.js')
  const { spawnSync } = await import('node:child_process')
  const { mkdirSync } = await import('node:fs')
  const dir = mkdtempSync(join(tmpdir(), 'screenkit-apk-'))
  for (const abi of ['arm64-v8a', 'x86_64']) {
    mkdirSync(join(dir, 'lib', abi), { recursive: true })
    writeFileSync(join(dir, 'lib', abi, 'libscreenkit.so'), 'x')
  }
  writeFileSync(join(dir, 'lib', 'x86_64', 'libother.so'), 'x')
  spawnSync('zip', ['-qr', 'app.apk', 'lib'], { cwd: dir })
  assert.deepEqual(abisIn(join(dir, 'app.apk')), ['arm64-v8a', 'x86_64'])
})
