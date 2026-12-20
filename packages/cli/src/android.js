// `screenkit build android`: the app's package inside the Android host, as an
// APK or an App Bundle, for the ABIs asked for -- what `npx cap build android`
// is to Capacitor. The host is the runtime's own Gradle project
// (runtime/android), built against the prebuilt Hermes and SDL AARs; the app is
// never compiled into it, only carried as assets/bundle/app.skpkg.
//
// The app's identity, icons, banner and splash come from the "screenkit" block
// of its package.json (src/config.js), `screenkit.android` overriding the
// shared fields: the resources are generated into
// node_modules/.cache/screenkit/android-res and laid over the host's own.

import { spawnSync } from 'node:child_process'
import { copyFileSync, existsSync, mkdirSync, writeFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { dirname, join, resolve } from 'node:path'

import { androidResources } from './assets/generate.js'
import { appConfig, versionCodeOf } from './config.js'
import { CliError, UsageError } from './errors.js'
import { REPO_ROOT } from './hermesc.js'

export { versionCodeOf }

/** The ABIs the host builds for, and the prebuilts target each one needs. */
export const ABI_TARGETS = {
  'arm64-v8a': 'android-arm64',     // Android TV and Google TV, phones, most boxes
  'armeabi-v7a': 'android-arm32',   // Fire TV sticks and 32-bit Android TV sticks
  x86_64: 'android-x86_64',         // Chromebooks, x86 Android boxes, the x86_64 emulator
}
export const DEFAULT_ABIS = ['arm64-v8a', 'armeabi-v7a', 'x86_64']

/** Parse `--abi arm64-v8a,x86_64` (or package.json's android.abis), refusing an ABI the host has no prebuilts for. */
export function parseAbis(value) {
  if (!value || (Array.isArray(value) && !value.length)) return DEFAULT_ABIS.slice()
  const list = Array.isArray(value) ? value : String(value).split(',')
  const abis = [...new Set(list.map((a) => String(a).trim()).filter(Boolean))]
  if (!abis.length) throw new UsageError('--abi needs at least one ABI')
  for (const abi of abis) {
    if (!ABI_TARGETS[abi]) {
      throw new UsageError(`--abi ${abi}: the host builds ${Object.keys(ABI_TARGETS).join(', ')}`)
    }
  }
  return abis
}

/**
 * The app's Android config: the command line's overrides first, then
 * package.json's screenkit.android, then screenkit, then what can be derived.
 */
export function androidConfig(root, overrides = {}) {
  try {
    return appConfig(root, 'android', overrides)
  } catch (error) {
    if (error instanceof UsageError) throw new UsageError(error.message.replace('is not an application id', 'is not an Android application id'))
    throw error
  }
}

/** Its identity alone: { appId, name, versionName, versionCode }. */
export function androidIdentity(root, overrides = {}) {
  const { appId, name, versionName, versionCode } = androidConfig(root, overrides)
  return { appId, name, versionName, versionCode }
}

/** The Gradle task for a build: APK or App Bundle, debug or release. */
export function gradleTask({ release = false, aab = false }) {
  return `${aab ? 'bundle' : 'assemble'}${release ? 'Release' : 'Debug'}`
}

/** The -P properties the runtime's build.gradle reads. */
export function gradleProperties({ app, abis, identity, keystore, keyAlias, res }) {
  const props = [
    `-Pscreenkit.app=${app}`,
    '-Pscreenkit.skipAppBuild',
    `-Pscreenkit.abis=${abis.join(',')}`,
    `-Pscreenkit.applicationId=${identity.appId}`,
    `-Pscreenkit.appName=${identity.name}`,
    `-Pscreenkit.versionName=${identity.versionName}`,
    `-Pscreenkit.versionCode=${identity.versionCode}`,
  ]
  if (res) props.push(`-Pscreenkit.res=${res}`)
  if (keystore) props.push(`-Pscreenkit.keystore=${keystore}`, `-Pscreenkit.keyAlias=${keyAlias}`)
  return props
}

/** Where Gradle leaves its output for a task. */
export function gradleOutput(project, { release = false, aab = false, signed = true }) {
  const variant = release ? 'release' : 'debug'
  if (aab) return join(project, 'app/build/outputs/bundle', variant, `app-${variant}.aab`)
  const name = release && !signed ? 'app-release-unsigned.apk' : `app-${variant}.apk`
  return join(project, 'app/build/outputs/apk', variant, name)
}

export function findSdk(env = process.env) {
  const candidates = [env.ANDROID_HOME, env.ANDROID_SDK_ROOT, join(homedir(), 'Library/Android/sdk'),
                      join(homedir(), 'Android/Sdk')].filter(Boolean)
  const sdk = candidates.find((dir) => existsSync(join(dir, 'platform-tools')) || existsSync(join(dir, 'ndk')))
  if (!sdk) {
    throw new CliError('no Android SDK found (ANDROID_HOME, ~/Library/Android/sdk or ~/Android/Sdk): ' +
                       'install one with Android Studio, or run `sh tools/android/android.sh sdk`')
  }
  return sdk
}

function which(program) {
  const r = spawnSync('sh', ['-c', `command -v ${program}`], { encoding: 'utf8' })
  return r.status === 0 ? r.stdout.trim() : null
}

/** The lib/<abi>/ directories inside an APK or App Bundle. */
export function abisIn(file) {
  const r = spawnSync('unzip', ['-l', file], { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 })
  const abis = new Set()
  for (const m of (r.stdout || '').matchAll(/(?:^|[\s/])lib\/([^/\s]+)\/libscreenkit\.so/gm)) abis.add(m[1])
  return [...abis].sort()
}

/**
 * Build the APK or App Bundle. The app's package (app.skpkg) must already be
 * built; the caller does that with the app's own bundler.
 */
export function buildAndroid({ root, pkgDir, abis, release, aab, identity, config = identity, keystore, keyAlias, out,
                              log = console.log }) {
  const project = join(REPO_ROOT, 'runtime/android')
  if (!existsSync(join(project, 'gradlew'))) {
    throw new CliError(`no Android host project at ${project}: \`screenkit build android\` builds the runtime's ` +
                       'own Gradle project, which this installation does not include')
  }
  if (!existsSync(join(pkgDir, 'manifest.json'))) throw new CliError(`no package at ${pkgDir}`)
  if (keystore) {
    if (!existsSync(keystore)) throw new CliError(`no keystore at ${keystore}`)
    if (!keyAlias) throw new UsageError('--keystore needs --key-alias')
    if (!process.env.SCREENKIT_KEYSTORE_PASSWORD) {
      throw new CliError('SCREENKIT_KEYSTORE_PASSWORD is not set: the keystore password is read from the ' +
                         'environment, never from the command line')
    }
  }

  const sdk = findSdk()
  const cmake = which('cmake')
  if (!cmake) throw new CliError('cmake is not on PATH (the runtime needs CMake 3.24+)')
  if (!which('ninja')) throw new CliError('ninja is not on PATH')

  // The prebuilt AARs, libjsi.so and the JSI headers for these ABIs, verified into the cache.
  const targets = abis.map((abi) => ABI_TARGETS[abi])
  for (const dep of ['hermes', 'sdl3', 'sdl3_ttf']) {
    const r = spawnSync(process.execPath, [join(REPO_ROOT, 'tools/prebuilts/fetch.mjs'), '--dep', dep, ...targets],
                        { encoding: 'utf8' })
    if (r.status !== 0) throw new CliError(`fetching the ${dep} prebuilts failed:\n${r.stderr || r.stdout}`)
  }
  writeFileSync(join(project, 'local.properties'),
                `sdk.dir=${sdk}\ncmake.dir=${dirname(dirname(cmake))}\n`)

  // The app's icons, banner and splash, laid over the host's.
  const res = join(root, 'node_modules/.cache/screenkit/android-res')
  const generated = androidResources(config, res)
  log(`[screenkit] android: ${generated.length} resources (icon ${config.icon ? 'from ' + config.icon : 'generated'}, ` +
      `splash ${config.splash ? 'from ' + config.splash : 'generated'})`)

  const task = gradleTask({ release, aab })
  const props = gradleProperties({ app: root, abis, identity, keystore, keyAlias, res })
  log(`[screenkit] android: ${task} for ${abis.join(', ')} as ${identity.appId} ("${identity.name}" ` +
      `${identity.versionName}, code ${identity.versionCode})`)
  const gradle = spawnSync(join(project, 'gradlew'), ['--quiet', task, ...props], { cwd: project, stdio: 'inherit' })
  if (gradle.status !== 0) throw new CliError(`gradle ${task} failed (status ${gradle.status})`)

  const built = gradleOutput(project, { release, aab, signed: !!keystore })
  if (!existsSync(built)) throw new CliError(`gradle finished but ${built} is not there`)
  const outDir = resolve(root, out)
  mkdirSync(outDir, { recursive: true })
  const kind = release ? (keystore || aab ? 'release' : 'release-unsigned') : 'debug'
  const target = join(outDir, `${identity.appId}-${identity.versionName}-${kind}.${aab ? 'aab' : 'apk'}`)
  copyFileSync(built, target)
  const inside = abisIn(target)
  const missing = abis.filter((abi) => !inside.includes(abi))
  if (missing.length) throw new CliError(`${target} is missing ${missing.join(', ')} (it has ${inside.join(', ') || 'none'})`)
  log(`[screenkit] ${aab ? 'app bundle' : 'apk'}: ${target}`)
  log(`[screenkit] ABIs: ${inside.join(', ')}`)
  if (release && !keystore && !aab) {
    log('[screenkit] unsigned: sign it before installing (apksigner), or pass --keystore and --key-alias')
  }
  return { file: target, abis: inside }
}
