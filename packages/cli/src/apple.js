// `screenkit build macos|tvos|ios`: the app's package inside the Apple host.
//
// tvOS and iOS: an .app for the simulator, or -- with a signing identity and a
// provisioning profile -- for a device, plus an .ipa of it. The app's icons,
// top shelf and launch screen are an asset catalog generated from its images
// (assets/generate.js appleAssets) and compiled by actool. Hermes only: Apple
// allows no JIT.
//
// macOS: the app's package inside the Apple host as a Mac app,
// universal (arm64 and x86_64), with the app's identity and icon -- what
// `npx cap build` gives Capacitor, for a desktop. The host is the runtime's own
// CMake project (runtime/apple); the app rides along in
// Contents/Resources/app.skpkg.
//
// One build tree per architecture under runtime/build/app-macos-<arch>, shared
// by every app (the runtime compiles once; only the embedding changes), because
// ANGLE is a static library per architecture. lipo then joins the two
// executables into one .app. Hermes' and SDL's macOS frameworks are fat already.

import { spawnSync } from 'node:child_process'
import { existsSync, mkdirSync, rmSync } from 'node:fs'
import { join, resolve } from 'node:path'

import { appleAssets, macosIcon } from './assets/generate.js'
import { CliError, UsageError } from './errors.js'
import { REPO_ROOT } from './hermesc.js'

export const MACOS_ARCHES = ['arm64', 'x86_64']

export function parseArches(value, all, flag = '--arch') {
  if (!value || (Array.isArray(value) && !value.length)) return all.slice()
  const list = Array.isArray(value) ? value : String(value).split(',')
  const arches = [...new Set(list.map((a) => String(a).trim()).filter(Boolean))]
  for (const arch of arches) {
    if (!all.includes(arch)) throw new UsageError(`${flag} ${arch}: one of ${all.join(', ')}`)
  }
  if (!arches.length) throw new UsageError(`${flag} needs at least one architecture`)
  return arches
}

/** The CMake cache entries for one macOS app tree. */
export function macosCmakeArgs({ arch, pkgDir, config, icns, fullscreen = false, buildType = 'Release' }) {
  return [
    '-G', 'Ninja',
    `-DCMAKE_BUILD_TYPE=${buildType}`,
    `-DCMAKE_OSX_ARCHITECTURES=${arch}`,
    '-DCMAKE_OSX_DEPLOYMENT_TARGET=12.0',
    `-DSCREENKIT_TARGET=apple-macos-${arch}`,
    '-DSCREENKIT_BUILD_TESTS=OFF',
    '-DSCREENKIT_MACOS_APP=ON',
    `-DSCREENKIT_APP_PKG=${pkgDir}`,
    `-DSCREENKIT_APP_ID=${config.appId}`,
    `-DSCREENKIT_APP_NAME=${config.name}`,
    `-DSCREENKIT_APP_VERSION=${config.versionName}`,
    `-DSCREENKIT_APP_BUILD=${config.versionCode}`,
    `-DSCREENKIT_APP_ICNS=${icns || ''}`,
    `-DSCREENKIT_APP_FULLSCREEN=${fullscreen ? 'ON' : 'OFF'}`,
  ]
}

function run(command, args, what, options = {}) {
  const r = spawnSync(command, args, { stdio: options.quiet ? 'pipe' : 'inherit', encoding: 'utf8', ...options })
  if (r.error) throw new CliError(`${what}: ${r.error.message}`)
  if (r.status !== 0) {
    throw new CliError(`${what} failed (status ${r.status})${options.quiet ? `:\n${(r.stderr || r.stdout || '').slice(-4000)}` : ''}`)
  }
  return r.stdout || ''
}

/** The architectures inside a Mach-O file, per lipo. */
export function archesIn(file) {
  const out = run('lipo', ['-archs', file], `lipo -archs ${file}`, { quiet: true })
  return out.trim().split(/\s+/).filter(Boolean).sort()
}

