// Android's ABIs, identity and SDK, for `screenkit prebuild|run|build android`,
// which go through the app's generated Gradle project (src/gradle.js).
//
// The app's identity comes from the "screenkit" block of its package.json
// (src/config.js), `screenkit.android` overriding the shared fields.

import { spawnSync } from 'node:child_process'
import { existsSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'

import { appConfig, versionCodeOf } from './config.js'
import { CliError, UsageError } from './errors.js'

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

/** The lib/<abi>/ directories inside an APK or App Bundle. */
export function abisIn(file) {
  const r = spawnSync('unzip', ['-l', file], { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 })
  const abis = new Set()
  for (const m of (r.stdout || '').matchAll(/(?:^|[\s/])lib\/([^/\s]+)\/libscreenkit\.so/gm)) abis.add(m[1])
  return [...abis].sort()
}
