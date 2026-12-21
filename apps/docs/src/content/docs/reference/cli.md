---
title: The screenkit CLI
description: init, dev, build, run, prebuild, open, doctor and bundle -- each working through the bundler the app already uses.
---

```sh
screenkit init          # add ScreenKit to an existing app
screenkit dev           # the app's dev server, live in a ScreenKit window
screenkit build         # the app's bundler + its ScreenKit config -> app.skpkg
screenkit run <platform> # build, then run it: a ScreenKit window (macos), a simulator or device (tvos, ios)
screenkit prebuild tvos # the app's Xcode project, generated from package.json (tvos, ios)
screenkit open tvos     # that project in Xcode
screenkit doctor        # check everything the others need
screenkit bundle        # pack a finished build into a .skpkg
```

Every command except `bundle` starts by **detecting the bundler the project already uses**. It
looks, in order, at a config file in the app's root (`vite.config.*`, `webpack.config.*`, or an
esbuild build script that the `build` npm script runs), then at `package.json` dependencies, then at
the `dev`/`build` scripts. Two bundlers at the same level is an error until `--bundler` picks one.
ScreenKit runs the bundler resolved from your app, never one of its own.

Today **Vite** (7 and 8) has an adapter. webpack and esbuild are detected and named, but not built
yet.

Exit status: `0` on success, `1` for a failure the command explains, `2` for a command line it
cannot run as written.

## screenkit init

```sh
screenkit init [--root <dir>] [--bundler <name>] [--force]
```

Writes the ScreenKit config for the detected bundler beside the app's own config. For Vite that is
`vite.screenkit.config.js` (`.mjs` in a package without `"type": "module"`, `.ts` beside a
TypeScript config):

```js
export default defineConfig(async (env) =>
  mergeConfig(
    { plugins: [screenkit()] },                // first: the Lightning fixes run before Blits' plugins
    await loadAppConfig(appConfig, env),       // your config, minus a browser legacy() preset
  ),
)
```

It also adds the `screenkit:dev`, `screenkit:build` and `screenkit:run` scripts and any missing
devDependencies (`@screenkit/cli`, `@screenkit/vite-plugin`, `@vitejs/plugin-legacy` on your Vite's
major, `terser`). It appends `dist-screenkit/`, `app.skpkg/` and `app.skpkg.js` to `.gitignore`
unless git already ignores them. Nothing that exists is changed; `--force` rewrites the config file
only.

## screenkit dev

```sh
screenkit dev [--size WxH] [--port <n>] [--no-window] [--host <path>] [--root <dir>]
```

Starts the app's `vite dev` with the ScreenKit config, listening on every interface, and opens
`screenkit-host --window --dev <url>`. Closing the window or pressing Ctrl+C stops both.

| What happens | How |
|---|---|
| First load | the window fetches the entry from `index.html` and runs the module graph through Vite's own `ModuleRunner` |
| An edit | Vite invalidates what changed; a module that accepts HMR is updated in place, anything else restarts the app in a fresh runtime in the same window |
| After a restart | only the modules Vite invalidated are sent again; the rest come from the window's cache |
| An error | drawn on screen and logged; the next save recovers |
| Server stopped | the window shows that it is waiting and retries every 2 s |
| ⌘R | reloads |

In dev the document's `location` is the dev server, so `fetch('/x')`, `new URL(src, location.href)`
and relative assets all reach it, as in a browser tab. `--no-window` starts only the server, for a
host on another device: `screenkit-host --window --dev http://<LAN address>:<port>/`.

## screenkit build

```sh
screenkit build [--root <dir>] [--bundler <name>] [--mode <mode>] [--out <package>]
```

