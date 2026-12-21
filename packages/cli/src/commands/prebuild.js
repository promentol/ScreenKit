// screenkit prebuild tvos|ios -- the app's Xcode project, generated from its
// package.json (Expo's `npx expo prebuild`): <app>/tvos or <app>/ios, which
// `screenkit open`, `run` and `build` use. See src/xcode.js.

import { resolve } from 'node:path'

import { parseArgs } from '../args.js'
import { appConfig } from '../config.js'
import { UsageError } from '../errors.js'
import { XCODE_PLATFORMS, prebuild } from '../xcode.js'

export const USAGE = `usage: screenkit prebuild tvos|ios [--clean] [--team <id>] [--root <dir>] [--out <package>]

  Write the app's Xcode project to <app>/tvos (or ios), from package.json
  "screenkit": the app id, name, version, icon, top shelf and launch screen.
  It links the ScreenKit runtime as prebuilt frameworks (built here on the
  first run) and builds the app's package as one of its build phases.

  The folder is generated: it is added to .gitignore, and --clean makes it
  anew. Without --clean the project, Info.plist and main.mm keep any changes
  made in Xcode; the identity (ScreenKit.xcconfig), the assets and the
  frameworks are always refreshed.

  --clean             delete the folder and write it again
  --team <id>         the Apple developer team that signs it (default: screenkit.<platform>.teamId)
  --out <dir>         the package the build phase embeds (default: app.skpkg)`

export const OPTIONS = { values: ['--root', '--team', '--out'], flags: ['--clean'] }

export function platformArg(command, positionals) {
  const [platform, extra] = positionals
  if (!platform || !XCODE_PLATFORMS.includes(platform)) {
    throw new UsageError(`which platform? screenkit ${command} ${XCODE_PLATFORMS.join('|')}`)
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
  const config = appConfig(root, platform)
  const paths = prebuild({ root, platform, config, clean: !!flags.clean, out: values.out, team: values.team })
  console.log(`[screenkit] ${platform}: ${paths.project}`)
  return 0
}
