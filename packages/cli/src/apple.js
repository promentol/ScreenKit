// `screenkit build macos`: the app's package inside the Apple host. (tvOS and
// iOS go through an Xcode project: src/xcode.js.)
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

import { macosIcon } from './assets/generate.js'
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

