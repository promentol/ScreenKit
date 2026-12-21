import assert from 'node:assert/strict'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'

import { MACOS_ARCHES, macosCmakeArgs, parseArches } from '../src/apple.js'
import {
  addToGitignore, exportOptions, listDestinations, pbxString, pbxproj, pickDestination, projectName, scheme, sdkCmakeArgs,
  xcconfig, xcodebuildArgs,
} from '../src/xcode.js'
import { appleAssets } from '../src/assets/generate.js'
import { decodePng } from '../src/assets/png.js'
import { REPO_ROOT } from '../src/hermesc.js'
import { spawnSync } from 'node:child_process'

import {
  buildLinux, linuxLauncher, parseFormats, portmasterJson, slugOf, scriptName, wantsVideo,
} from '../src/linux.js'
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
  const sim = sdkCmakeArgs({ platform: 'tvos', device: false })
  assert.ok(sim.includes('-DCMAKE_OSX_SYSROOT=appletvsimulator'))
  assert.ok(sim.includes('-DSCREENKIT_TARGET=apple-tvos-simulator-arm64'))
  const phone = sdkCmakeArgs({ platform: 'ios', device: true })
  assert.ok(phone.includes('-DCMAKE_SYSTEM_NAME=iOS'))
  assert.ok(phone.includes('-DCMAKE_OSX_SYSROOT=iphoneos'))
  assert.ok(phone.includes('-G') && phone.includes('Ninja'), 'the runtime is never built by the Xcode generator')
})

test('xcode: the project is named for the app, and its ids are stable', () => {
  assert.equal(projectName({ name: 'Sudoku' }), 'Sudoku')
  assert.equal(projectName({ name: 'Café & Co' }), 'CafeCo')
  assert.equal(projectName({ name: '2048' }), 'App2048')
  const a = pbxproj({ platform: 'tvos', name: 'Sudoku' })
  const b = pbxproj({ platform: 'tvos', name: 'Sudoku' })
  assert.equal(a.text, b.text)
  assert.match(a.text, /^\/\/ !\$\*UTF8\*\$!/)
  for (const needle of ['SDKROOT = appletvos;', 'TARGETED_DEVICE_FAMILY = 3;', 'TVOS_DEPLOYMENT_TARGET = 17.0;',
                        'ASSETCATALOG_COMPILER_APPICON_NAME = "App Icon & Top Shelf Image";', 'ARCHS = arm64;',
                        'path = Frameworks/ScreenKit.xcframework;', 'path = Frameworks/hermesvm.xcframework;',
                        'dstSubfolderSpec = 10;', 'CodeSignOnCopy', 'name = "Bundle ScreenKit app";']) {
    assert.ok(a.text.includes(needle), needle)
  }
  assert.ok(!a.text.includes('PRODUCT_BUNDLE_IDENTIFIER'), 'the identity is the xcconfig\'s, not the project\'s')
  const phone = pbxproj({ platform: 'ios', name: 'Sudoku' }).text
  assert.ok(phone.includes('TARGETED_DEVICE_FAMILY = "1,2";') && phone.includes('ASSETCATALOG_COMPILER_APPICON_NAME = AppIcon;'))
  assert.match(scheme({ name: 'Sudoku', targetId: a.targetId }), new RegExp(`BlueprintIdentifier = "${a.targetId}"`))
  assert.equal(pbxString('a b'), '"a b"')
  assert.equal(pbxString('say "hi"'), '"say \\"hi\\""')
  assert.equal(pbxString('a//b'), '"a//b"')
})

test('xcode: the xcconfig carries the identity, the team when there is one', () => {
  const text = xcconfig(config, { team: 'ABCDE12345' })
  assert.match(text, /^PRODUCT_BUNDLE_IDENTIFIER = com\.example\.sudoku$/m)
  assert.match(text, /^MARKETING_VERSION = 1\.2\.0$/m)
  assert.match(text, /^CURRENT_PROJECT_VERSION = 10200$/m)
  assert.match(text, /^DEVELOPMENT_TEAM = ABCDE12345$/m)
  assert.doesNotMatch(xcconfig(config), /DEVELOPMENT_TEAM/)
  assert.match(xcconfig({ ...config, name: 'A // B' }), /^SCREENKIT_DISPLAY_NAME = A \/ \/ B$/m)
})

