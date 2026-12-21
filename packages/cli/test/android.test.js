// `screenkit build android`: the parts that decide what Gradle is asked for.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import {
  APP_BUILD_GRADLE, MANIFEST, appOutput, appTask, gradleArgs, listAndroidDestinations, parseAdbDevices,
  pickAndroidDestination, screenkitProperties, settingsGradle,
} from '../src/gradle.js'

import {
  DEFAULT_ABIS, androidIdentity, parseAbis, versionCodeOf,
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

test('task and output for each kind of build, through the app\'s project', () => {
  const paths = { dir: '/a/android', app: '/a/android/app' }
  assert.equal(appTask({}), ':app:assembleDebug')
  assert.equal(appTask({ release: true }), ':app:assembleRelease')
  assert.equal(appTask({ release: true, aab: true }), ':app:bundleRelease')
  assert.match(appOutput(paths, { release: true, signed: false }), /app\/build\/outputs\/apk\/release\/app-release-unsigned\.apk$/)
  assert.match(appOutput(paths, { release: true, signed: true }), /apk\/release\/app-release\.apk$/)
  assert.match(appOutput(paths, { release: true, aab: true }), /bundle\/release\/app-release\.aab$/)
})

test('the Gradle arguments skip the bundling the CLI did, and carry the keystore -- never a password', () => {
  const args = gradleArgs({ release: true, keystore: '/keys/release.jks', keyAlias: 'upload' })
  assert.deepEqual(args, ['--quiet', ':app:assembleRelease', '-Pscreenkit.skipBundling',
                          '-Pscreenkit.keystore=/keys/release.jks', '-Pscreenkit.keyAlias=upload'])
  assert.ok(!args.join(' ').toLowerCase().includes('password'))
})

test('screenkit.properties carries the identity, escaped', () => {
  const text = screenkitProperties({ appId: 'com.example.sudoku', name: 'Sudoku: TV = fun', versionName: '1.4.0',
                                     versionCode: 10400 }, { appRoot: '..', pkg: 'app.skpkg' })
  assert.match(text, /^applicationId=com\.example\.sudoku$/m)
  assert.match(text, /^appName=Sudoku\\: TV \\= fun$/m)
  assert.match(text, /^versionCode=10400$/m)
  assert.match(text, /^package=app\.skpkg$/m)
})

test('the generated project: the activity is the runtime\'s, the bundle runs before the build', () => {
  assert.match(MANIFEST, /android:name="dev\.screenkit\.host\.ScreenKitActivity"/)
  assert.match(MANIFEST, /LEANBACK_LAUNCHER/)
  assert.match(MANIFEST, /android:label="\$\{appLabel\}"/)
  assert.match(APP_BUILD_GRADLE, /fileTree\(dir: 'libs', include: \['\*\.aar'\]\)/)
  assert.match(APP_BUILD_GRADLE, /screenkit\.skipBundling/)
  assert.match(APP_BUILD_GRADLE, /no package at \$\{pkg\}/, 'Groovy interpolation survives the template')
  assert.match(settingsGradle('Sudoku'), /rootProject\.name = 'Sudoku'/)
})

test('adb devices and emulators, and which one run picks', () => {
  const adb = `List of devices attached
192.168.1.20:5555      device product:sabrina model:Chromecast transport_id:3
emulator-5554          device product:sdk_google_atv model:sdk_google_atv64_arm64 transport_id:1
R58M                   unauthorized usb:1-1 transport_id:4
`
  const parsed = parseAdbDevices(adb)
  assert.deepEqual(parsed.map((d) => [d.id, d.kind, d.state]),
                   [['192.168.1.20:5555', 'device', 'device'], ['emulator-5554', 'emulator', 'device'], ['R58M', 'device', 'unauthorized']])
  assert.equal(parsed[0].name, 'Chromecast')
  const all = listAndroidDestinations({ sdk: '/sdk', adb, avds: ['screenkit-tv', 'pixel'],
                                        runningAvd: (id) => (id === 'emulator-5554' ? 'screenkit-tv' : undefined) })
  assert.deepEqual(all.map((d) => d.name), ['Chromecast', 'screenkit-tv', 'R58M', 'pixel'])
  assert.equal(pickAndroidDestination(all).id, '192.168.1.20:5555', 'the first one ready')
  assert.equal(pickAndroidDestination(all, 'screenkit').id, 'emulator-5554', 'a running AVD by its name')
  assert.equal(pickAndroidDestination(all, 'pixel').state, 'off')
  assert.equal(pickAndroidDestination(all.filter((d) => d.state === 'off')).id, 'pixel', 'else an AVD to start')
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
