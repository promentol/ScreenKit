// screenkit build -- the project's own bundler with its ScreenKit config, then
// `screenkit bundle`: source -> dist-screenkit/ -> app.skpkg/.
// screenkit build <platform> -- the same, then that package inside the
// platform's native host, with the app's identity, icons and splash screen
// (src/config.js, src/assets/) and its engine (src/engines.js):
//   android   an APK or App Bundle for the ABIs asked for, through the app's
//             Gradle project (screenkit prebuild android, src/gradle.js)
//   macos     a Mac app, universal arm64 + x86_64 (src/apple.js)
//   tvos, ios through the app's Xcode project (screenkit prebuild, src/xcode.js):
//             an .app for the simulator, or an archive and an .ipa (EAS Build's, locally)
//   linux     x86_64, arm64, armhf, as a desktop tarball, a Batocera port, a
//             PortMaster port or a Flatpak (src/linux.js)
//   windows   a folder and zip around a Windows host build (src/windows.js)

import { cpSync, existsSync, mkdirSync, rmSync } from 'node:fs'
import { join, resolve } from 'node:path'

import { ABI_TARGETS, DEFAULT_ABIS, abisIn, androidConfig, parseAbis } from '../android.js'
import { MACOS_ARCHES, buildMacos, parseArches } from '../apple.js'
import { EXPORT_METHODS, archiveAndExport, buildApp, prebuild, profileName } from '../xcode.js'
import { LINUX_ARCHES, buildLinux, parseFormats } from '../linux.js'
import { WINDOWS_ARCHES, buildWindows } from '../windows.js'
import { appConfig } from '../config.js'
import { parseArgs } from '../args.js'
import { DEFAULT_OUT, bundle } from '../bundle.js'
import { detectBundler } from '../bundlers/detect.js'
import { adapterFor } from '../bundlers/index.js'
import { describeEngine, resolveEngine } from '../engines.js'
import { CliError, UsageError } from '../errors.js'
import { buildAndroidApp as gradleBuild, prebuildAndroid } from '../gradle.js'

export const BUILD_PLATFORMS = ['android', 'macos', 'tvos', 'ios', 'linux', 'windows']

export const USAGE = `usage: screenkit build [--root <dir>] [--bundler <name>] [--mode <mode>] [--out <package>]
       screenkit build android [--abi <abis>] [--release] [--aab] [android options]
       screenkit build macos [--arch arm64,x86_64] [--fullscreen]
       screenkit build tvos|ios [--device [--export-method <m>] [--team <id> | --sign <identity> --profile <file>]]
       screenkit build linux [--arch x86_64,arm64,armhf] [--format desktop,batocera,portmaster,flatpak] [--window]
       screenkit build windows --host <dir>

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

  android: through the app's Gradle project in <app>/android (screenkit prebuild), an APK
  (or --aab, an App Bundle)
  --abi <list>        comma-separated: arm64-v8a, armeabi-v7a, x86_64 (default: ${DEFAULT_ABIS.join(',')})
  --release           a release build, minified; signed with --keystore, else unsigned
  --aab               an App Bundle (.aab) for Google Play, rather than an APK
  --version-name <v>  default: package.json version
  --version-code <n>  default: from the version, 1.2.3 -> 10203
  --keystore <path>   sign the release with this keystore, and --key-alias <alias>;
                      passwords from SCREENKIT_KEYSTORE_PASSWORD (and SCREENKIT_KEY_PASSWORD)
  --android-out <dir> where the APK or .aab goes (default: dist-android)
  --clean             make the Gradle project anew first (screenkit prebuild android --clean)

  macos: a Mac app in dist-macos/<name>.app, universal unless --arch says otherwise
  --arch <list>       arm64, x86_64 (default: both, joined into one app)
  --fullscreen        open fullscreen rather than in a window (screenkit.macos.fullscreen)

  tvos, ios: through the app's Xcode project in <app>/tvos or ios (screenkit prebuild)
                      Hermes only: Apple allows no JIT
  (default)           a Release .app for the simulator, in dist-<platform>/
  --device            xcodebuild archive, then -exportArchive: dist-<platform>/<Name>.xcarchive
                      and dist-<platform>/<app id>-<version>.ipa
  --export-method <m> app-store-connect (App Store, TestFlight), release-testing (ad hoc),
                      debugging (development; the default) or enterprise (screenkit.<platform>.exportMethod)
  --team <id>         automatic signing with this team (screenkit.<platform>.teamId)
  --sign <identity>   manual signing instead (security find-identity -p codesigning)
  --profile <file>    with --sign: the .mobileprovision for the app id
  --configuration <c> the simulator build's: Release (the default) or Debug
  --clean             make the Xcode project anew first (screenkit prebuild --clean)

  linux: in dist-linux/, the host built in Docker per CPU
  --arch <list>       x86_64, arm64, armhf (default: all three; screenkit.linux.arches)
  --format <list>     desktop    a folder and .tar.gz with install.sh (the default)
                      batocera   a ports/ zip for /userdata/roms
                      portmaster a PortMaster port, every CPU in one zip
                      flatpak    a manifest, and the .flatpak where flatpak-builder is
                      (screenkit.linux.formats)
  <video> is off on Linux; "linux": { "video": true } turns it on for desktop and
  batocera, where libvlc can be installed
  --window            open in a window rather than fullscreen (screenkit.linux.window)

  windows: dist-windows/<id>-<version>-x86_64/ and a .zip
  --host <dir>        a Windows build of screenkit-host (screenkit-host.exe and its DLLs)`

