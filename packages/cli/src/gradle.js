// The Gradle project for Android, the way Expo does it -- the Android half of
// src/xcode.js: generated from the app's package.json by `screenkit prebuild
// android`, disposable (gitignored, rebuilt with --clean), and what `screenkit
// open`, `run` and `build android` drive.
//
//   <app>/android/
//     settings.gradle, build.gradle, gradle.properties, gradlew   written once
//     app/build.gradle, app/src/main/AndroidManifest.xml          written once; edit freely
//     app/src/screenkit/res/       rewritten on every prebuild (icon, banner, splash)
//     screenkit.properties         rewritten on every prebuild (id, name, version)
//     app/libs/*.aar               rewritten when the runtime changes
//     local.properties             this machine's SDK, node and ScreenKit CLI
//
// The runtime is not compiled by the app's project. The runtime's own Gradle
// build makes it an AAR (runtime/android/screenkit) for the ABIs asked for, and
// the project links that with the prebuilt Hermes and SDL AARs. A task in the
// project runs `screenkit build` and puts app.skpkg in its assets, so Run in
// Android Studio ships the current JavaScript; `screenkit run` and `build`
// build the package first and skip it (-Pscreenkit.skipBundling).

import { spawn, spawnSync } from 'node:child_process'
import { chmodSync, copyFileSync, cpSync, existsSync, mkdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { dirname, join, relative, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

import { ABI_TARGETS, findSdk } from './android.js'
import { androidResources } from './assets/generate.js'
import { CliError } from './errors.js'
import { REPO_ROOT } from './hermesc.js'
import { addToGitignore, projectName, run } from './xcode.js'

const CLI_BIN = fileURLToPath(new URL('../bin/screenkit.js', import.meta.url))
const ACTIVITY = 'dev.screenkit.host.ScreenKitActivity'

export function gradlePaths(root) {
  const dir = join(root, 'android')
  return { dir, app: join(dir, 'app'), libs: join(dir, 'app/libs'), res: join(dir, 'app/src/screenkit/res') }
}

// ---- the runtime as an AAR ------------------------------------------------------

function which(program) {
  const r = spawnSync('sh', ['-c', `command -v ${program}`], { encoding: 'utf8' })
  return r.status === 0 ? r.stdout.trim() : null
}

/** The prebuilt AARs the project links beside ScreenKit's, from the prebuilts cache. */
export function prebuiltAars(manifest = JSON.parse(readFileSync(join(REPO_ROOT, 'tools/prebuilts/manifest.json'), 'utf8')),
                             prebuilts = process.env.SCREENKIT_PREBUILTS || join(process.env.HOME || '', '.screenkit/prebuilts')) {
  const cache = (dep) => join(prebuilts, dep, manifest[dep].version, 'android')
  return {
    hermes: join(cache('hermes'), manifest.hermes.android.asset),
    SDL3: join(cache('sdl3'), manifest.sdl3.android.aar),
    SDL3_ttf: join(cache('sdl3_ttf'), manifest.sdl3_ttf.android.aar),
  }
}

/**
 * ScreenKit's AAR for these ABIs, built by the runtime's Gradle project (a
 * no-op when nothing changed), copied with Hermes' and SDL's into `libs`
 * unless they are already the ones there.
 */
export function ensureAars({ abis, libs, log = console.log }) {
  const project = join(REPO_ROOT, 'runtime/android')
  if (!existsSync(join(project, 'screenkit/build.gradle'))) {
    throw new CliError(`no Android runtime project at ${project}: this installation does not include the runtime`)
  }
  const sdk = findSdk()
  const cmake = which('cmake')
  if (!cmake) throw new CliError('cmake is not on PATH (the runtime needs CMake 3.24+)')
  if (!which('ninja')) throw new CliError('ninja is not on PATH')
  for (const dep of ['hermes', 'sdl3', 'sdl3_ttf']) {
    const r = spawnSync(process.execPath, [join(REPO_ROOT, 'tools/prebuilts/fetch.mjs'), '--dep', dep,
                                           ...abis.map((abi) => ABI_TARGETS[abi])], { encoding: 'utf8' })
    if (r.status !== 0) throw new CliError(`fetching the ${dep} prebuilts failed:\n${r.stderr || r.stdout}`)
  }
  writeFileSync(join(project, 'local.properties'), `sdk.dir=${sdk}\ncmake.dir=${dirname(dirname(cmake))}\n`)
  log(`[screenkit] android: building the ScreenKit AAR for ${abis.join(', ')}`)
  run(join(project, 'gradlew'), ['--quiet', ':screenkit:assembleRelease', `-Pscreenkit.abis=${abis.join(',')}`],
      'building the ScreenKit AAR', { cwd: project, quiet: !process.env.SCREENKIT_VERBOSE })
  const aar = join(project, 'screenkit/build/outputs/aar/screenkit-release.aar')
  if (!existsSync(aar)) throw new CliError(`gradle finished but ${aar} is not there`)

  const files = { screenkit: aar, ...prebuiltAars() }
  const stampFile = join(libs, '.screenkit-stamp.json')
  const stamp = JSON.stringify(Object.entries(files).map(([k, f]) => [k, statSync(f).size, statSync(f).mtimeMs]))
  if (existsSync(stampFile) && readFileSync(stampFile, 'utf8') === stamp &&
      Object.keys(files).every((k) => existsSync(join(libs, `${k}.aar`)))) {
    return { changed: false }
  }
  mkdirSync(libs, { recursive: true })
  for (const [name, file] of Object.entries(files)) copyFileSync(file, join(libs, `${name}.aar`))
  writeFileSync(stampFile, stamp)
  log(`[screenkit] android: AARs in ${libs}`)
  return { changed: true }
}

// ---- the project ---------------------------------------------------------------

export function settingsGradle(name) {
  return `// Written by screenkit prebuild android.
pluginManagement {
    repositories {
        google()
        mavenCentral()
        gradlePluginPortal()
    }
}

dependencyResolutionManagement {
    repositories {
        google()
        mavenCentral()
    }
}

rootProject.name = '${name}'
include ':app'
`
}

export const ROOT_BUILD_GRADLE = `// Written by screenkit prebuild android: the Android Gradle Plugin the ScreenKit
// runtime is built with.
plugins {
    id 'com.android.application' version '8.13.2' apply false
}
`

export const GRADLE_PROPERTIES = `org.gradle.jvmargs=-Xmx2g -Dfile.encoding=UTF-8
# Media3 ExoPlayer, which plays <video>, is AndroidX.
android.useAndroidX=true
android.nonTransitiveRClass=true
`

export const APP_BUILD_GRADLE = `// The app, from screenkit prebuild android. Its identity is screenkit.properties
// (rewritten from package.json on every prebuild); the runtime is the ScreenKit
// AAR in libs/, with the prebuilt Hermes and SDL AARs beside it. Change
// anything else here: prebuild leaves this file alone until --clean.
plugins {
    id 'com.android.application'
}

def screenkit = new Properties()
rootProject.file('screenkit.properties').withInputStream { screenkit.load(it) }
def local = new Properties()
if (rootProject.file('local.properties').exists()) rootProject.file('local.properties').withInputStream { local.load(it) }

// Release signing: -Pscreenkit.keystore=<path> -Pscreenkit.keyAlias=<alias>, the
// passwords from SCREENKIT_KEYSTORE_PASSWORD and SCREENKIT_KEY_PASSWORD.
def keystore = providers.gradleProperty('screenkit.keystore').getOrNull()
def keyAlias = providers.gradleProperty('screenkit.keyAlias').getOrNull()

android {
    namespace = screenkit.getProperty('applicationId')
    compileSdk = 35

    defaultConfig {
        applicationId = screenkit.getProperty('applicationId')
        minSdk = 24
        targetSdk = 35
        versionCode = screenkit.getProperty('versionCode').toInteger()
        versionName = screenkit.getProperty('versionName')
        manifestPlaceholders = [appLabel: screenkit.getProperty('appName')]
    }

    sourceSets {
        main { res.srcDirs += 'src/screenkit/res' }
    }

    compileOptions {
        sourceCompatibility = JavaVersion.VERSION_11
        targetCompatibility = JavaVersion.VERSION_11
    }

    signingConfigs {
        if (keystore) {
            release {
                storeFile = file(keystore)
                storePassword = System.getenv('SCREENKIT_KEYSTORE_PASSWORD')
                keyAlias = keyAlias
                keyPassword = System.getenv('SCREENKIT_KEY_PASSWORD') ?: System.getenv('SCREENKIT_KEYSTORE_PASSWORD')
            }
        }
    }

    buildTypes {
        release {
            minifyEnabled = true
            proguardFiles getDefaultProguardFile('proguard-android-optimize.txt')
            if (keystore) signingConfig = signingConfigs.release
        }
    }

    packaging {
        jniLibs {
            // The ScreenKit AAR carries the libraries libscreenkit.so loads, and
            // the Hermes and SDL AARs carry them too: either copy is the same.
            pickFirsts.addAll(['**/libc++_shared.so', '**/libhermesvm.so', '**/libfbjni.so',
                               '**/libSDL3.so', '**/libSDL3_ttf.so', '**/libjsi.so'])
        }
    }

    androidResources {
        // Every file of the app's package, including names that start with '.' or '_'.
        ignoreAssetsPattern = '!.svn:!.git:!.ds_store:!*.scc:!CVS:!thumbs.db:!picasa.ini:!*~'
    }
}

dependencies {
    implementation fileTree(dir: 'libs', include: ['*.aar'])
    implementation 'com.facebook.fbjni:fbjni:0.7.0'
    implementation 'com.facebook.soloader:nativeloader:0.10.5'
    implementation 'com.squareup.okhttp3:okhttp:4.12.0'
    implementation 'androidx.media3:media3-exoplayer:1.9.4'
    implementation 'androidx.media3:media3-exoplayer-hls:1.9.4'
    implementation 'androidx.media3:media3-exoplayer-dash:1.9.4'
}

// The app's package in assets/screenkit/app.skpkg, where the runtime looks for
// it: built by screenkit build first (as Expo bundles its JavaScript), unless
// -Pscreenkit.skipBundling says it already is.
abstract class ScreenkitBundle extends DefaultTask {
    @Input abstract Property<String> getAppRoot()
    @Input abstract Property<String> getPackageDir()
    @Input abstract Property<Boolean> getSkip()
    @Input abstract Property<String> getNode()
    @Optional @Input abstract Property<String> getCli()
    @OutputDirectory abstract DirectoryProperty getOutputDir()
    @javax.inject.Inject abstract ExecOperations getExec()
    @javax.inject.Inject abstract FileSystemOperations getFiles()

    @TaskAction
    void bundle() {
        if (!skip.get()) {
            if (!cli.isPresent()) throw new GradleException('local.properties has no screenkit.cli: run screenkit prebuild android')
            exec.exec { commandLine node.get(), cli.get(), 'build', '--root', appRoot.get() }
        }
        def pkg = new File(packageDir.get())
        if (!new File(pkg, 'manifest.json').isFile()) throw new GradleException("no package at \${pkg}: run screenkit build")
        def dest = new File(outputDir.get().asFile, 'screenkit/app.skpkg')
        files.delete { delete dest }
        files.copy { from pkg; into dest }
    }
}

def screenkitBundle = tasks.register('screenkitBundle', ScreenkitBundle) {
    def appRoot = rootProject.file(screenkit.getProperty('appRoot'))
    getAppRoot().set(appRoot.path)
    packageDir = new File(appRoot, screenkit.getProperty('package')).path
    skip = providers.gradleProperty('screenkit.skipBundling').isPresent()
    node = local.getProperty('screenkit.node', 'node')
    if (local.getProperty('screenkit.cli')) cli = local.getProperty('screenkit.cli')
    outputDir = layout.buildDirectory.dir('generated/screenkit/assets')
    outputs.upToDateWhen { false }
}

androidComponents {
    onVariants(selector().all()) { variant ->
        variant.sources.assets?.addGeneratedSourceDirectory(screenkitBundle, { it.outputDir })
    }
}
`

export const MANIFEST = `<?xml version="1.0" encoding="utf-8"?>
<!--
  Written by screenkit prebuild android; prebuild leaves it alone until --clean.
  One fullscreen, landscape activity, in the launcher and the Leanback (TV)
  launcher. The activity is the ScreenKit runtime's.
-->
<manifest xmlns:android="http://schemas.android.com/apk/res/android">

    <uses-feature android:name="android.software.leanback" android:required="false" />
    <uses-feature android:name="android.hardware.touchscreen" android:required="false" />
    <uses-feature android:name="android.hardware.gamepad" android:required="false" />

    <application
        android:allowBackup="false"
        android:banner="@drawable/banner"
        android:hardwareAccelerated="true"
        android:icon="@drawable/icon"
        android:label="\${appLabel}"
        android:usesCleartextTraffic="true"
        android:theme="@style/ScreenKit.Theme">

        <activity
            android:name="${ACTIVITY}"
            android:alwaysRetainTaskState="true"
            android:configChanges="layoutDirection|locale|grammaticalGender|fontScale|fontWeightAdjustment|orientation|uiMode|screenLayout|screenSize|smallestScreenSize|density|colorMode|touchscreen|keyboard|keyboardHidden|navigation"
            android:exported="true"
            android:label="\${appLabel}"
            android:launchMode="singleInstance"
            android:preferMinimalPostProcessing="true"
            android:screenOrientation="landscape">
            <intent-filter>
                <action android:name="android.intent.action.MAIN" />
                <category android:name="android.intent.category.LAUNCHER" />
                <category android:name="android.intent.category.LEANBACK_LAUNCHER" />
            </intent-filter>
        </activity>
    </application>
</manifest>
`

/** A .properties value: backslashes, and the characters that would end or split it, escaped. */
function propertyValue(value) {
  return String(value).replace(/\\/g, '\\\\').replace(/\r?\n/g, ' ').replace(/^\s+/, '').replace(/[=:#!]/g, (c) => '\\' + c)
}

export function screenkitProperties(config, { appRoot, pkg }) {
  return [
    '# Written by screenkit prebuild android from package.json "screenkit"; rewritten on every',
    '# prebuild, so change the app there.',
    `applicationId=${propertyValue(config.appId)}`,
    `appName=${propertyValue(config.name)}`,
    `versionName=${propertyValue(config.versionName)}`,
    `versionCode=${config.versionCode}`,
    `appRoot=${propertyValue(appRoot)}`,
    `package=${propertyValue(pkg)}`,
  ].join('\n') + '\n'
}

function writeIfChanged(path, text) {
  if (existsSync(path) && readFileSync(path, 'utf8') === text) return
  mkdirSync(dirname(path), { recursive: true })
  writeFileSync(path, text)
}

/**
 * Write or refresh the project. Without `clean`, the Gradle files and the
 * manifest are left as they are; the identity, the images, the AARs and the
 * machine's paths are always brought up to date.
 */
export function prebuildAndroid({ root, config, abis, clean = false, out = 'app.skpkg', log = console.log }) {
  const paths = gradlePaths(root)
  if (clean) rmSync(paths.dir, { recursive: true, force: true })
  const fresh = !existsSync(join(paths.app, 'build.gradle'))
  if (fresh) {
    const runtime = join(REPO_ROOT, 'runtime/android')
    mkdirSync(join(paths.app, 'src/main'), { recursive: true })
    writeFileSync(join(paths.dir, 'settings.gradle'), settingsGradle(projectName(config)))
    writeFileSync(join(paths.dir, 'build.gradle'), ROOT_BUILD_GRADLE)
    writeFileSync(join(paths.dir, 'gradle.properties'), GRADLE_PROPERTIES)
    writeFileSync(join(paths.app, 'build.gradle'), APP_BUILD_GRADLE)
    writeFileSync(join(paths.app, 'src/main/AndroidManifest.xml'), MANIFEST)
    cpSync(join(runtime, 'gradle/wrapper'), join(paths.dir, 'gradle/wrapper'), { recursive: true })
    copyFileSync(join(runtime, 'gradlew'), join(paths.dir, 'gradlew'))
    chmodSync(join(paths.dir, 'gradlew'), 0o755)
    writeFileSync(join(paths.dir, '.gitignore'), '# screenkit prebuild\n.gradle/\nbuild/\napp/build/\napp/libs/\nlocal.properties\n')
    log(`[screenkit] android: wrote ${relative(root, paths.dir) || paths.dir}`)
  }
  writeIfChanged(join(paths.dir, 'screenkit.properties'),
                 screenkitProperties(config, { appRoot: '..', pkg: relative(root, resolve(root, out)) || out }))
  writeIfChanged(join(paths.dir, 'local.properties'),
                 `sdk.dir=${propertyValue(findSdk())}\n` +
                 `screenkit.node=${propertyValue(process.execPath)}\nscreenkit.cli=${propertyValue(CLI_BIN)}\n`)

  // Images: generated aside and swapped in only when they differ, so Gradle
  // does not re-merge unchanged resources.
  const scratch = join(paths.dir, 'build/screenkit-res')
  rmSync(scratch, { recursive: true, force: true })
  androidResources(config, scratch)
  if (!sameTree(scratch, paths.res)) {
    rmSync(paths.res, { recursive: true, force: true })
    mkdirSync(dirname(paths.res), { recursive: true })
    cpSync(scratch, paths.res, { recursive: true })
  }
  rmSync(scratch, { recursive: true, force: true })

  ensureAars({ abis, libs: paths.libs, log })
  addToGitignore(root, 'android')
  return { ...paths, fresh }
}

function sameTree(a, b) {
  if (!existsSync(b)) return false
  const list = (dir) => spawnSync('find', [dir, '-type', 'f'], { encoding: 'utf8' }).stdout.split('\n')
    .filter(Boolean).map((f) => relative(dir, f)).sort()
  const files = list(a)
  if (JSON.stringify(files) !== JSON.stringify(list(b))) return false
  return files.every((f) => readFileSync(join(a, f)).equals(readFileSync(join(b, f))))
}

// ---- gradle ----------------------------------------------------------------------

/** The task for a build: APK or App Bundle, debug or release. */
export function appTask({ release = false, aab = false }) {
  return `:app:${aab ? 'bundle' : 'assemble'}${release ? 'Release' : 'Debug'}`
}

export function appOutput(paths, { release = false, aab = false, signed = true }) {
  const variant = release ? 'release' : 'debug'
  if (aab) return join(paths.app, 'build/outputs/bundle', variant, `app-${variant}.aab`)
  return join(paths.app, 'build/outputs/apk', variant, release && !signed ? 'app-release-unsigned.apk' : `app-${variant}.apk`)
}

export function gradleArgs({ release, aab, keystore, keyAlias }) {
  const args = ['--quiet', appTask({ release, aab }), '-Pscreenkit.skipBundling']
  if (keystore) args.push(`-Pscreenkit.keystore=${keystore}`, `-Pscreenkit.keyAlias=${keyAlias}`)
  return args
}

export function buildAndroidApp({ paths, release = false, aab = false, keystore, keyAlias, log = console.log }) {
  log(`[screenkit] android: gradle ${appTask({ release, aab })}`)
  run(join(paths.dir, 'gradlew'), gradleArgs({ release, aab, keystore, keyAlias }), `gradle ${appTask({ release, aab })}`,
      { cwd: paths.dir, quiet: !process.env.SCREENKIT_VERBOSE })
  const built = appOutput(paths, { release, aab, signed: !!keystore })
  if (!existsSync(built)) throw new CliError(`gradle finished but ${built} is not there`)
  return built
}

// ---- devices and emulators -------------------------------------------------------

export function adbPath(sdk = findSdk()) {
  return join(sdk, 'platform-tools/adb')
}

/** `adb devices -l` -> [{ id, name, kind, state }]. */
export function parseAdbDevices(text) {
  const out = []
  for (const line of text.split('\n').slice(1)) {
    const m = /^(\S+)\s+(device|offline|unauthorized)\b(.*)$/.exec(line.trim())
    if (!m) continue
    const model = /model:(\S+)/.exec(m[3])?.[1]?.replace(/_/g, ' ')
    out.push({ id: m[1], name: model || m[1], kind: m[1].startsWith('emulator-') ? 'emulator' : 'device', state: m[2] })
  }
  return out
}

/** Connected devices and running emulators, then the emulators (AVDs) not running. */
export function listAndroidDestinations({ sdk = findSdk(), adb = spawnSync(adbPath(sdk), ['devices', '-l'], { encoding: 'utf8' }).stdout || '',
                                          avds = listAvds(sdk), runningAvd = (id) => avdNameOf(sdk, id) } = {}) {
  const connected = parseAdbDevices(adb)
  for (const d of connected) {
    if (d.kind === 'emulator') d.avd = runningAvd(d.id)
    if (d.avd) d.name = d.avd
  }
  const running = new Set(connected.map((d) => d.avd).filter(Boolean))
  return [...connected, ...avds.filter((a) => !running.has(a)).map((a) => ({ id: a, name: a, kind: 'emulator', state: 'off', avd: a }))]
}

function listAvds(sdk) {
  const r = spawnSync(join(sdk, 'emulator/emulator'), ['-list-avds'], { encoding: 'utf8' })
  return (r.stdout || '').split('\n').map((s) => s.trim()).filter((s) => s && !s.startsWith('INFO'))
}

function avdNameOf(sdk, serial) {
  const r = spawnSync(adbPath(sdk), ['-s', serial, 'emu', 'avd', 'name'], { encoding: 'utf8', timeout: 5000 })
  return (r.stdout || '').split('\n')[0].trim() || undefined
}

/** `--device <query>`: by serial or AVD name, then name, then prefix; else the first one ready, else the first AVD. */
export function pickAndroidDestination(destinations, query) {
  if (query) {
    const lower = query.toLowerCase()
    return destinations.find((d) => d.id === query || d.avd === query) ??
      destinations.find((d) => d.name === query) ??
      destinations.find((d) => d.name.toLowerCase().startsWith(lower))
  }
  return destinations.find((d) => d.state === 'device') ?? destinations.find((d) => d.state === 'off')
}

export function formatAndroidDestinations(destinations) {
  if (!destinations.length) return '[screenkit] no Android devices or emulators (adb devices, emulator -list-avds)'
  return destinations.map((d) => `  ${d.kind === 'device' ? 'device  ' : 'emulator'}  ${d.name}  ${d.id}` +
                          `${d.state === 'off' ? '  (not running)' : d.state !== 'device' ? `  (${d.state})` : ''}`).join('\n')
}

/** Start an AVD and wait until Android has booted; returns its serial. */
export async function bootAvd(avd, { sdk = findSdk(), log = console.log, timeoutMs = 180000 } = {}) {
  const adb = adbPath(sdk)
  const before = new Set(parseAdbDevices(spawnSync(adb, ['devices'], { encoding: 'utf8' }).stdout || '').map((d) => d.id))
  log(`[screenkit] starting the emulator ${avd}`)
  const child = spawn(join(sdk, 'emulator/emulator'), ['-avd', avd], { detached: true, stdio: 'ignore' })
  child.unref()
  const deadline = Date.now() + timeoutMs
  while (Date.now() < deadline) {
    await new Promise((r) => setTimeout(r, 2000))
    const now = parseAdbDevices(spawnSync(adb, ['devices'], { encoding: 'utf8' }).stdout || '')
    const serial = now.find((d) => !before.has(d.id) && d.kind === 'emulator' && d.state === 'device')?.id
    if (!serial) continue
    const booted = spawnSync(adb, ['-s', serial, 'shell', 'getprop', 'sys.boot_completed'], { encoding: 'utf8' })
    if ((booted.stdout || '').trim() === '1') return serial
  }
  throw new CliError(`the emulator ${avd} did not boot within ${timeoutMs / 1000} s`)
}

/** The device's ABI, which the run builds for alone. */
export function deviceAbi(serial, sdk = findSdk()) {
  const r = spawnSync(adbPath(sdk), ['-s', serial, 'shell', 'getprop', 'ro.product.cpu.abi'], { encoding: 'utf8' })
  return (r.stdout || '').trim()
}

export { ACTIVITY }