Runs the app's bundler with its ScreenKit config (`vite build`, output in `dist-screenkit/`), then
[`bundle`](#screenkit-bundle). `--mode` defaults to `production`.

### The app's identity, icons, splash and engine

Every `screenkit build <platform>` reads the `screenkit` block of the app's `package.json`. A
platform's own block (`screenkit.android`, `screenkit.linux`, ...) overrides the shared fields for
that platform, and the command line overrides both.

```json
{
  "version": "1.0.0",
  "screenkit": {
    "appId": "com.example.sudoku",
    "name": "Sudoku",
    "icon": "resources/icon.png",
    "iconForeground": "resources/icon-foreground.png",
    "splash": "resources/splash.png",
    "backgroundColor": "#0f1420",
    "engine": { "linux": "spidermonkey", "android": "hermes" },
    "android": { "abis": ["arm64-v8a", "armeabi-v7a"] }
  }
}
```

| Field | Default | Meaning |
|---|---|---|
| `appId` | derived from `name` | what stores and devices know the app by: dotted segments, such as `com.example.sudoku` |
| `name` | `productName`, then `name` | the name under the icon |
| `icon` | the app's initial on `backgroundColor` | a square PNG, 1024x1024; every platform's sizes are made from it |
| `iconForeground` | `icon`, shrunk into the safe zone | the mark alone on transparency, for icons the system shapes (Android's adaptive icons) |
| `splash` | `icon`, centred on `backgroundColor` | a 2732x2732 PNG, centre-cropped to each screen; keep what matters in the middle |
| `tvBanner` | `icon` on `backgroundColor` | the 16:9 Android TV banner |
| `backgroundColor` | `#0b1020` | behind the icon and the splash |
| `engine` | `spidermonkey` | `spidermonkey` (bytecode ahead of time, then JIT on the device) or `hermes` (bytecode ahead of time, no JIT); one value for every platform, or one per platform |

Like `@capacitor/assets`, the build generates each platform's icons, banner and splash screen from
these few images (`packages/cli/src/assets`, plain JavaScript, nothing native to install). The
splash stays up from the tap until the app has drawn its first frame.

**Engines.** tvOS and iOS allow no JIT, so they always run Hermes, and asking for SpiderMonkey there
is an error. Everywhere else SpiderMonkey is the default. Where it is not built yet (today it is
built for Linux arm64 only), a build that merely defaulted to it uses Hermes and says so; a build
that asked for it by name stops. `--engine` overrides the app's setting.

### screenkit build android

```sh
screenkit build android [--abi arm64-v8a,armeabi-v7a,x86_64] [--release] [--aab] [--engine <name>]
                        [--app-id <id>] [--name <label>] [--icon <png>] [--splash <png>]
                        [--version-name <v>] [--version-code <n>] [--keystore <path> --key-alias <alias>]
                        [--android-out <dir>]
```

The same build, then the package inside the Android host, as an APK or (`--aab`) an App Bundle for
Google Play: what `npx cap build android` is to Capacitor. The app is never compiled into the host;
it rides along as `assets/screenkit/app.skpkg`.

| Option | Default | Meaning |
|---|---|---|
| `--abi` | `screenkit.android.abis`, else all three | the CPU types to build: `arm64-v8a` (Android TV, Google TV, phones), `armeabi-v7a` (Fire TV and 32-bit sticks such as the Chromecast with Google TV HD), `x86_64` (Chromebooks, x86 boxes, the x86_64 emulator) |
| `--release` | debug | minified with R8; signed with `--keystore`, otherwise unsigned (for Play App Signing) |
| `--aab` | APK | an App Bundle (`.aab`) |
| `--app-id`, `--name` | `screenkit.android`, then `screenkit` | the application id and the launcher name; two ids install side by side |
| `--icon`, `--splash` | `screenkit.icon`, `screenkit.splash` | the source images |
| `--version-name` / `--version-code` | `version`; `1.2.3` → `10203` | what the store and the device show and compare |
| `--keystore`, `--key-alias` | none | release signing; the passwords come from `SCREENKIT_KEYSTORE_PASSWORD` (and `SCREENKIT_KEY_PASSWORD`), never the command line |
| `--android-out` | `dist-android` | where the file goes: `<app-id>-<version>-<debug\|release>.apk` |

The generated resources (launcher icons at every density, the adaptive icon, the TV banner, the
splash) go to `node_modules/.cache/screenkit/android-res` and are laid over the host's own, which
carry the same names. On Android 12 and later the system shows the app's icon on its colour first.

It builds the runtime's own Gradle project (`runtime/android`) against the pinned Hermes and SDL
AARs. It needs an Android SDK (`ANDROID_HOME`, or Android Studio's default location), CMake 3.24+
and Ninja on `PATH`, and this repository's `runtime/`. After building, it checks that every ABI asked
for is really in the output.

### screenkit build macos

```sh
screenkit build macos [--arch arm64,x86_64] [--fullscreen]
```

A Mac app, `dist-macos/<name>.app`: the package, the prelude and the icon (`AppIcon.icns`, generated) in
`Contents/Resources`, Hermes and SDL in `Contents/Frameworks`, so it runs on any Mac on macOS 12 or later
with nothing installed. One build tree per CPU (`runtime/build/app-macos-<arch>`, shared by every app),
joined with `lipo` into a universal app unless `--arch` names one. Opened from the Finder it runs its
package in a window named for the app, or fullscreen with `--fullscreen` (`screenkit.macos.fullscreen`).
It is signed ad hoc: to give it to others, sign it with a Developer ID and notarize it.

### screenkit build tvos, screenkit build ios

```sh
screenkit build tvos|ios [--configuration Release|Debug] [--clean]
screenkit build tvos|ios --device [--export-method <method>] [--team <id> | --sign <identity> [--profile <file>]]
```

Builds through the app's Xcode project (see [screenkit prebuild](#screenkit-prebuild), which it runs
first). Without `--device` you get a Release `.app` for the simulator in `dist-<platform>/`. With
`--device` it runs `xcodebuild archive` and then `-exportArchive`, the same steps EAS Build and
`npx cap build ios` take, and writes `dist-<platform>/<Name>.xcarchive` and
`dist-<platform>/<app id>-<version>.ipa`.

| Option | |
|---|---|
| `--export-method` | `app-store-connect` (App Store and TestFlight), `release-testing` (ad hoc), `debugging` (development, the default) or `enterprise`; `screenkit.<platform>.exportMethod` |
| `--team <id>` | automatic signing with your team; Xcode makes or renews the profile. `screenkit.<platform>.teamId` |
| `--sign <identity>` | manual signing instead (`security find-identity -p codesigning`); `--profile <file.mobileprovision>` names the profile |

Always Hermes: Apple allows no JIT. iOS opens in landscape.

### screenkit build linux

```sh
screenkit build linux [--arch x86_64,arm64,armhf] [--format desktop,batocera,portmaster,flatpak] [--window]
```

The app for Linux, per CPU, in the formats Linux games are installed in. Each CPU's host is built in
Docker (`tools/linux/build.sh`, Debian 12, so glibc 2.36 or newer) and carries its own SDL3, SDL3_ttf,
engine and every library a target may lack (OpenSSL, FreeType...); the GPU driver, the display and the
sound server are always the device's own.

| Format | What you get | `<video>` |
|---|---|---|
| `desktop` (default) | `dist-linux/<id>-<version>-<arch>/` and a `.tar.gz`: the launcher, a `.desktop` entry, icons, and `install.sh`, which installs it for the user in `~/.local` (`--uninstall` removes it) | off; `"video": true` turns it on (needs libvlc) |
| `batocera` | `<id>-<version>-batocera-<arch>.zip` of `ports/`, to unzip into `/userdata/roms`: the script listed under Ports, its `.keys` (Hotkey + Start quits), an image and a `gamelist.xml` entry | off; `"video": true` turns it on (Batocera has libvlc and Wayland) |
| `portmaster` | `<slug>.zip`, a [PortMaster](https://portmaster.games) port: `<Name>.sh` and `<slug>/` with `port.json`, `gameinfo.xml`, a screenshot and cover, and a folder per CPU (`aarch64`, `armhf`, `x86_64`), picked at launch. Saves stay in the port's `conf/` | off |
| `flatpak` | `flatpak-<arch>/<id>.yml` over the built files (runtime `org.freedesktop.Platform` 24.08), and the `.flatpak` bundle where `flatpak-builder` is installed. x86_64 and aarch64 | off |

`<video>` is off by default on Linux: the host links no libvlc, Wayland, libdrm or GBM, so it starts
on any distribution, handheld firmware or Flatpak runtime, and `<video>` reports no player. An app
that plays video sets `"linux": { "video": true }`, which turns it on for `desktop` and `batocera`.

`screenkit.linux` in `package.json` takes `arches`, `formats`, `video`, `window`, `description` and
`portmaster.genres`. SpiderMonkey is the engine where it is built (arm64 today), Hermes elsewhere.

### screenkit build windows

```sh
screenkit build windows --host <dir>
```

A folder and a `.zip` in `dist-windows/`: the host renamed `<name>.exe`, its DLLs, the package and
`app.ico`. The runtime has no Windows host yet, so `--host` names a Windows build of `screenkit-host`
to assemble the app around; without one the command says so and stops.

## screenkit run

```sh
screenkit run macos [--size WxH] [--no-build] [--host <path>] [build options]
screenkit run tvos|ios [--device <name|id>] [--list] [--configuration Debug|Release] [--team <id>] [--no-build] [build options]
```

**macOS:** builds, then runs `app.skpkg` in a ScreenKit window, which is the release path, exactly
what a device runs. An entry module that throws or rejects is reported as such (the host exits 65).
`--no-build` runs the existing package as it is. The host is `--host <path>`, then `SCREENKIT_HOST`,
then, inside the ScreenKit repository, the one CMake built (`runtime/build/macos/screenkit-host`).

**tvOS and iOS** work like `npx expo run:ios`. `run` builds the package, brings the Xcode project up
to date (`screenkit prebuild`) and builds it for the target. Then it installs the app, launches it and
follows its log (subsystem `dev.screenkit`) until Ctrl+C.

- **Which target:** `--device` takes a name (a prefix will do) or an id. Without it, `run` uses a
  booted simulator, or else the newest one. `--list` shows them all.
- **Simulator:** `run` boots it and opens Simulator.
- **Apple TV, iPhone or iPad:** installed and launched with `devicectl`. A device needs a signing
  team, from `--team` or `screenkit.<platform>.teamId`.

## screenkit prebuild

```sh
screenkit prebuild tvos|ios [--clean] [--team <id>] [--out <package>]
```

Writes the app's Xcode project to `<app>/tvos` (or `ios`) from the `screenkit` block in
`package.json`, as `npx expo prebuild` does. The folder is generated: it is added to `.gitignore`, and
`--clean` writes it again.

| In the folder | |
|---|---|
| `<Name>.xcodeproj`, `<Name>/Info.plist`, `<Name>/main.mm` | written once; changes made in Xcode are kept until `--clean` |
| `ScreenKit.xcconfig` | the app id, name, version, build number and team, rewritten on every prebuild. A setting made on the target in Xcode wins over it |
| `<Name>/Assets.xcassets` | the icon (on tvOS the layered App Icon and the top shelf images) and the launch screen, from the app's images |
| `Frameworks/` | `ScreenKit`, `hermesvm`, `SDL3` and `SDL3_ttf` as xcframeworks, for simulator and device |

The runtime is not compiled by Xcode. Ninja builds it into `ScreenKit.framework`, one tree per slice
(`runtime/build/sdk-<platform>-simulator` and `-device`). The first prebuild takes about half a minute;
after that it is a no-op until the runtime changes. A build phase, "Bundle ScreenKit app", runs
`screenkit build` and copies `app.skpkg` into the app, so Run in Xcode always ships the current
JavaScript. `run` and `build` have built the package already, so they skip that phase
(`SKIP_BUNDLING=1`).

## screenkit open

```sh
screenkit open tvos|ios [--clean] [--team <id>]
```

Prebuilds, then opens the project in Xcode (`xed`), as `npx cap open ios` does. Pick a simulator or a
device and press Run.

## screenkit doctor

```sh
screenkit doctor [--root <dir>] [--bundler <name>] [--host <path>]
```

Checks, in order: Node 20 or newer; the detected bundler and its adapter; for Vite, Vite 7 or 8,
`@screenkit/vite-plugin`, `@vitejs/plugin-legacy` on the same major as Vite, `terser`, and that the
ScreenKit config resolves with every plugin's config hooks run; the runtime version; the bytecode
version the pinned `hermesc` emits; and that the host answers `--bytecode-version` with the same
number. Each failure has a one-line fix. Exits 1 if anything would stop a build or a run.

## screenkit bundle

```sh
screenkit bundle [dist] [--out <package>] [--spidermonkey[=source|lazy|eager]]
```

| Argument | Default | Meaning |
|---|---|---|
| `dist` | `dist-screenkit` | the finished build to pack |
| `--out <dir>` | `app.skpkg` | where to write the package |

`screenkit build` runs this for you. Packaging is a **separate process from the dev server**: it
consumes a finished build and emits a package, it is not part of `screenkit dev`, and it never needs
to be fast.

### What it does

1. Parses `index.html` for the polyfill and legacy entry `<script>`s — a manifest of entry points,
   never markup.
2. Parses every chunk with the pinned `hermesc` to find its `System.register` dependencies, and
   checks every `import()`.
3. Packs the polyfills and every chunk into one script, served from memory by SystemJS.
4. Compiles it with `hermesc -emit-binary -O -Xes6-block-scoping` → `app.hbc`.
5. Copies your assets — not `index.html`, not the chunks.
6. Writes `manifest.json`.

### The manifest

```json
{
  "format": 1,
  "runtimeVersion": 2,
  "hermesBytecodeVersion": 96,
  "entry": "app.hbc",
  "files": { "app.hbc": "<sha256>" }
}
```

A `.skpkg` is a **directory**, not a zip. The package directory is the app's asset root, so
`/fonts/…` resolves inside it.

### The gate

The host validates the manifest **before evaluating anything** from the package, and refuses it when:

- the manifest is missing, is not valid JSON, is not an object, or its `format` is not `1`;
- `hermesBytecodeVersion` is not its engine's;
- `runtimeVersion` is below 1, or newer than the runtime's own;
- `entry` does not resolve, after following symlinks, to a regular file inside the package.

Each refusal is a logged error naming the manifest file — and both versions, for a version mismatch —
and a failed launch, rather than a crash inside the engine.

### When the entry itself fails

A package that passes the gate can still fail: its entry module can reject, which happens in a
microtask after evaluation returns. That is reported with the entry name and the error, and the host
acts on it:

- headless and `--window` **exit 65**, so `screenkit-host app.skpkg` is a usable CI assertion;
- tvOS ends the app with `SDL_APP_FAILURE` rather than showing a blank screen.

A resolved entry logs `screenkit bundle: entry "<entry>" ready`.

### Build failures worth recognising

| Message | Cause |
|---|---|
| an `import()` that cannot be resolved | `import(variable)`, a template with holes, or a literal naming a chunk not in the build |
| the import context used indirectly | stored, destructured or passed to a function |
| a named `System.register` | the packed loader cannot serve one |
| a `hermesc` diagnostic against a chunk | code Hermes cannot compile |
| a font without its MSDF atlas | the atlas was not written into the build |