export const OPTIONS = {
  values: ['--root', '--bundler', '--mode', '--out', '--abi', '--app-id', '--name', '--version-name',
           '--version-code', '--keystore', '--key-alias', '--android-out', '--engine', '--icon', '--splash', '--arch', '--sign', '--profile', '--host', '--format',
           '--team', '--export-method', '--configuration'],
  flags: ['--release', '--aab', '--fullscreen', '--device', '--window', '--clean'],
}

/** Shared by build and run: returns the package directory. */
export async function buildPackage({ root, bundler, mode = 'production', out = DEFAULT_OUT, spidermonkey = '' }) {
  const detected = detectBundler(root, { bundler })
  const adapter = adapterFor(detected)
  console.log(`[screenkit] building with ${detected.name} (${detected.evidence})`)
  // Plugins that resolve from "the app" fall back to the working directory.
  process.chdir(root)
  const dist = await adapter.build({ root, mode })
  const result = bundle({ dist, out: resolve(root, out), cwd: root, spidermonkey, log: (line) => console.log(line) })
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
  switch (platform) {
    case 'macos': return buildMacosApp(root, values, flags, overrides)
    case 'tvos':
    case 'ios': return buildUikitApp(platform, root, values, flags, overrides)
    case 'linux': return buildLinuxApp(root, values, flags, overrides)
    case 'windows': return buildWindowsApp(root, values, flags, overrides)
    default: return buildAndroidApp(root, values, flags, overrides)
  }
}

function announceEngine(engines) {
  const note = engines.find((e) => e.note)?.note
  if (note) console.log(`[screenkit] ${note}`)
  console.log(`[screenkit] engine: ${describeEngine(engines[0])}`)
}

async function buildAndroidApp(root, values, flags, overrides) {
  const config = androidConfig(root, overrides)
  const abis = parseAbis(values.abi ?? config.platformConfig.abis)
  announceEngine(abis.map((abi) => resolveEngine('android', ABI_TARGETS[abi].replace('android-', ''), config.engine)))
  const release = !!flags.release
  const aab = !!flags.aab
  const keystore = values.keystore ? resolve(values.keystore) : undefined
  const keyAlias = values['key-alias']
  if (keystore) {
    if (!existsSync(keystore)) throw new CliError(`no keystore at ${keystore}`)
    if (!keyAlias) throw new UsageError('--keystore needs --key-alias')
    if (!process.env.SCREENKIT_KEYSTORE_PASSWORD) {
      throw new CliError('SCREENKIT_KEYSTORE_PASSWORD is not set: the keystore password is read from the ' +
                         'environment, never from the command line')
    }
  }
  // Everything is checked; now the slow part, through the app's Gradle project.
  await buildPackage({ root, bundler: values.bundler, mode: values.mode, out: values.out })
  const paths = prebuildAndroid({ root, config, abis, clean: !!flags.clean, out: values.out })
  const built = gradleBuild({ paths, release, aab, keystore, keyAlias })
  const outDir = resolve(root, values['android-out'] ?? 'dist-android')
  mkdirSync(outDir, { recursive: true })
  const kind = release ? (keystore || aab ? 'release' : 'release-unsigned') : 'debug'
  const target = join(outDir, `${config.appId}-${config.versionName}-${kind}.${aab ? 'aab' : 'apk'}`)
  cpSync(built, target)
  const inside = abisIn(target)
  const missing = abis.filter((abi) => !inside.includes(abi))
  if (missing.length) throw new CliError(`${target} is missing ${missing.join(', ')} (it has ${inside.join(', ') || 'none'})`)
  console.log(`[screenkit] ${aab ? 'app bundle' : 'apk'}: ${target}`)
  console.log(`[screenkit] ABIs: ${inside.join(', ')}`)
  if (release && !keystore && !aab) {
    console.log('[screenkit] unsigned: sign it before installing (apksigner), or pass --keystore and --key-alias')
  }
  return 0
}

