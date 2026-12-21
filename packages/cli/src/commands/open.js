// screenkit open tvos|ios -- the app's Xcode project in Xcode (Capacitor's
// `npx cap open ios`), prebuilt first if it is not there yet.

import { spawnSync } from 'node:child_process'
import { resolve } from 'node:path'

import { parseArgs } from '../args.js'
import { appConfig } from '../config.js'
import { CliError } from '../errors.js'
import { prebuild } from '../xcode.js'
import { OPTIONS, platformArg } from './prebuild.js'

export const USAGE = `usage: screenkit open tvos|ios [--clean] [--team <id>] [--root <dir>]

  Bring the app's Xcode project up to date (screenkit prebuild) and open it in
  Xcode. Pick a simulator or a device there and press Run: a build phase
  builds the app's package, so Run ships the current JavaScript.`

export async function run(args) {
  const { flags, values, positionals } = parseArgs(args, OPTIONS)
  if (flags.help) {
    console.log(USAGE)
    return 0
  }
  const platform = platformArg('open', positionals)
  const root = resolve(values.root ?? '.')
  const paths = prebuild({ root, platform, config: appConfig(root, platform), clean: !!flags.clean,
                           out: values.out, team: values.team })
  const r = spawnSync('xed', [paths.project], { stdio: 'inherit' })
  if (r.error || r.status !== 0) throw new CliError(`could not open ${paths.project} in Xcode`)
  console.log(`[screenkit] opened ${paths.project}`)
  return 0
}