test('xcode: signing and export options', () => {
  const paths = { project: '/p/S.xcodeproj', name: 'S', derivedData: '/p/build' }
  const auto = xcodebuildArgs({ paths, configuration: 'Release', destination: 'generic/platform=tvOS', team: 'T1', provisioning: true })
  assert.ok(auto.includes('DEVELOPMENT_TEAM=T1') && auto.includes('-allowProvisioningUpdates') && auto.includes('SKIP_BUNDLING=1'))
  const sim = xcodebuildArgs({ paths, configuration: 'Debug', destination: 'id=X' })
  assert.ok(!sim.includes('-allowProvisioningUpdates'))
  const manual = xcodebuildArgs({ paths, configuration: 'Release', destination: 'generic/platform=iOS', provisioning: true,
                                  signing: { identity: 'Apple Distribution: X', profileName: 'Sudoku AppStore' } })
  assert.ok(manual.includes('CODE_SIGN_STYLE=Manual') && manual.includes('PROVISIONING_PROFILE_SPECIFIER=Sudoku AppStore'))
  assert.ok(!manual.includes('-allowProvisioningUpdates'))

  const plist = exportOptions({ method: 'app-store-connect', team: 'T1', appId: 'com.example.sudoku' })
  assert.match(plist, /<key>method<\/key>\s*<string>app-store-connect<\/string>/)
  assert.match(plist, /<key>signingStyle<\/key>\s*<string>automatic<\/string>/)
  const manualPlist = exportOptions({ method: 'release-testing', appId: 'com.example.sudoku',
                                      signing: { identity: 'Apple Distribution: X & Y', profileName: 'P' } })
  assert.match(manualPlist, /<string>Apple Distribution: X &amp; Y<\/string>/)
  assert.match(manualPlist, /<key>com\.example\.sudoku<\/key>\s*<string>P<\/string>/)
})

test('xcode: simulators and devices of the platform, and which one run picks', () => {
  const simulators = {
    'com.apple.CoreSimulator.SimRuntime.tvOS-18-0': [{ udid: 'OLD', name: 'Apple TV', state: 'Shutdown', isAvailable: true }],
    'com.apple.CoreSimulator.SimRuntime.tvOS-26-5': [
      { udid: 'NEW', name: 'Apple TV 4K (3rd generation)', state: 'Shutdown', isAvailable: true },
      { udid: 'GONE', name: 'Apple TV 4K', state: 'Shutdown', isAvailable: false }],
    'com.apple.CoreSimulator.SimRuntime.iOS-26-5': [{ udid: 'PHONE', name: 'iPhone 17', state: 'Booted', isAvailable: true }],
  }
  const devices = [
    { identifier: 'CORE1', deviceProperties: { name: 'Living Room', osVersionNumber: '26.1' },
      hardwareProperties: { platform: 'tvOS', udid: 'HW1' }, connectionProperties: { tunnelState: 'connected' } },
    { identifier: 'CORE2', deviceProperties: { name: 'My iPhone' }, hardwareProperties: { platform: 'iOS', udid: 'HW2' } },
  ]
  const tv = listDestinations('tvos', { simulators, devices })
  assert.deepEqual(tv.map((d) => d.id), ['HW1', 'NEW', 'OLD'])
  assert.equal(pickDestination(tv).id, 'NEW', 'no booted simulator: the newest')
  assert.equal(pickDestination(tv, 'living').id, 'HW1')
  assert.equal(pickDestination(tv, 'CORE1').id, 'HW1')
  assert.equal(pickDestination(tv, 'Apple TV').id, 'OLD', 'an exact name before a prefix')
  assert.equal(pickDestination(tv, 'nope'), undefined)
  assert.equal(pickDestination(listDestinations('ios', { simulators, devices })).id, 'PHONE', 'a booted simulator first')
})

