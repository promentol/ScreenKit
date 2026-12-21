// screenkit prebuild tvos|ios|android -- the app's native project, generated
// from its package.json (Expo's `npx expo prebuild`): an Xcode project in
// <app>/tvos or <app>/ios (src/xcode.js), a Gradle project in <app>/android
// (src/gradle.js). `screenkit open`, `run` and `build` use them.

import { resolve } from 'node:path'

import { parseArgs } from '../args.js'
import { DEFAULT_ABIS, androidConfig, parseAbis } from '../android.js'
import { appConfig } from '../config.js'
import { prebuildAndroid } from '../gradle.js'
import { UsageError } from '../errors.js'
import { XCODE_PLATFORMS, prebuild } from '../xcode.js'

export const USAGE = `usage: screenkit prebuild tvos|ios|android [--clean] [--root <dir>] [--out <package>]
                          [--team <id>] (tvos, ios)  [--abi <abis>] (android)

  Write the app's native project from package.json "screenkit" (the app id,
  name, version, icon, banner or top shelf, and splash), as Expo's prebuild
  does: an Xcode project in <app>/tvos or <app>/ios, a Gradle project in
  <app>/android. It links the ScreenKit runtime prebuilt (frameworks on Apple,
  an AAR on Android; built here on the first run), and builds the app's package
  as a step of its own build, so Run in Xcode or Android Studio ships the
  current JavaScript.

  The folder is generated: it is added to .gitignore, and --clean makes it
  anew. Without --clean the project files keep changes made in the IDE; the
  identity (ScreenKit.xcconfig, screenkit.properties), the images and the
  runtime are always refreshed.

  --clean             delete the folder and write it again
  --out <dir>         the package the build embeds (default: app.skpkg)
  --team <id>         tvos, ios: the Apple developer team that signs it (default: screenkit.<platform>.teamId)
  --abi <list>        android: the ABIs of the runtime AAR (default: screenkit.android.abis, else ${DEFAULT_ABIS.join(',')})`

export const OPTIONS = { values: ['--root', '--team', '--out', '--abi'], flags: ['--clean'] }
export const PLATFORMS = [...XCODE_PLATFORMS, 'android']

export function platformArg(command, positionals) {
  const [platform, extra] = positionals
  if (!platform || !PLATFORMS.includes(platform)) {
    throw new UsageError(`which platform? screenkit ${command} ${PLATFORMS.join('|')}`)
  }
  if (extra) throw new UsageError(`unexpected argument "${extra}"`)
  return platform
}

export async function run(args) {
  const { flags, values, positionals } = parseArgs(args, OPTIONS)
  if (flags.help) {
    console.log(USAGE)
    return 0
  }
  const platform = platformArg('prebuild', positionals)
  const root = resolve(values.root ?? '.')
  const paths = prebuildPlatform(platform, root, values, flags)
  console.log(`[screenkit] ${platform}: ${paths.project ?? paths.dir}`)
  return 0
}

/** prebuild for open as well: the Xcode or Gradle project, up to date. */
export function prebuildPlatform(platform, root, values, flags) {
  if (platform === 'android') {
    const config = androidConfig(root)
    return prebuildAndroid({ root, config, abis: parseAbis(values.abi ?? config.platformConfig.abis),
                             clean: !!flags.clean, out: values.out })
  }
  return prebuild({ root, platform, config: appConfig(root, platform), clean: !!flags.clean, out: values.out,
                    team: values.team })
}
