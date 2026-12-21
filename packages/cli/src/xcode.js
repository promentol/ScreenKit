// The Xcode project for tvOS and iOS, the way Expo does it: generated from the
// app's package.json by `screenkit prebuild`, disposable (gitignored, rebuilt
// with --clean), and what `screenkit open`, `run` and `build` drive.
//
//   <app>/tvos/                       (ios/ for iOS)
//     <Name>.xcodeproj                written once; Xcode edits it like any project
//     <Name>/main.mm                  the app's entry: calls ScreenKitMain
//     <Name>/Info.plist               written once; identity comes from the xcconfig
//     <Name>/Assets.xcassets          rewritten on every prebuild (icon, top shelf, launch)
//     ScreenKit.xcconfig              rewritten on every prebuild (id, name, version, team)
//     Frameworks/*.xcframework        rewritten when the runtime changes
//     .xcode.env, .xcode.env.local    what the bundling phase runs (node, the CLI)
//
// The runtime itself is not in the project. It is compiled under Ninja
// (Architecture.md 11: never the Xcode generator) into ScreenKit.framework, one
// tree per slice (runtime/build/sdk-<platform>-<simulator|device>), and joined
// with Hermes and SDL into xcframeworks the project links and embeds. The app's
// package is put into the .app by a build phase that runs `screenkit build`, so
// Run in Xcode always ships the current JavaScript; `screenkit run` and `build`
// build the package first and skip that step (SKIP_BUNDLING).

import { spawnSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { cpSync, existsSync, mkdirSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { join, relative, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

import { appleAssets } from './assets/generate.js'
import { CliError, UsageError } from './errors.js'
import { REPO_ROOT } from './hermesc.js'

export const XCODE_PLATFORMS = ['tvos', 'ios']
export const DEPLOYMENT_TARGET = '17.0'
const FRAMEWORKS = ['ScreenKit', 'hermesvm', 'SDL3', 'SDL3_ttf']
const CLI_BIN = fileURLToPath(new URL('../bin/screenkit.js', import.meta.url))

const PLATFORM = {
  tvos: {
    sdk: ['appletvsimulator', 'appletvos'],
    system: 'tvOS',
    simulatorPlatform: 'tvOS Simulator',
    deploymentKey: 'TVOS_DEPLOYMENT_TARGET',
    deviceFamily: '3',
    appIcon: 'App Icon & Top Shelf Image',
  },
  ios: {
    sdk: ['iphonesimulator', 'iphoneos'],
    system: 'iOS',
    simulatorPlatform: 'iOS Simulator',
    deploymentKey: 'IPHONEOS_DEPLOYMENT_TARGET',
    deviceFamily: '1,2',
    appIcon: 'AppIcon',
  },
}

export function platformInfo(platform) {
  const info = PLATFORM[platform]
  if (!info) throw new UsageError(`"${platform}": one of ${XCODE_PLATFORMS.join(', ')}`)
  return info
}

/** The project's and target's name: the app's name, letters and digits only (Expo's rule). */
export function projectName(config) {
  const name = String(config.name).normalize('NFKD').replace(/[^A-Za-z0-9]/g, '')
  return /^[A-Za-z]/.test(name) ? name : 'App' + name
}

/** Where the project lives and what is in it. */
export function projectPaths(root, platform, config) {
  const dir = join(root, platform)
  const name = projectName(config)
  return {
    dir,
    name,
    project: join(dir, `${name}.xcodeproj`),
    sources: join(dir, name),
    frameworks: join(dir, 'Frameworks'),
    derivedData: join(dir, 'build'),
  }
}

// ---- the runtime as xcframeworks ------------------------------------------------

export function sdkCmakeArgs({ platform, device, buildType = 'Release' }) {
  const info = platformInfo(platform)
  return [
    '-G', 'Ninja',
    `-DCMAKE_BUILD_TYPE=${buildType}`,
    `-DCMAKE_SYSTEM_NAME=${info.system}`,
    `-DCMAKE_OSX_SYSROOT=${info.sdk[device ? 1 : 0]}`,
    '-DCMAKE_OSX_ARCHITECTURES=arm64',
    `-DCMAKE_OSX_DEPLOYMENT_TARGET=${DEPLOYMENT_TARGET}`,
    `-DSCREENKIT_TARGET=apple-${platform}-${device ? 'device' : 'simulator'}-arm64`,
    '-DSCREENKIT_BUILD_TESTS=OFF',
  ]
}

/**
 * ScreenKit.framework for both slices (simulator and device), built under Ninja
 * -- a no-op when nothing changed -- and every framework the app embeds joined
 * into an xcframework in `out`, unless they are already the ones there.
 */
export function ensureFrameworks({ platform, out, log = console.log }) {
  if (process.platform !== 'darwin') throw new CliError(`the ${platform} project needs a Mac (it needs Xcode)`)
  const runtime = join(REPO_ROOT, 'runtime')
  if (!existsSync(join(runtime, 'apple/CMakeLists.txt'))) {
    throw new CliError(`no Apple host project at ${runtime}/apple: this installation does not include the runtime`)
  }
  const slices = []
  for (const device of [false, true]) {
    const kind = device ? 'device' : 'simulator'
    const tree = join(runtime, 'build', `sdk-${platform}-${kind}`)
    if (!existsSync(join(tree, 'build.ninja'))) {
      log(`[screenkit] ${platform}: configuring the runtime for the ${kind} (${tree})`)
      run('cmake', ['-S', runtime, '-B', tree, ...sdkCmakeArgs({ platform, device })],
          `configuring the ${platform} ${kind} runtime`, { quiet: true })
    }
    log(`[screenkit] ${platform}: building ScreenKit.framework for the ${kind}`)
    run('cmake', ['--build', tree, '--target', 'ScreenKit'], `building the ${platform} ${kind} runtime`, { quiet: true })
    const sdk = JSON.parse(readFileSync(join(tree, 'sdk/screenkit-sdk.json'), 'utf8'))
    slices.push(sdk)
  }

  const stampFile = join(out, '.screenkit-stamp.json')
  const stamp = JSON.stringify(FRAMEWORKS.map((name) => slices.map((s) => fingerprint(s.frameworks[name]))))
  if (existsSync(stampFile) && readFileSync(stampFile, 'utf8') === stamp &&
      FRAMEWORKS.every((name) => existsSync(join(out, `${name}.xcframework`)))) {
    return { changed: false }
  }
  mkdirSync(out, { recursive: true })
  for (const name of FRAMEWORKS) {
    const target = join(out, `${name}.xcframework`)
    rmSync(target, { recursive: true, force: true })
    run('xcodebuild', ['-create-xcframework', ...slices.flatMap((s) => ['-framework', s.frameworks[name]]),
                       '-output', target], `making ${name}.xcframework`, { quiet: true })
  }
  writeFileSync(stampFile, stamp)
  log(`[screenkit] ${platform}: frameworks in ${out}`)
  return { changed: true }
}

/** A framework's binary and prelude, by size and modification time. */
function fingerprint(framework) {
  return readdirSync(framework).filter((f) => !f.startsWith('_'))
    .map((f) => {
      const s = statSync(join(framework, f))
      return `${f}:${s.size}:${s.isFile() ? s.mtimeMs : ''}`
    }).sort().join('|')
}

// ---- the project ---------------------------------------------------------------

/** A stable 24-hex-digit object id, from a key. */
export function objectId(key) {
  return createHash('md5').update(key).digest('hex').slice(0, 24).toUpperCase()
}

/** A pbxproj string: bare where the format allows it, quoted otherwise. */
export function pbxString(value) {
  const s = String(value)
  if (/^[A-Za-z0-9_$/.]+$/.test(s) && !s.includes('//')) return s
  return '"' + s.replace(/\\/g, '\\\\').replace(/"/g, '\\"').replace(/\n/g, '\\n') + '"'
}

function pbxValue(value, indent) {
  const pad = '\t'.repeat(indent)
  if (Array.isArray(value)) {
    if (!value.length) return '(\n' + pad + ')'
    return '(\n' + value.map((v) => pad + '\t' + pbxValue(v, indent + 1) + ',\n').join('') + pad + ')'
  }
  if (value && typeof value === 'object') {
    const keys = Object.keys(value)
    return '{\n' + keys.map((k) => pad + '\t' + pbxString(k) + ' = ' + pbxValue(value[k], indent + 1) + ';\n').join('') +
      pad + '}'
  }
  return pbxString(value)
}

/** The bundling phase: put the app's package into the .app, after building it unless told not to. */
export const BUNDLE_SCRIPT = `set -e
# What this runs is set by screenkit prebuild: NODE_BINARY, SCREENKIT_CLI and
# where the app and its package are (SCREENKIT_APP_ROOT, SCREENKIT_PACKAGE).
. "$PROJECT_DIR/.xcode.env"
if [ -f "$PROJECT_DIR/.xcode.env.local" ]; then . "$PROJECT_DIR/.xcode.env.local"; fi
cd "$PROJECT_DIR"
# screenkit run and screenkit build have built the package already.
if [ -z "$SKIP_BUNDLING" ]; then
  "$NODE_BINARY" "$SCREENKIT_CLI" build --root "$SCREENKIT_APP_ROOT"
fi
if [ ! -f "$SCREENKIT_PACKAGE/manifest.json" ]; then
  echo "error: no package at $SCREENKIT_PACKAGE: run screenkit build in the app" >&2
  exit 1
fi
dest="$TARGET_BUILD_DIR/$UNLOCALIZED_RESOURCES_FOLDER_PATH/app.skpkg"
rm -rf "$dest"
ditto "$SCREENKIT_PACKAGE" "$dest"
`

export function pbxproj({ platform, name }) {
  const info = platformInfo(platform)
  const id = (key) => objectId(`${platform}:${name}:${key}`)
  const objects = {}
  const add = (key, value) => {
    objects[id(key)] = value
    return id(key)
  }

  const mainRef = add('ref:main.mm', { isa: 'PBXFileReference', lastKnownFileType: 'sourcecode.cpp.objcpp', path: 'main.mm', sourceTree: '<group>' })
  const plistRef = add('ref:Info.plist', { isa: 'PBXFileReference', lastKnownFileType: 'text.plist.xml', path: 'Info.plist', sourceTree: '<group>' })
  const assetsRef = add('ref:Assets', { isa: 'PBXFileReference', lastKnownFileType: 'folder.assetcatalog', path: 'Assets.xcassets', sourceTree: '<group>' })
  const xcconfigRef = add('ref:xcconfig', { isa: 'PBXFileReference', lastKnownFileType: 'text.xcconfig', path: 'ScreenKit.xcconfig', sourceTree: '<group>' })
  const productRef = add('ref:product', { isa: 'PBXFileReference', explicitFileType: 'wrapper.application', includeInIndex: '0', path: `${name}.app`, sourceTree: 'BUILT_PRODUCTS_DIR' })
  const frameworkRefs = FRAMEWORKS.map((fw) => add(`ref:${fw}`, {
    isa: 'PBXFileReference', lastKnownFileType: 'wrapper.xcframework', name: `${fw}.xcframework`,
    path: `Frameworks/${fw}.xcframework`, sourceTree: '<group>',
  }))

  const mainBuild = add('build:main.mm', { isa: 'PBXBuildFile', fileRef: mainRef })
  const assetsBuild = add('build:Assets', { isa: 'PBXBuildFile', fileRef: assetsRef })
  const linkBuilds = FRAMEWORKS.map((fw, i) => add(`link:${fw}`, { isa: 'PBXBuildFile', fileRef: frameworkRefs[i] }))
  const embedBuilds = FRAMEWORKS.map((fw, i) => add(`embed:${fw}`, {
    isa: 'PBXBuildFile', fileRef: frameworkRefs[i], settings: { ATTRIBUTES: ['CodeSignOnCopy', 'RemoveHeadersOnCopy'] },
  }))

  const appGroup = add('group:app', { isa: 'PBXGroup', children: [mainRef, plistRef, assetsRef], path: name, sourceTree: '<group>' })
  const frameworksGroup = add('group:frameworks', { isa: 'PBXGroup', children: frameworkRefs, name: 'Frameworks', sourceTree: '<group>' })
  const productsGroup = add('group:products', { isa: 'PBXGroup', children: [productRef], name: 'Products', sourceTree: '<group>' })
  const mainGroup = add('group:main', { isa: 'PBXGroup', children: [appGroup, xcconfigRef, frameworksGroup, productsGroup], sourceTree: '<group>' })

  const phases = [
    add('phase:sources', { isa: 'PBXSourcesBuildPhase', buildActionMask: '2147483647', files: [mainBuild], runOnlyForDeploymentPostprocessing: '0' }),
    add('phase:frameworks', { isa: 'PBXFrameworksBuildPhase', buildActionMask: '2147483647', files: linkBuilds, runOnlyForDeploymentPostprocessing: '0' }),
    add('phase:resources', { isa: 'PBXResourcesBuildPhase', buildActionMask: '2147483647', files: [assetsBuild], runOnlyForDeploymentPostprocessing: '0' }),
    add('phase:embed', { isa: 'PBXCopyFilesBuildPhase', buildActionMask: '2147483647', dstPath: '', dstSubfolderSpec: '10', files: embedBuilds, name: 'Embed Frameworks', runOnlyForDeploymentPostprocessing: '0' }),
    add('phase:bundle', {
      isa: 'PBXShellScriptBuildPhase', alwaysOutOfDate: '1', buildActionMask: '2147483647', files: [], inputPaths: [],
      name: 'Bundle ScreenKit app', outputPaths: [], runOnlyForDeploymentPostprocessing: '0', shellPath: '/bin/sh',
      shellScript: BUNDLE_SCRIPT, showEnvVarsInLog: '0',
    }),
  ]

  const common = {
    ALWAYS_SEARCH_USER_PATHS: 'NO',
    // ScreenKit.framework is arm64 only, simulator included (Apple silicon Macs).
    ARCHS: 'arm64',
    CLANG_CXX_LANGUAGE_STANDARD: 'gnu++20',
    CLANG_ENABLE_MODULES: 'YES',
    CLANG_ENABLE_OBJC_ARC: 'YES',
    ENABLE_USER_SCRIPT_SANDBOXING: 'NO',
    GCC_C_LANGUAGE_STANDARD: 'gnu17',
    SDKROOT: info.sdk[1],
    [info.deploymentKey]: DEPLOYMENT_TARGET,
  }
  const projectConfig = (configuration) => add(`config:project:${configuration}`, {
    isa: 'XCBuildConfiguration',
    buildSettings: configuration === 'Debug'
      ? { ...common, DEBUG_INFORMATION_FORMAT: 'dwarf', GCC_OPTIMIZATION_LEVEL: '0', ONLY_ACTIVE_ARCH: 'YES', ENABLE_TESTABILITY: 'YES' }
      : { ...common, DEBUG_INFORMATION_FORMAT: 'dwarf-with-dsym', VALIDATE_PRODUCT: 'YES' },
    name: configuration,
  })
  const targetConfig = (configuration) => add(`config:target:${configuration}`, {
    isa: 'XCBuildConfiguration',
    // The app's identity is ScreenKit.xcconfig's, which prebuild rewrites; a
    // setting made here in Xcode wins over it, as any target setting would.
    baseConfigurationReference: xcconfigRef,
    buildSettings: {
      ASSETCATALOG_COMPILER_APPICON_NAME: info.appIcon,
      CODE_SIGN_STYLE: 'Automatic',
      INFOPLIST_FILE: `${name}/Info.plist`,
      LD_RUNPATH_SEARCH_PATHS: ['$(inherited)', '@executable_path/Frameworks'],
      PRODUCT_NAME: '$(TARGET_NAME)',
      TARGETED_DEVICE_FAMILY: info.deviceFamily,
    },
    name: configuration,
  })
  const projectConfigs = add('configs:project', {
    isa: 'XCConfigurationList', buildConfigurations: [projectConfig('Debug'), projectConfig('Release')],
    defaultConfigurationIsVisible: '0', defaultConfigurationName: 'Release',
  })
  const targetConfigs = add('configs:target', {
    isa: 'XCConfigurationList', buildConfigurations: [targetConfig('Debug'), targetConfig('Release')],
    defaultConfigurationIsVisible: '0', defaultConfigurationName: 'Release',
  })
  const target = add('target', {
    isa: 'PBXNativeTarget', buildConfigurationList: targetConfigs, buildPhases: phases, buildRules: [],
    dependencies: [], name, productName: name, productReference: productRef, productType: 'com.apple.product-type.application',
  })
  const project = add('project', {
    isa: 'PBXProject',
    attributes: { BuildIndependentTargetsInParallel: '1', LastUpgradeCheck: '1600', TargetAttributes: { [target]: { CreatedOnToolsVersion: '16.0' } } },
    buildConfigurationList: projectConfigs, compatibilityVersion: 'Xcode 14.0', developmentRegion: 'en', hasScannedForEncodings: '0',
    knownRegions: ['en', 'Base'], mainGroup, productRefGroup: productsGroup, projectDirPath: '', projectRoot: '', targets: [target],
  })

  // Sorted by isa then id, as Xcode writes it, so a project Xcode resaves diffs small.
  const byIsa = {}
  for (const [key, value] of Object.entries(objects)) (byIsa[value.isa] ||= []).push([key, value])
  let body = ''
  for (const isa of Object.keys(byIsa).sort()) {
    body += `\n/* Begin ${isa} section */\n`
    for (const [key, value] of byIsa[isa].sort(([a], [b]) => a.localeCompare(b))) {
      body += `\t\t${key} = ${pbxValue(value, 2)};\n`
    }
    body += `/* End ${isa} section */\n`
  }
  return { targetId: target, text: `// !$*UTF8*$!\n{\n\tarchiveVersion = 1;\n\tclasses = {\n\t};\n\tobjectVersion = 60;\n\tobjects = {\n${body}\t};\n\trootObject = ${project};\n}\n` }
}

export function scheme({ name, targetId }) {
  const ref = `<BuildableReference
               BuildableIdentifier = "primary"
               BlueprintIdentifier = "${targetId}"
               BuildableName = "${name}.app"
               BlueprintName = "${name}"
               ReferencedContainer = "container:${name}.xcodeproj">
            </BuildableReference>`
  return `<?xml version="1.0" encoding="UTF-8"?>
<Scheme LastUpgradeVersion = "1600" version = "1.7">
   <BuildAction parallelizeBuildables = "YES" buildImplicitDependencies = "YES">
      <BuildActionEntries>
         <BuildActionEntry buildForTesting = "YES" buildForRunning = "YES" buildForProfiling = "YES" buildForArchiving = "YES" buildForAnalyzing = "YES">
            ${ref}
         </BuildActionEntry>
      </BuildActionEntries>
   </BuildAction>
   <LaunchAction buildConfiguration = "Debug" selectedDebuggerIdentifier = "Xcode.DebuggerFoundation.Debugger.LLDB" selectedLauncherIdentifier = "Xcode.DebuggerFoundation.Launcher.LLDB" launchStyle = "0" useCustomWorkingDirectory = "NO" ignoresPersistentStateOnLaunch = "NO" debugDocumentVersioning = "YES" debugServiceExtension = "internal" allowLocationSimulation = "YES">
      <BuildableProductRunnable runnableDebuggingMode = "0">
         ${ref}
      </BuildableProductRunnable>
   </LaunchAction>
   <ProfileAction buildConfiguration = "Release" shouldUseLaunchSchemeArgsEnv = "YES" savedToolIdentifier = "" useCustomWorkingDirectory = "NO" debugDocumentVersioning = "YES">
      <BuildableProductRunnable runnableDebuggingMode = "0">
         ${ref}
      </BuildableProductRunnable>
   </ProfileAction>
   <AnalyzeAction buildConfiguration = "Debug"/>
   <ArchiveAction buildConfiguration = "Release" revealArchiveInOrganizer = "YES"/>
</Scheme>
`
}

export const MAIN_MM = `// The app's entry point. ScreenKit.framework runs the package the build put
// into the app (app.skpkg), the way the rest of the ScreenKit hosts do; code
// added here runs before it starts.
extern "C" int ScreenKitMain(int argc, char* argv[]);

int main(int argc, char* argv[]) {
  return ScreenKitMain(argc, argv);
}
`

export function infoPlist(platform) {
  const orientations = platform === 'ios'
    ? `
	<key>UISupportedInterfaceOrientations</key>
	<array>
		<string>UIInterfaceOrientationLandscapeLeft</string>
		<string>UIInterfaceOrientationLandscapeRight</string>
	</array>
	<key>UIRequiresFullScreen</key>
	<true/>
	<key>UIStatusBarHidden</key>
	<true/>`
    : ''
  return `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
	<key>CFBundleDevelopmentRegion</key>
	<string>en</string>
	<key>CFBundleDisplayName</key>
	<string>$(SCREENKIT_DISPLAY_NAME)</string>
	<key>CFBundleExecutable</key>
	<string>$(EXECUTABLE_NAME)</string>
	<key>CFBundleIdentifier</key>
	<string>$(PRODUCT_BUNDLE_IDENTIFIER)</string>
	<key>CFBundleInfoDictionaryVersion</key>
	<string>6.0</string>
	<key>CFBundleName</key>
	<string>$(PRODUCT_NAME)</string>
	<key>CFBundlePackageType</key>
	<string>APPL</string>
	<key>CFBundleShortVersionString</key>
	<string>$(MARKETING_VERSION)</string>
	<key>CFBundleVersion</key>
	<string>$(CURRENT_PROJECT_VERSION)</string>
	<key>LSRequiresIPhoneOS</key>
	<true/>
	<key>ITSAppUsesNonExemptEncryption</key>
	<false/>
	<!-- The launch screen: the app's colour and image from its asset catalog,
	     shown until the first frame. -->
	<key>UILaunchScreen</key>
	<dict>
		<key>UIColorName</key>
		<string>LaunchBackground</string>
		<key>UIImageName</key>
		<string>LaunchImage</string>
		<key>UIImageRespectsSafeAreaInsets</key>
		<false/>
	</dict>
	<key>UIRequiredDeviceCapabilities</key>
	<array>
		<string>arm64</string>
	</array>${orientations}
</dict>
</plist>
`
}

/** The xcconfig value of a string: one line, and no `//`, which starts a comment. */
function xcconfigValue(value) {
  return String(value).replace(/[\r\n]+/g, ' ').replace(/\/\//g, '/ /').trim()
}

export function xcconfig(config, { team } = {}) {
  const lines = [
    '// Written by screenkit prebuild from package.json "screenkit"; rewritten on every',
    '// prebuild, so change the app there. A target setting in Xcode wins over these.',
    `PRODUCT_BUNDLE_IDENTIFIER = ${xcconfigValue(config.appId)}`,
    `SCREENKIT_DISPLAY_NAME = ${xcconfigValue(config.name)}`,
    `MARKETING_VERSION = ${xcconfigValue(config.versionName)}`,
    `CURRENT_PROJECT_VERSION = ${config.versionCode}`,
  ]
  if (team) lines.push(`DEVELOPMENT_TEAM = ${xcconfigValue(team)}`)
  return lines.join('\n') + '\n'
}

function shellQuote(value) {
  return `'${String(value).replace(/'/g, `'\\''`)}'`
}

/**
 * Write or refresh the project. Without `clean`, an existing project and its
 * Info.plist and main.mm are left as they are (they may have been changed in
 * Xcode); the identity, the assets, the frameworks and the bundling settings
 * are always brought up to date.
 */
export function prebuild({ root, platform, config, clean = false, out = 'app.skpkg', team, log = console.log }) {
  platformInfo(platform)
  const paths = projectPaths(root, platform, config)
  if (clean) rmSync(paths.dir, { recursive: true, force: true })
  const fresh = !existsSync(join(paths.project, 'project.pbxproj'))
  mkdirSync(paths.sources, { recursive: true })

  if (fresh) {
    const generated = pbxproj({ platform, name: paths.name })
    mkdirSync(join(paths.project, 'xcshareddata/xcschemes'), { recursive: true })
    writeFileSync(join(paths.project, 'project.pbxproj'), generated.text)
    writeFileSync(join(paths.project, 'xcshareddata/xcschemes', `${paths.name}.xcscheme`),
                  scheme({ name: paths.name, targetId: generated.targetId }))
    writeFileSync(join(paths.sources, 'main.mm'), MAIN_MM)
    writeFileSync(join(paths.sources, 'Info.plist'), infoPlist(platform))
    writeFileSync(join(paths.dir, '.gitignore'), '# screenkit prebuild\nbuild/\nFrameworks/\n.xcode.env.local\nxcuserdata/\n')
    log(`[screenkit] ${platform}: wrote ${relative(root, paths.project) || paths.project}`)
  }
  writeIfChanged(join(paths.dir, 'ScreenKit.xcconfig'),
                 xcconfig(config, { team: team ?? config.platformConfig.teamId }))
  writeIfChanged(join(paths.dir, '.xcode.env'),
                 '# Read by the "Bundle ScreenKit app" build phase. Paths are relative to this folder.\n' +
                 'export SCREENKIT_APP_ROOT=..\n' +
                 `export SCREENKIT_PACKAGE=${shellQuote(relative(paths.dir, resolve(root, out)))}\n`)
  writeIfChanged(join(paths.dir, '.xcode.env.local'),
                 '# This machine\'s node and ScreenKit CLI, for the bundling phase. Written by screenkit prebuild.\n' +
                 `export NODE_BINARY=${shellQuote(process.execPath)}\n` +
                 `export SCREENKIT_CLI=${shellQuote(CLI_BIN)}\n`)

  // The assets are rewritten in a scratch catalog and swapped in only if they
  // differ, so Xcode does not recompile an unchanged catalog on every run.
  const assets = join(paths.sources, 'Assets.xcassets')
  const scratch = join(paths.dir, 'build', 'Assets.xcassets')
  rmSync(scratch, { recursive: true, force: true })
  appleAssets(config, platform, scratch)
  if (!sameTree(scratch, assets)) {
    rmSync(assets, { recursive: true, force: true })
    cpSync(scratch, assets, { recursive: true })
  }
  rmSync(scratch, { recursive: true, force: true })

  ensureFrameworks({ platform, out: paths.frameworks, log })
  addToGitignore(root, platform)
  return { ...paths, fresh }
}

function writeIfChanged(path, text) {
  if (existsSync(path) && readFileSync(path, 'utf8') === text) return
  writeFileSync(path, text)
}

function sameTree(a, b) {
  if (!existsSync(b)) return false
  const list = (dir) => readdirSync(dir, { recursive: true }).map(String).sort()
  const files = list(a)
  if (JSON.stringify(files) !== JSON.stringify(list(b))) return false
  return files.every((f) => {
    const pa = join(a, f)
    if (statSync(pa).isDirectory()) return true
    return readFileSync(pa).equals(readFileSync(join(b, f)))
  })
}

/** Expo's way: a generated native folder is not source, so the app's .gitignore names it. */
export function addToGitignore(root, platform) {
  const file = join(root, '.gitignore')
  const line = `/${platform}`
  const text = existsSync(file) ? readFileSync(file, 'utf8') : ''
  if (text.split(/\r?\n/).some((l) => l.trim() === line || l.trim() === `${platform}/` || l.trim() === `/${platform}/`)) return
  writeFileSync(file, text + (text && !text.endsWith('\n') ? '\n' : '') +
                `\n# screenkit prebuild ${platform} (regenerate with screenkit prebuild ${platform} --clean)\n${line}\n`)
}

// ---- simulators and devices -----------------------------------------------------

/** The simulators and devices of one platform: { id, name, kind, state, os }. */
export function listDestinations(platform, { simulators = simctlDevices(), devices = devicectlDevices() } = {}) {
  const info = platformInfo(platform)
  const out = []
  for (const [runtime, list] of Object.entries(simulators)) {
    const m = new RegExp(`SimRuntime\\.${info.system}-([\\d-]+)$`).exec(runtime)
    if (!m) continue
    const os = m[1].replace(/-/g, '.')
    for (const d of list) {
      if (d.isAvailable === false) continue
      out.push({ id: d.udid, name: d.name, kind: 'simulator', state: d.state, os })
    }
  }
  for (const d of devices) {
    const hw = d.hardwareProperties || {}
    if (hw.platform !== info.system) continue
    out.push({
      id: hw.udid || d.identifier, coreDeviceId: d.identifier, name: d.deviceProperties?.name || hw.marketingName || d.identifier,
      kind: 'device', state: d.connectionProperties?.tunnelState || d.connectionProperties?.pairingState || 'unknown',
      os: d.deviceProperties?.osVersionNumber || '',
    })
  }
  // Devices first, then simulators by newest OS, booted first.
  const version = (v) => v.split('.').map(Number).reduce((a, n, i) => a + n / 1000 ** i, 0)
  return out.sort((a, b) => (a.kind === b.kind ? 0 : a.kind === 'device' ? -1 : 1) ||
                            version(b.os) - version(a.os) ||
                            (b.state === 'Booted') - (a.state === 'Booted'))
}

/**
 * The destination `--device <query>` names (by id, then name exactly, then a
 * case-insensitive prefix), or without a query: a booted simulator, else the
 * newest simulator.
 */
export function pickDestination(destinations, query) {
  if (query) {
    const lower = query.toLowerCase()
    return destinations.find((d) => d.id === query || d.coreDeviceId === query) ??
      destinations.find((d) => d.name === query) ??
      destinations.find((d) => d.name.toLowerCase().startsWith(lower))
  }
  const simulators = destinations.filter((d) => d.kind === 'simulator')
  return simulators.find((d) => d.state === 'Booted') ?? simulators[0]
}

export function formatDestinations(platform, destinations) {
  if (!destinations.length) return `[screenkit] no ${platformInfo(platform).system} simulators or devices`
  return destinations.map((d) => `  ${d.kind === 'device' ? 'device   ' : 'simulator'}  ${d.name}` +
                          `${d.os ? ` (${platformInfo(platform).system} ${d.os})` : ''}  ${d.id}` +
                          `${d.state === 'Booted' ? '  booted' : ''}`).join('\n')
}

function simctlDevices() {
  const out = run('xcrun', ['simctl', 'list', 'devices', 'available', '--json'], 'listing simulators', { quiet: true })
  return JSON.parse(out).devices || {}
}

function devicectlDevices() {
  const file = join(REPO_ROOT, 'runtime', 'build', `devicectl-${process.pid}.json`)
  mkdirSync(join(file, '..'), { recursive: true })
  const r = spawnSync('xcrun', ['devicectl', 'list', 'devices', '--quiet', '--json-output', file], { stdio: 'pipe' })
  try {
    if (r.status !== 0 || !existsSync(file)) return []
    return JSON.parse(readFileSync(file, 'utf8')).result?.devices || []
  } catch {
    return []
  } finally {
    rmSync(file, { force: true })
  }
}

// ---- xcodebuild -----------------------------------------------------------------

/** The arguments every xcodebuild of the project shares. */
export function xcodebuildArgs({ paths, configuration, destination, team, signing, provisioning = false }) {
  const args = ['-project', paths.project, '-scheme', paths.name, '-configuration', configuration,
                '-derivedDataPath', paths.derivedData, '-destination', destination, 'SKIP_BUNDLING=1',
                'COMPILER_INDEX_STORE_ENABLE=NO']
  if (team) args.push(`DEVELOPMENT_TEAM=${team}`)
  if (signing?.identity) {
    args.push('CODE_SIGN_STYLE=Manual', `CODE_SIGN_IDENTITY=${signing.identity}`)
    if (signing.profileName) args.push(`PROVISIONING_PROFILE_SPECIFIER=${signing.profileName}`)
  } else if (provisioning) {
    // Automatic signing for a device may need a profile made or renewed.
    args.push('-allowProvisioningUpdates')
  }
  return args
}

/** Build the app for a simulator or device; returns the .app. */
export function buildApp({ platform, paths, configuration, destination, device, team, signing, log = console.log }) {
  const info = platformInfo(platform)
  const dest = destination
    ? `id=${destination.id}`
    : `generic/platform=${device ? info.system : info.simulatorPlatform}`
  log(`[screenkit] xcodebuild ${paths.name} (${configuration}, ${destination ? destination.name : dest})`)
  // The simulator runs anything signed ad hoc: no team, no profile.
  const args = xcodebuildArgs({ paths, configuration, destination: dest, team, signing, provisioning: device })
  run('xcodebuild', [...args, 'build'], `building ${paths.name}`, { quiet: !process.env.SCREENKIT_VERBOSE, xcode: true })
  const app = join(paths.derivedData, 'Build/Products', `${configuration}-${info.sdk[device ? 1 : 0]}`, `${paths.name}.app`)
  if (!existsSync(app)) throw new CliError(`xcodebuild finished but ${app} is not there`)
  return app
}

/** The ExportOptions.plist of an export: the method, and the team and signing it uses. */
export function exportOptions({ method, team, appId, signing }) {
  const entries = [['method', method], ['destination', 'export']]
  if (team) entries.push(['teamID', team])
  if (signing?.identity) {
    entries.push(['signingStyle', 'manual'], ['signingCertificate', signing.identity])
  } else {
    entries.push(['signingStyle', 'automatic'])
  }
  const escape = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
  let body = entries.map(([k, v]) => `\t<key>${k}</key>\n\t<string>${escape(v)}</string>`).join('\n')
  if (signing?.identity && signing.profileName) {
    body += `\n\t<key>provisioningProfiles</key>\n\t<dict>\n\t\t<key>${escape(appId)}</key>\n\t\t<string>${escape(signing.profileName)}</string>\n\t</dict>`
  }
  return `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
${body}
</dict>
</plist>
`
}

export const EXPORT_METHODS = ['app-store-connect', 'release-testing', 'debugging', 'enterprise']

/** xcodebuild archive, then -exportArchive: the .xcarchive and the .ipa. */
export function archiveAndExport({ platform, paths, config, outDir, method, team, signing, log = console.log }) {
  const info = platformInfo(platform)
  mkdirSync(outDir, { recursive: true })
  const archive = join(outDir, `${paths.name}.xcarchive`)
  rmSync(archive, { recursive: true, force: true })
  log(`[screenkit] xcodebuild archive ${paths.name} (Release, ${info.system})`)
  const args = xcodebuildArgs({ paths, configuration: 'Release', destination: `generic/platform=${info.system}`, team, signing,
                               provisioning: true })
  run('xcodebuild', [...args, '-archivePath', archive, 'archive'], `archiving ${paths.name}`,
      { quiet: !process.env.SCREENKIT_VERBOSE, xcode: true })
  log(`[screenkit] archive: ${archive}`)

  const options = join(paths.derivedData, 'ExportOptions.plist')
  mkdirSync(paths.derivedData, { recursive: true })
  writeFileSync(options, exportOptions({ method, team, appId: config.appId, signing }))
  const exported = join(paths.derivedData, 'export')
  rmSync(exported, { recursive: true, force: true })
  log(`[screenkit] xcodebuild -exportArchive (${method})`)
  run('xcodebuild', ['-exportArchive', '-archivePath', archive, '-exportPath', exported, '-exportOptionsPlist', options,
                     ...(signing?.identity ? [] : ['-allowProvisioningUpdates'])],
      `exporting ${paths.name} (${method})`, { quiet: !process.env.SCREENKIT_VERBOSE, xcode: true })
  const made = readdirSync(exported).find((f) => f.endsWith('.ipa'))
  if (!made) throw new CliError(`the export finished but there is no .ipa in ${exported}`)
  const ipa = join(outDir, `${config.appId}-${config.versionName}.ipa`)
  rmSync(ipa, { force: true })
  cpSync(join(exported, made), ipa)
  log(`[screenkit] ipa: ${ipa}`)
  return { archive, ipa }
}

/** The name inside a .mobileprovision, which is what xcodebuild's specifier and export options take. */
export function profileName(file) {
  const plist = run('security', ['cms', '-D', '-i', file], `reading ${file}`, { quiet: true })
  const m = /<key>Name<\/key>\s*<string>([^<]*)<\/string>/.exec(plist)
  if (!m) throw new CliError(`${file} has no Name: is it a provisioning profile?`)
  return m[1].replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>')
}

// ---------------------------------------------------------------------------------

export function run(command, args, what, options = {}) {
  const { xcode, quiet, ...spawnOptions } = options
  const r = spawnSync(command, args, { stdio: quiet ? 'pipe' : 'inherit', encoding: 'utf8', maxBuffer: 256 * 1024 * 1024, ...spawnOptions })
  if (r.error) throw new CliError(`${what}: ${r.error.message}`)
  if (r.status !== 0) {
    let detail = ''
    if (quiet) {
      const text = (r.stderr || '') + (r.stdout || '')
      // xcodebuild buries the cause in a long log: its error lines first.
      const errors = xcode ? text.split('\n').filter((l) => /\berror\b|BUILD FAILED|ARCHIVE FAILED|EXPORT FAILED/i.test(l)) : []
      detail = ':\n' + (errors.length ? errors.slice(-40).join('\n') : text.slice(-4000)) +
        (xcode ? '\n(SCREENKIT_VERBOSE=1 shows the whole xcodebuild log)' : '')
    }
    throw new CliError(`${what} failed (status ${r.status})${detail}`)
  }
  return r.stdout || ''
}