test('xcode: prebuild names the folder in the app\'s .gitignore, once', (t) => {
  const dir = tempDir(t, 'sk-gitignore-')
  writeFileSync(join(dir, '.gitignore'), 'node_modules')
  addToGitignore(dir, 'tvos')
  addToGitignore(dir, 'tvos')
  const text = readFileSync(join(dir, '.gitignore'), 'utf8')
  assert.equal(text.match(/^\/tvos$/gm).length, 1)
  assert.ok(text.startsWith('node_modules\n'))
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

  const written = buildLinux({
    root: dir, pkgDir, arches: ['arm64'], engines: { arm64: { engine: 'hermes' } }, config,
    hostBuild: () => build, log: () => {},
  })
  const out = join(dir, 'dist-linux/com.example.sudoku-1.2.0-arm64')
  assert.deepEqual(written, [out, `${out}.tar.gz`])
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

// A host build as tools/linux/build.sh leaves one, and a Hermes prebuilt beside it.
function fakeLinuxBuild(t, dir) {
  const build = join(dir, 'build')
  mkdirSync(join(build, 'sdl/lib'), { recursive: true })
  mkdirSync(join(build, 'deps'), { recursive: true })
  for (const f of ['screenkit-host', 'dom-shim.hbc', 'sdl/lib/libSDL3.so.0', 'sdl/lib/libSDL3_ttf.so.0',
                   'deps/libssl.so.3', 'deps/libfreetype.so.6']) {
    writeFileSync(join(build, f), f)
  }
  const manifest = JSON.parse(readFileSync(join(REPO_ROOT, 'tools/prebuilts/manifest.json'), 'utf8'))
  const prebuilts = join(dir, 'prebuilts')
  for (const arch of ['arm64', 'x86_64']) {
    const lib = join(prebuilts, 'hermes', manifest.hermes.version, `linux-${arch}/lib`)
    mkdirSync(lib, { recursive: true })
    writeFileSync(join(lib, 'libhermesvm.so'), 'h')
  }
  const previous = process.env.SCREENKIT_PREBUILTS
  process.env.SCREENKIT_PREBUILTS = prebuilts
  t.after(() => { if (previous === undefined) delete process.env.SCREENKIT_PREBUILTS; else process.env.SCREENKIT_PREBUILTS = previous })
  return build
}
const zipList = (file) => spawnSync('unzip', ['-Z1', file], { encoding: 'utf8' }).stdout.trim().split('\n').sort()

test('linux formats: names, video per format, and refusals', () => {
  assert.deepEqual(parseFormats(), ['desktop'])
  assert.deepEqual(parseFormats('portmaster,batocera,portmaster'), ['portmaster', 'batocera'])
  assert.throws(() => parseFormats('snap'), /--format snap/)
  assert.equal(slugOf('Sudoku: Deluxe!'), 'sudoku-deluxe')
  assert.equal(scriptName('Pixi3D "Demo"'), 'Pixi3D Demo')
  const plain = { platformConfig: {} }, withVideo = { platformConfig: { video: true } }
  assert.deepEqual(['desktop', 'batocera', 'portmaster', 'flatpak'].map((f) => wantsVideo(f, plain)), [false, false, false, false])
  assert.deepEqual(['desktop', 'batocera', 'portmaster', 'flatpak'].map((f) => wantsVideo(f, withVideo)), [true, true, false, false])
  const json = JSON.parse(portmasterJson({ name: 'Sudoku' }, 'sudoku', { arches: ['arm64', 'armhf'], description: 'd' }))
  assert.equal(json.name, 'sudoku.zip')
  assert.deepEqual(json.items, ['Sudoku.sh', 'sudoku'])
  assert.deepEqual(json.attr.arch, ['aarch64', 'armhf'])
  assert.equal(json.attr.rtr, true)
})

test('linux formats: desktop, Batocera, PortMaster and Flatpak from one host build per video setting', (t) => {
  const dir = tempDir(t, 'sk-formats-')
  const pkgDir = fakePackage(dir)
  const build = fakeLinuxBuild(t, dir)
  const hosts = []
  const files = buildLinux({
    root: dir, pkgDir, arches: ['arm64', 'x86_64'],
    engines: { arm64: { engine: 'hermes' }, x86_64: { engine: 'hermes' } },
    config: { ...config, platformConfig: {} }, formats: ['desktop', 'batocera', 'portmaster', 'flatpak'],
    hostBuild: (arch, engine, video) => { hosts.push(`${arch} ${video ? 'video' : 'novideo'}`); return build },
    log: () => {},
  })
  // No video by default: one host per CPU, shared by every format.
  assert.deepEqual(hosts.sort(), ['arm64 novideo', 'x86_64 novideo'])
  const out = join(dir, 'dist-linux')
  assert.ok(!existsSync(join(out, '.staging')))

  // desktop: the folder, its tarball, the installer and the bundled libraries.
  const desk = join(out, 'com.example.sudoku-1.2.0-arm64')
  for (const f of ['install.sh', 'com.example.sudoku', 'lib/libssl.so.3', 'lib/libhermesvm.so', 'lib/libSDL3.so.0',
                   'share/applications/com.example.sudoku.desktop']) {
    assert.ok(existsSync(join(desk, f)), f)
  }
  assert.match(readFileSync(join(desk, 'install.sh'), 'utf8'), /ln -sf "\$DEST\/com.example.sudoku"/)
  assert.ok(files.includes(join(out, 'com.example.sudoku-1.2.0-x86_64.tar.gz')))

  // Batocera: ports/ with the script, its keys, the app folder and an image.
  const bato = zipList(join(out, 'com.example.sudoku-1.2.0-batocera-arm64.zip'))
  for (const f of ['ports/Sudoku.sh', 'ports/Sudoku.sh.keys', 'ports/images/sudoku.png', 'ports/sudoku/bin/screenkit-host',
                   'ports/sudoku/app.skpkg/manifest.json', 'ports/sudoku/gamelist-entry.xml']) {
    assert.ok(bato.includes(f), f)
  }

  // PortMaster: one zip, a folder per CPU, the metadata PortMaster reads.
  const pm = zipList(join(out, 'sudoku.zip'))
  for (const f of ['Sudoku.sh', 'sudoku/port.json', 'sudoku/gameinfo.xml', 'sudoku/screenshot.png', 'sudoku/cover.png',
                   'sudoku/aarch64/bin/screenkit-host', 'sudoku/x86_64/lib/libhermesvm.so', 'sudoku/app.skpkg/manifest.json']) {
    assert.ok(pm.includes(f), f)
  }
  assert.ok(!pm.some((f) => f.startsWith('sudoku/armhf/')))

  // Flatpak: a manifest per CPU over the files, the metainfo with them.
  const flat = join(out, 'flatpak-arm64')
  const manifest = readFileSync(join(flat, 'com.example.sudoku.yml'), 'utf8')
  assert.match(manifest, /^app-id: com\.example\.sudoku$/m)
  assert.match(manifest, /runtime: org\.freedesktop\.Platform/)
  assert.match(manifest, /--device=all/)
  assert.ok(existsSync(join(flat, 'files/share/metainfo/com.example.sudoku.metainfo.xml')))
  assert.ok(existsSync(join(flat, 'files/bin/screenkit-host')))
})

test('linux scripts: the launchers are valid shell', (t) => {
  const dir = tempDir(t, 'sk-scripts-')
  const pkgDir = fakePackage(dir)
  const build = fakeLinuxBuild(t, dir)
  buildLinux({ root: dir, pkgDir, arches: ['arm64'], engines: { arm64: { engine: 'hermes' } },
               config: { ...config, platformConfig: {} }, formats: ['desktop', 'portmaster', 'batocera'],
               hostBuild: () => build, log: () => {} })
  const unpacked = join(dir, 'unpacked')
  mkdirSync(unpacked)
  spawnSync('unzip', ['-q', join(dir, 'dist-linux/sudoku.zip'), '-d', join(unpacked, 'pm')])
  spawnSync('unzip', ['-q', join(dir, 'dist-linux/com.example.sudoku-1.2.0-batocera-arm64.zip'), '-d', join(unpacked, 'bato')])
  for (const script of [join(dir, 'dist-linux/com.example.sudoku-1.2.0-arm64/install.sh'),
                        join(dir, 'dist-linux/com.example.sudoku-1.2.0-arm64/com.example.sudoku'),
                        join(unpacked, 'pm/Sudoku.sh'), join(unpacked, 'bato/ports/Sudoku.sh')]) {
    const shell = script.endsWith('Sudoku.sh') ? 'bash' : 'sh'
    const r = spawnSync(shell, ['-n', script], { encoding: 'utf8' })
    assert.equal(r.status, 0, `${script}: ${r.stderr}`)
  }
  JSON.parse(readFileSync(join(unpacked, 'bato/ports/Sudoku.sh.keys'), 'utf8'))
})
