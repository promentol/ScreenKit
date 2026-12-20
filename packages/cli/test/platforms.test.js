import assert from 'node:assert/strict'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'

import { MACOS_ARCHES, macosCmakeArgs, parseArches, uikitCmakeArgs } from '../src/apple.js'
import { appleAssets } from '../src/assets/generate.js'
import { decodePng } from '../src/assets/png.js'
import { REPO_ROOT } from '../src/hermesc.js'
import { buildLinux, linuxLauncher } from '../src/linux.js'
import { buildWindows, windowsFileName } from '../src/windows.js'

const config = {
  appId: 'com.example.sudoku', name: 'Sudoku', versionName: '1.2.0', versionCode: 10200,
  backgroundColor: '#0f1420', icon: null, splash: null,
}

function tempDir(t, prefix) {
  const dir = mkdtempSync(join(tmpdir(), prefix))
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  return dir
}

function fakePackage(dir) {
  mkdirSync(join(dir, 'pkg'), { recursive: true })
  writeFileSync(join(dir, 'pkg/manifest.json'), '{}')
  writeFileSync(join(dir, 'pkg/app.hbc'), 'x')
  return join(dir, 'pkg')
}

test('arches: defaults to all, refuses unknown ones', () => {
  assert.deepEqual(parseArches(undefined, MACOS_ARCHES), ['arm64', 'x86_64'])
  assert.deepEqual(parseArches('x86_64', MACOS_ARCHES), ['x86_64'])
  assert.deepEqual(parseArches(['arm64', 'arm64'], MACOS_ARCHES), ['arm64'])
  assert.throws(() => parseArches('ppc', MACOS_ARCHES), /--arch ppc/)
})

test('apple: the CMake entries name the target, the identity and the signing', () => {
  const mac = macosCmakeArgs({ arch: 'x86_64', pkgDir: '/p', config, icns: '/i.icns', fullscreen: true })
  for (const arg of ['-DCMAKE_OSX_ARCHITECTURES=x86_64', '-DSCREENKIT_TARGET=apple-macos-x86_64', '-DSCREENKIT_MACOS_APP=ON',
                     '-DSCREENKIT_APP_ID=com.example.sudoku', '-DSCREENKIT_APP_BUILD=10200', '-DSCREENKIT_APP_FULLSCREEN=ON']) {
    assert.ok(mac.includes(arg), arg)
  }
  const sim = uikitCmakeArgs({ platform: 'tvos', device: false, pkgDir: '/p', config, assets: '/a' })
  assert.ok(sim.includes('-DCMAKE_OSX_SYSROOT=appletvsimulator'))
  assert.ok(sim.includes('-DSCREENKIT_TARGET=apple-tvos-simulator-arm64'))
  assert.ok(sim.includes('-DSCREENKIT_SIGN_IDENTITY=-'))
  const phone = uikitCmakeArgs({ platform: 'ios', device: true, pkgDir: '/p', config, identity: 'Apple Development: X',
                                 profile: '/x.mobileprovision' })
  assert.ok(phone.includes('-DCMAKE_SYSTEM_NAME=iOS'))
  assert.ok(phone.includes('-DCMAKE_OSX_SYSROOT=iphoneos'))
  assert.ok(phone.includes('-DSCREENKIT_SIGN_IDENTITY=Apple Development: X'))
  assert.ok(phone.includes('-DSCREENKIT_PROVISIONING_PROFILE=/x.mobileprovision'))
})

test('apple: the tvOS and iOS asset catalogs have the sets Info.plist and actool name', (t) => {
  const dir = tempDir(t, 'sk-xcassets-')
  appleAssets(config, 'ios', join(dir, 'ios.xcassets'))
  const icon = JSON.parse(readFileSync(join(dir, 'ios.xcassets/AppIcon.appiconset/Contents.json'), 'utf8'))
  assert.equal(icon.images[0].size, '1024x1024')
  const png = readFileSync(join(dir, 'ios.xcassets/AppIcon.appiconset/icon-1024.png'))
  assert.equal(png[25], 2, 'the iOS icon is opaque (RGB)')
  assert.ok(existsSync(join(dir, 'ios.xcassets/LaunchBackground.colorset/Contents.json')))
  assert.ok(existsSync(join(dir, 'ios.xcassets/LaunchImage.imageset/launch@2x.png')))

  appleAssets(config, 'tvos', join(dir, 'tv.xcassets'))
  const brand = join(dir, 'tv.xcassets/App Icon & Top Shelf Image.brandassets')
  const roles = JSON.parse(readFileSync(join(brand, 'Contents.json'), 'utf8')).assets.map((a) => `${a.role} ${a.size}`)
  assert.deepEqual(roles.sort(), ['primary-app-icon 1280x768', 'primary-app-icon 400x240',
                                  'top-shelf-image 1920x720', 'top-shelf-image-wide 2320x720'])
  const back = decodePng(readFileSync(join(brand, 'App Icon.imagestack/Back.imagestacklayer/Content.imageset/back@2x.png')))
  assert.deepEqual([back.width, back.height], [800, 480])
  const color = JSON.parse(readFileSync(join(dir, 'tv.xcassets/LaunchBackground.colorset/Contents.json'), 'utf8'))
  assert.equal(color.colors[0].color.components.red, (15 / 255).toFixed(3))
})