async function buildMacosApp(root, values, flags, overrides) {
  const config = appConfig(root, 'macos', overrides)
  const arches = parseArches(values.arch ?? config.platformConfig.arches, MACOS_ARCHES)
  announceEngine(arches.map((arch) => resolveEngine('macos', arch, config.engine)))
  const pkgDir = await buildPackage({ root, bundler: values.bundler, mode: values.mode, out: values.out })
  buildMacos({ root, pkgDir, arches, config, fullscreen: !!(flags.fullscreen || config.platformConfig.fullscreen) })
  return 0
}

async function buildUikitApp(platform, root, values, flags, overrides) {
  const config = appConfig(root, platform, overrides)
  announceEngine([resolveEngine(platform, 'arm64', config.engine)])
  const device = !!flags.device
  const method = values['export-method'] ?? config.platformConfig.exportMethod ?? 'debugging'
  if (!EXPORT_METHODS.includes(method)) throw new UsageError(`--export-method: one of ${EXPORT_METHODS.join(', ')}`)
  const team = values.team ?? config.platformConfig.teamId
  const profile = values.profile ? resolve(values.profile) : config.platformConfig.provisioningProfile
  const identity = values.sign ?? config.platformConfig.signIdentity
  if (device && !team && !identity) {
    throw new UsageError(`--device is signed: --team <id> for automatic signing (or screenkit.${platform}.teamId), ` +
                         'or --sign <identity> --profile <file.mobileprovision> for manual signing')
  }
  if (profile && !identity) throw new UsageError('--profile goes with --sign <identity>')
  // Everything is checked; now the slow part.
  const signing = identity ? { identity, profileName: profile ? profileName(profile) : undefined } : undefined
  const pkgDir = await buildPackage({ root, bundler: values.bundler, mode: values.mode, out: values.out })
  const paths = prebuild({ root, platform, config, out: values.out, team, clean: !!flags.clean })
  const outDir = resolve(root, `dist-${platform}`)
  if (device) {
    archiveAndExport({ platform, paths, config, outDir, method, team, signing })
    return 0
  }
  const built = buildApp({ platform, paths, configuration: values.configuration ?? 'Release', device: false })
  mkdirSync(outDir, { recursive: true })
  const app = join(outDir, `${config.name}-simulator.app`)
  rmSync(app, { recursive: true, force: true })
  cpSync(built, app, { recursive: true, verbatimSymlinks: true })
  console.log(`[screenkit] app: ${app} (from ${pkgDir})`)
  console.log(`[screenkit] run it: screenkit run ${platform}, or xcrun simctl install booted "${app}" && ` +
              `xcrun simctl launch booted ${config.appId}`)
  return 0
}

async function buildLinuxApp(root, values, flags, overrides) {
  const config = appConfig(root, 'linux', overrides)
  const arches = parseArches(values.arch ?? config.platformConfig.arches, LINUX_ARCHES)
  const formats = parseFormats(values.format ?? config.platformConfig.formats)
  const engines = Object.fromEntries(arches.map((arch) => [arch, resolveEngine('linux', arch, config.engine)]))
  announceEngine(Object.values(engines))
  for (const arch of arches) console.log(`[screenkit] linux ${arch}: ${describeEngine(engines[arch])}`)
  // A SpiderMonkey host runs the package's source (app.js) beside the bytecode.
  const spidermonkey = Object.values(engines).some((e) => e.engine === 'spidermonkey') ? 'source' : ''
  const pkgDir = await buildPackage({ root, bundler: values.bundler, mode: values.mode, out: values.out, spidermonkey })
  buildLinux({ root, pkgDir, arches, engines, config, formats,
               fullscreen: !(flags.window || config.platformConfig.window) })
  return 0
}

async function buildWindowsApp(root, values, flags, overrides) {
  const config = appConfig(root, 'windows', overrides)
  parseArches(values.arch, WINDOWS_ARCHES)
  const engine = resolveEngine('windows', 'x86_64', config.engine)
  announceEngine([engine])
  const host = values.host ? resolve(values.host) : config.platformConfig.host
  if (!host) buildWindows({ root, pkgDir: '', config, engine: engine.engine })   // says why there is no host
  const pkgDir = await buildPackage({ root, bundler: values.bundler, mode: values.mode, out: values.out,
                                     spidermonkey: engine.engine === 'spidermonkey' ? 'source' : '' })
  buildWindows({ root, pkgDir, config, engine: engine.engine, host })
  return 0
}