export function buildMacos({ root, pkgDir, arches, config, out = 'dist-macos', fullscreen, log = console.log }) {
  if (process.platform !== 'darwin') throw new CliError('screenkit build macos runs on a Mac (it needs Xcode\'s tools)')
  const runtime = join(REPO_ROOT, 'runtime')
  if (!existsSync(join(runtime, 'apple/CMakeLists.txt'))) {
    throw new CliError(`no Apple host project at ${runtime}/apple: this installation does not include the runtime`)
  }
  if (!existsSync(join(pkgDir, 'manifest.json'))) throw new CliError(`no package at ${pkgDir}`)

  const icns = join(root, 'node_modules/.cache/screenkit/macos/AppIcon.icns')
  macosIcon(config, icns)
  log(`[screenkit] macos: icon ${config.icon ? 'from ' + config.icon : 'generated'}`)

  const apps = []
  for (const arch of arches) {
    const tree = join(runtime, 'build', `app-macos-${arch}`)
    log(`[screenkit] macos: building the host for ${arch} (${tree})`)
    run('cmake', ['-S', runtime, '-B', tree, ...macosCmakeArgs({ arch, pkgDir, config, icns, fullscreen })],
        `configuring the ${arch} host`, { quiet: true })
    run('cmake', ['--build', tree, '--target', 'screenkit-host'], `building the ${arch} host`)
    const app = join(tree, 'screenkit-host.app')
    if (!existsSync(app)) throw new CliError(`the build finished but ${app} is not there`)
    apps.push({ arch, app })
  }

  const outDir = resolve(root, out)
  mkdirSync(outDir, { recursive: true })
  const target = join(outDir, `${config.name}.app`)
  rmSync(target, { recursive: true, force: true })
  run('ditto', [apps[0].app, target], 'copying the app')
  const executable = join(target, 'Contents/MacOS/screenkit-host')
  if (apps.length > 1) {
    run('lipo', ['-create', ...apps.map(({ app }) => join(app, 'Contents/MacOS/screenkit-host')), '-output', executable],
        'joining the architectures with lipo', { quiet: true })
  }
  run('codesign', ['--force', '--sign', '-', '--timestamp=none', target], 'signing the app', { quiet: true })
  const inside = archesIn(executable)
  const missing = arches.filter((arch) => !inside.includes(arch))
  if (missing.length) throw new CliError(`${target} is missing ${missing.join(', ')} (it has ${inside.join(', ')})`)
  log(`[screenkit] app: ${target}`)
  log(`[screenkit] architectures: ${inside.join(', ')}${inside.length > 1 ? ' (universal)' : ''}`)
  log('[screenkit] ad-hoc signed: it runs on this Mac; to give it to others, sign it with a Developer ID and notarize it')
  return { app: target, arches: inside }
}

// ---- tvOS and iOS ----------------------------------------------------------------

/** The CMake cache entries for one tvOS or iOS app tree. */
export function uikitCmakeArgs({ platform, device, pkgDir, config, assets, identity, profile,
                                 buildType = 'Release' }) {
  const system = platform === 'tvos' ? 'tvOS' : 'iOS'
  const sysroot = { tvos: ['appletvsimulator', 'appletvos'], ios: ['iphonesimulator', 'iphoneos'] }[platform][device ? 1 : 0]
  return [
    '-G', 'Ninja',
    `-DCMAKE_BUILD_TYPE=${buildType}`,
    `-DCMAKE_SYSTEM_NAME=${system}`,
    `-DCMAKE_OSX_SYSROOT=${sysroot}`,
    '-DCMAKE_OSX_ARCHITECTURES=arm64',
    '-DCMAKE_OSX_DEPLOYMENT_TARGET=17.0',
    `-DSCREENKIT_TARGET=apple-${platform}-${device ? 'device' : 'simulator'}-arm64`,
    '-DSCREENKIT_BUILD_TESTS=OFF',
    `-DSCREENKIT_APP_PKG=${pkgDir}`,
    `-DSCREENKIT_APP_ID=${config.appId}`,
    `-DSCREENKIT_APP_NAME=${config.name}`,
    `-DSCREENKIT_APP_VERSION=${config.versionName}`,
    `-DSCREENKIT_APP_BUILD=${config.versionCode}`,
    `-DSCREENKIT_APP_ASSETS=${assets || ''}`,
    `-DSCREENKIT_SIGN_IDENTITY=${device ? identity : '-'}`,
    `-DSCREENKIT_PROVISIONING_PROFILE=${device ? profile : ''}`,
  ]
}

