// screenkit open tvos|ios|android -- the app's native project in its IDE
// (Capacitor's `npx cap open`): Xcode, or Android Studio. Prebuilt first.

import { spawnSync } from 'node:child_process'
import { existsSync } from 'node:fs'
import { resolve } from 'node:path'

import { parseArgs } from '../args.js'
import { CliError } from '../errors.js'
import { OPTIONS, platformArg, prebuildPlatform } from './prebuild.js'

export const USAGE = `usage: screenkit open tvos|ios|android [--clean] [--root <dir>] [--team <id>] [--abi <abis>]

  Bring the app's native project up to date (screenkit prebuild) and open it:
  tvos and ios in Xcode, android in Android Studio. Pick a simulator, emulator
  or device there and press Run: the build builds the app's package first, so
  Run ships the current JavaScript.`

export async function run(args) {
  const { flags, values, positionals } = parseArgs(args, OPTIONS)
  if (flags.help) {
    console.log(USAGE)
    return 0
  }
  const platform = platformArg('open', positionals)
  const root = resolve(values.root ?? '.')
  const paths = prebuildPlatform(platform, root, values, flags)
  if (platform === 'android') {
    const studio = androidStudio()
    if (!studio) {
      throw new CliError(`Android Studio is not installed (developer.android.com/studio); the project is ${paths.dir}`)
    }
    const r = spawnSync(studio.command, [...studio.args, paths.dir], { stdio: 'inherit' })
    if (r.error || r.status !== 0) throw new CliError(`could not open ${paths.dir} in Android Studio`)
    console.log(`[screenkit] opened ${paths.dir}`)
    return 0
  }
  const r = spawnSync('xed', [paths.project], { stdio: 'inherit' })
  if (r.error || r.status !== 0) throw new CliError(`could not open ${paths.project} in Xcode`)
  console.log(`[screenkit] opened ${paths.project}`)
  return 0
}

/** How to start Android Studio here: CAPACITOR_ANDROID_STUDIO_PATH's equivalent, the Mac app, or `studio`. */
function androidStudio(env = process.env) {
  if (env.SCREENKIT_ANDROID_STUDIO) return { command: env.SCREENKIT_ANDROID_STUDIO, args: [] }
  if (process.platform === 'darwin' && existsSync('/Applications/Android Studio.app')) {
    return { command: 'open', args: ['-a', 'Android Studio'] }
  }
  const which = spawnSync('sh', ['-c', 'command -v studio || command -v studio.sh'], { encoding: 'utf8' })
  return which.status === 0 && which.stdout.trim() ? { command: which.stdout.trim().split('\n')[0], args: [] } : null
}