test('linux: the folder carries the host, SDL, the engine, the package and the launcher', (t) => {
  const dir = tempDir(t, 'sk-linux-')
  const pkgDir = fakePackage(dir)
  const build = join(dir, 'build')
  mkdirSync(join(build, 'sdl/lib'), { recursive: true })
  mkdirSync(join(build, 'vlc-plugins'), { recursive: true })
  for (const f of ['screenkit-host', 'dom-shim.hbc', 'sdl/lib/libSDL3.so.0', 'sdl/lib/libSDL3_ttf.so.0',
                   'sdl/lib/libSDL3_test.a', 'vlc-plugins/libscreenkit_plugin.so']) {
    writeFileSync(join(build, f), f)
  }
  const manifest = JSON.parse(readFileSync(join(REPO_ROOT, 'tools/prebuilts/manifest.json'), 'utf8'))
  const prebuilts = join(dir, 'prebuilts')
  const hermesLib = join(prebuilts, 'hermes', manifest.hermes.version, 'linux-arm64/lib')
  mkdirSync(hermesLib, { recursive: true })
  writeFileSync(join(hermesLib, 'libhermesvm.so'), 'h')
  writeFileSync(join(hermesLib, 'libicuuc.so.72'), 'i')
  const previous = process.env.SCREENKIT_PREBUILTS
  process.env.SCREENKIT_PREBUILTS = prebuilts
  t.after(() => { if (previous === undefined) delete process.env.SCREENKIT_PREBUILTS; else process.env.SCREENKIT_PREBUILTS = previous })

  const [result] = buildLinux({
    root: dir, pkgDir, arches: ['arm64'], engines: { arm64: { engine: 'hermes' } }, config,
    hostBuild: () => build, log: () => {},
  })
  const out = join(dir, 'dist-linux/com.example.sudoku-1.2.0-arm64')
  assert.equal(result.dir, out)
  for (const f of ['bin/screenkit-host', 'bin/dom-shim.hbc', 'bin/vlc-plugins/libscreenkit_plugin.so',
                   'lib/libSDL3.so.0', 'lib/libSDL3_ttf.so.0', 'lib/libhermesvm.so', 'lib/libicuuc.so.72',
                   'app.skpkg/manifest.json', 'share/applications/com.example.sudoku.desktop', 'com.example.sudoku']) {
    assert.ok(existsSync(join(out, f)), f)
  }
  assert.ok(!existsSync(join(out, 'lib/libSDL3_test.a')))
  assert.ok(statSync(join(out, 'com.example.sudoku')).mode & 0o100, 'the launcher is executable')
  assert.ok(existsSync(join(dir, 'dist-linux/com.example.sudoku-1.2.0-arm64.tar.gz')))
  assert.match(linuxLauncher(config), /exec "\$HERE\/bin\/screenkit-host" --fullscreen "\$@" "\$HERE\/app.skpkg"/)
  assert.match(linuxLauncher(config, { fullscreen: false }), / --window /)
})

test('windows: no host is a clear error; with one, the app is assembled and zipped', (t) => {
  assert.throws(() => buildWindows({ root: '/', pkgDir: '', config }), /no Windows host in the runtime yet/)
  assert.equal(windowsFileName('Sudoku: Deluxe?'), 'Sudoku Deluxe')
  const dir = tempDir(t, 'sk-win-')
  const pkgDir = fakePackage(dir)
  const host = join(dir, 'host')
  mkdirSync(host)
  for (const f of ['screenkit-host.exe', 'SDL3.dll', 'hermesvm.dll', 'dom-shim.hbc', 'screenkit-host.pdb']) {
    writeFileSync(join(host, f), f)
  }
  const { dir: out, zip } = buildWindows({ root: dir, pkgDir, config, engine: 'hermes', host, log: () => {} })
  for (const f of ['Sudoku.exe', 'SDL3.dll', 'hermesvm.dll', 'dom-shim.hbc', 'app.ico', 'app.skpkg/manifest.json']) {
    assert.ok(existsSync(join(out, f)), f)
  }
  assert.ok(!existsSync(join(out, 'screenkit-host.pdb')))
  assert.ok(existsSync(zip))
})