export function buildUikit({ root, platform, pkgDir, config, device = false, identity, profile, out,
                             log = console.log }) {
  if (process.platform !== 'darwin') throw new CliError(`screenkit build ${platform} runs on a Mac (it needs Xcode)`)
  if (device && (!identity || !profile)) {
    throw new UsageError(`a ${platform} device build is signed: --sign "<identity>" (security find-identity -p ` +
                         'codesigning) and --profile <app.mobileprovision>, whose app id matches ' + config.appId)
  }
  if (device && !existsSync(profile)) throw new CliError(`no provisioning profile at ${profile}`)
  const runtime = join(REPO_ROOT, 'runtime')
  if (!existsSync(join(runtime, 'apple/CMakeLists.txt'))) {
    throw new CliError(`no Apple host project at ${runtime}/apple: this installation does not include the runtime`)
  }
  if (!existsSync(join(pkgDir, 'manifest.json'))) throw new CliError(`no package at ${pkgDir}`)

  const assets = join(root, `node_modules/.cache/screenkit/${platform}/Assets.xcassets`)
  rmSync(assets, { recursive: true, force: true })
  appleAssets(config, platform, assets)
  log(`[screenkit] ${platform}: asset catalog (icon ${config.icon ? 'from ' + config.icon : 'generated'}, ` +
      `launch screen ${config.splash ? 'from ' + config.splash : 'generated'})`)

  const kind = device ? 'device' : 'simulator'
  const tree = join(runtime, 'build', `app-${platform}-${kind}`)
  log(`[screenkit] ${platform}: building the host for the ${kind} (${tree})`)
  run('cmake', ['-S', runtime, '-B', tree,
                ...uikitCmakeArgs({ platform, device, pkgDir, config, assets, identity, profile })],
      `configuring the ${platform} host`, { quiet: true })
  run('cmake', ['--build', tree, '--target', 'screenkit-host'], `building the ${platform} host`)
  const built = join(tree, 'screenkit-host.app')
  if (!existsSync(built)) throw new CliError(`the build finished but ${built} is not there`)

  const outDir = resolve(root, out ?? `dist-${platform}`)
  mkdirSync(outDir, { recursive: true })
  const app = join(outDir, `${config.name}${device ? '' : '-simulator'}.app`)
  rmSync(app, { recursive: true, force: true })
  run('ditto', [built, app], 'copying the app')
  log(`[screenkit] app: ${app}`)
  if (!device) {
    log(`[screenkit] run it: xcrun simctl install booted "${app}" && xcrun simctl launch booted ${config.appId}`)
    return { app }
  }
  // An .ipa is the app in Payload/, zipped: what Apple Configurator, Xcode's
  // Devices window and Transporter take.
  const payload = join(outDir, 'Payload')
  rmSync(payload, { recursive: true, force: true })
  mkdirSync(payload)
  run('ditto', [app, join(payload, `${config.name}.app`)], 'staging the .ipa')
  const ipa = join(outDir, `${config.appId}-${config.versionName}.ipa`)
  rmSync(ipa, { force: true })
  run('ditto', ['-c', '-k', '--keepParent', payload, ipa], 'zipping the .ipa')
  rmSync(payload, { recursive: true, force: true })
  log(`[screenkit] ipa: ${ipa}`)
  return { app, ipa }
}
