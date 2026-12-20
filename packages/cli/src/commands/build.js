// screenkit build -- the project's own bundler with its ScreenKit config, then
// `screenkit bundle`: source -> dist-screenkit/ -> app.skpkg/.
// screenkit build <platform> -- the same, then that package inside the
// platform's native host, with the app's identity, icons and splash screen
// (src/config.js, src/assets/) and its engine (src/engines.js):
//   android   an APK or App Bundle for the ABIs asked for (src/android.js)

import { resolve } from 'node:path'

import { ABI_TARGETS, DEFAULT_ABIS, androidConfig, buildAndroid, parseAbis } from '../android.js'
import { parseArgs } from '../args.js'
import { DEFAULT_OUT, bundle } from '../bundle.js'
import { detectBundler } from '../bundlers/detect.js'
import { adapterFor } from '../bundlers/index.js'
import { describeEngine, resolveEngine } from '../engines.js'
import { UsageError } from '../errors.js'

export const BUILD_PLATFORMS = ['android']

export const USAGE = `usage: screenkit build [--root <dir>] [--bundler <name>] [--mode <mode>] [--out <package>]
       screenkit build android [--abi <abis>] [--release] [--aab] [android options]

  Build the app with the bundler it already uses and its ScreenKit config
  (written by \`screenkit init\`), then pack the output into a .skpkg.

  --root <dir>        the app (default: the current directory)
  --bundler <name>    vite, webpack or esbuild, when the project has more than one
  --mode <mode>       the bundler's mode (default: production)
  --out <dir>         where to write the package (default: ${DEFAULT_OUT})

  every platform: the app's identity, icons and splash from package.json "screenkit"
  --engine <name>     spidermonkey (the default, JIT; Hermes where it is not built yet)
                      or hermes (bytecode ahead of time, no JIT); tvOS and iOS are Hermes only
  --app-id <id>       the application id (default: screenkit.<platform>.appId, then screenkit.appId)
  --name <label>      the name under the icon (default: screenkit.name, then productName, name)
  --icon <png>        square, 1024x1024 (default: screenkit.icon; else the app's initial)
  --splash <png>      2732x2732, centre-cropped to each screen (default: screenkit.splash)

  android: the package inside the Android host, as an APK (or --aab, an App Bundle)
  --abi <list>        comma-separated: arm64-v8a, armeabi-v7a, x86_64 (default: ${DEFAULT_ABIS.join(',')})
  --release           a release build, minified; signed with --keystore, else unsigned
  --aab               an App Bundle (.aab) for Google Play, rather than an APK
  --version-name <v>  default: package.json version
  --version-code <n>  default: from the version, 1.2.3 -> 10203
  --keystore <path>   sign the release with this keystore, and --key-alias <alias>;
                      passwords from SCREENKIT_KEYSTORE_PASSWORD (and SCREENKIT_KEY_PASSWORD)
  --android-out <dir> where the APK or .aab goes (default: dist-android)`

export const OPTIONS = {
  values: ['--root', '--bundler', '--mode', '--out', '--abi', '--app-id', '--name', '--version-name',
           '--version-code', '--keystore', '--key-alias', '--android-out', '--engine', '--icon', '--splash'],
  flags: ['--release', '--aab'],
}

/** Shared by build and run: returns the package directory. */
export async function buildPackage({ root, bundler, mode = 'production', out = DEFAULT_OUT }) {
  const detected = detectBundler(root, { bundler })
  const adapter = adapterFor(detected)
  console.log(`[screenkit] building with ${detected.name} (${detected.evidence})`)
  // Plugins that resolve from "the app" fall back to the working directory.
  process.chdir(root)
  const dist = await adapter.build({ root, mode })
  const result = bundle({ dist, out: resolve(root, out), cwd: root, log: (line) => console.log(line) })
  return result.out
}

export async function run(args) {
  const { flags, values, positionals } = parseArgs(args, OPTIONS)
  if (flags.help) {
    console.log(USAGE)
    return 0
  }
  const [platform, extra] = positionals
  if (extra || (platform && !BUILD_PLATFORMS.includes(platform))) {
    throw new UsageError(`unexpected argument "${extra ?? platform}" (screenkit build, or screenkit build ` +
                         `${BUILD_PLATFORMS.join('|')})`)
  }
  const root = resolve(values.root ?? '.')
  if (!platform) {
    await buildPackage({ root, bundler: values.bundler, mode: values.mode, out: values.out })
    return 0
  }
  const overrides = {
    appId: values['app-id'], name: values.name, versionName: values['version-name'],
    versionCode: values['version-code'], engine: values.engine,
    icon: values.icon && resolve(values.icon), splash: values.splash && resolve(values.splash),
  }
  // Everything that can fail on a bad option is checked before the web build,
  // so it fails in a second, not a minute.
  const config = androidConfig(root, overrides)
  const abis = parseAbis(values.abi ?? config.platformConfig.abis)
  const engines = abis.map((abi) => resolveEngine('android', ABI_TARGETS[abi].replace('android-', ''), config.engine))
  const note = engines.find((e) => e.note)?.note
  if (note) console.log(`[screenkit] ${note}`)
  console.log(`[screenkit] engine: ${describeEngine(engines[0])}`)
  const pkgDir = await buildPackage({ root, bundler: values.bundler, mode: values.mode, out: values.out })
  const { appId, name, versionName, versionCode } = config
  buildAndroid({
    root, pkgDir, abis, identity: { appId, name, versionName, versionCode }, config,
    release: !!flags.release, aab: !!flags.aab,
    keystore: values.keystore ? resolve(values.keystore) : undefined, keyAlias: values['key-alias'],
    out: values['android-out'] ?? 'dist-android',
  })
  return 0
}
