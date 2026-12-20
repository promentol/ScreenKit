# ScreenKit

**JavaScript for TV sticks, game consoles and Linux gaming handhelds.**

ScreenKit runs an ordinary web build on hardware that has no browser worth shipping on. Build with
Vite and a WebGL engine you already use. ScreenKit runs the result natively, with no WebView:
**Hermes** runs the JavaScript, **WebGL** runs on the GPU through SDL3 (ANGLE on Apple), and
**the platform's own player** handles video.

```sh
npx screenkit init      # add ScreenKit to the Vite / Lightning / Phaser project you already have
npx screenkit dev       # run it live on a TV or a desktop window, with your bundler's HMR
npx screenkit build     # → app.skpkg, one package for every platform
```

The app never triggers a native compile. The runtime is a prebuilt shell, and your app is a web
build plus its assets. The model is Capacitor's, not Expo's (see [`Architecture.md`](Architecture.md) §1).

---

## Two things to build

### 📺 TV apps

Streaming apps, launchers and 10-foot UIs, driven by the remote.

- **UI:** [Lightning 3](https://lightningjs.io) and [Blits](https://lightningjs.io/blits), which are WebGL-native and focus-driven. The DOM shim is measured against their bundles.
- **Video:** a real `<video>` element backed by AVPlayer, Media3 ExoPlayer or libvlc. It does direct play beneath the canvas, with HDR where the platform has it.
- **DRM:** FairPlay on Apple; Widevine and ClearKey on Android. `@screenkit/shaka` mirrors Shaka Player's API, so existing Shaka code runs unmodified.
- **Platform networking:** `fetch`, XHR, WebSocket and EventSource run on NSURLSession or OkHttp, with HTTP/2 and the system trust store.
- **Multiple apps:** `<iframe>` hosts another package in its own runtime, so a launcher can embed apps and games.

### 🎮 Games

HTML5 games on the big screen and on the desktop, played with a gamepad, remote or keyboard.

| Engine | Status |
|---|---|
| [PixiJS](https://pixijs.com) | ✅ runs (`examples/pixi-hello`) |
| [Phaser](https://phaser.io) | ✅ runs (WebGL renderer; the 2D canvas covers what Phaser probes at import) |
| [Construct 3](https://www.construct.net) (HTML5 export) | 🧪 planned |
| Any WebGL / WebGL2 engine | should work if it fits the [environment contract](runtime/js/README.md) |

Games get WebGL and WebGL2, a software Canvas2D subset for text and sprites, SDL3 input and audio,
and `localStorage` for saves. The same package that runs on a TV also runs as a desktop game on
macOS today, with Linux and Windows to follow (see below).

---

## Supported platforms

ScreenKit is pre-1.0. ✅ means a target is built and tested in this repo. 🚧 means it runs but is not
fully verified. 📋 means it is planned and in the works. 🔍 means it is under consideration. Check
[`deferred-work.md`](_bmad-output/implementation-artifacts/deferred-work.md) before you rely on a
target you have not tried yourself.

### TV and streaming sticks

| Platform | Status | Notes |
|---|---|---|
| **Apple TV** (tvOS) | ✅ | Primary target. Metal through ANGLE; simulator verified, device needs signing |
| **Android TV / Google TV** | ✅ | Chromecast with Google TV and other sticks; ARMv7 and ARM64 |
| **Amazon Fire TV** | 🚧 | The Android host; cold start on a real Fire TV not yet measured |
| Samsung Tizen, LG webOS, VIDAA | 📋 | |

### Linux-based gaming OSes

Retro consoles, handhelds and single-board computers, from Raspberry Pi boxes to Anbernic- and
Miyoo-class handhelds.

| Platform | Status | Notes |
|---|---|---|
| **[Batocera](https://batocera.org)** | ✅ | Raspberry Pi; Wayland (sway), libvlc (`tools/batocera/pi.sh`) |
| **[PortMaster](https://portmaster.games)** | 📋 | Ship a ScreenKit game as a port, installed from PortMaster on each OS marked "Through PortMaster" |
| **[ROCKNIX](https://rocknix.org)** | 📋 | Through PortMaster |
| **[Knulli](https://knulli.org)** | 📋 | Through PortMaster |
| **[muOS](https://muos.dev)** | 📋 | Through PortMaster |
| **[ArkOS](https://github.com/christianhaitian/arkos)** | 📋 | Through PortMaster |
| **[AmberELEC](https://amberelec.org)** | 📋 | Through PortMaster |
| **UnofficialOS** | 📋 | Through PortMaster |
| **[Recalbox](https://www.recalbox.com)**, **[RetroPie](https://retropie.org.uk)**, **[Lakka](https://www.lakka.tv)** | 🔍 | No PortMaster; would need a port of their own |
| **SteamOS** (Steam Deck) | 🔍 | No PortMaster; would follow from the Linux desktop host |

### Game consoles

Xbox, PlayStation and Nintendo Switch ports depend on licensed platform SDKs that are under NDA,
so they are not part of this public repository. If you are a licensed developer for one of these
consoles, [contact us privately](https://github.com/promentol).

### Desktop (games)

| Platform | Status | Notes |
|---|---|---|
| **macOS** | ✅ | Windowed host; also the fastest dev loop (`screenkit run macos`) |
| **Linux** | 🚧 | The Batocera host on desktop distributions |
| **Windows** | 📋 | SDL3 + ANGLE (Direct3D 11) |

---

## The developer loop

- **`screenkit init`** adds ScreenKit to an existing project. It detects your bundler and writes a
  ScreenKit config for Vite, esbuild or webpack.
- **`screenkit dev`** runs the app from your own dev server, and HMR is your bundler's.
  The terminal lists connected devices; press a number to open the app on one, `r` reloads them
  all, and device logs are printed beside your server's.
- **ScreenKit Go** is a prebuilt dev app for the TV, in the spirit of Expo Go. Install it once. It
  finds `screenkit dev` servers on your LAN over mDNS and opens a project with the remote. The
  remote's Menu key opens a dev menu with reload, back to the launcher, a performance overlay and logs.
- **`screenkit build`** produces one `.skpkg`: Hermes bytecode, assets and a versioned manifest. The
  runtime checks the manifest before it runs anything.
- **`screenkit doctor`** checks the toolchain and versions.

Full reference: [screenkit.bynarek.com](https://screenkit.bynarek.com) (source in [`apps/docs`](apps/docs)).

---

## How it works

```
your app             a web build: Lightning / Blits UI · Pixi · Phaser · any WebGL engine
─────────────────────────────────────────────────────────────────────────────────────────
runtime/js           DOM shim: elements, events, CSS subset, WebGL object model, fetch…
─────────────────────────────────────────────────────────────────────────────────────────
runtime/core         Hermes · GL · compositor · media · networking · .skpkg loader
  + runtime/dev      development only: dev client, discovery (compiled out of release)
─────────────────────────────────────────────────────────────────────────────────────────
platform hosts       Apple (ObjC++) · Android (Java/JNI) · Linux (C++)
─────────────────────────────────────────────────────────────────────────────────────────
                     SDL3 + ANGLE + the platform's media framework
```

Only three elements paint, because only three have a native layer: `<canvas>` (WebGL or 2D),
`<video>` and `<iframe>`. Every other element is a real, inert DOM node, so libraries that build DOM
keep working. There is no HTML layout engine on purpose. The environment contract lists exactly
what is provided and what is absent: [`runtime/js/README.md`](runtime/js/README.md).

---

## Working on ScreenKit

```
runtime/     the native runtime (C++/CMake); the DOM shim lives in runtime/js, dev-only code in runtime/dev
packages/    the published JavaScript surface: cli, vite-plugin, shaka
apps/        the docs site and the ScreenKit Go launcher
examples/    real apps, and the fleet the device scripts run
tools/       prebuilts, device scripts (android, batocera), vendoring rules
poc/         native spikes kept for reference
```

### The JavaScript half

One npm workspace, driven by [Turborepo](https://turborepo.com).

```sh
npm install          # once, at the root
npm run build        # every package, app and example
npm test             # the package suites
npm run package      # each example → app.skpkg
```

### The native half

```sh
cmake --preset macos && cmake --build runtime/build/macos
ctest --test-dir runtime/build/macos
runtime/build/macos/screenkit-host --window examples/lightning3-blits/app.skpkg
```

Presets live in `runtime/CMakePresets.json` (`macos`, `macos-asan`, `tvos-simulator`). Third-party
dependencies are fetched prebuilt and verified by checksum, so a fresh clone compiles none of them.

### On a device

```sh
sh tools/android/android.sh run pixi-hello        # build, push, launch, tail the log
sh tools/android/android.sh go-install            # install ScreenKit Go on an Android TV
sh tools/batocera/pi.sh run lightning3-blits      # the same for a Raspberry Pi
```

---

## Where the rules are written down

- [screenkit.bynarek.com](https://screenkit.bynarek.com) is the guide and the environment reference.
- [`Architecture.md`](Architecture.md) covers the design, the milestones and the risks.
- [`runtime/js/README.md`](runtime/js/README.md) is the DOM shim's contract, interface by interface.
- [`_bmad-output/implementation-artifacts/`](_bmad-output/implementation-artifacts) has one spec per
  feature, each with its verification. `deferred-work.md` there is the single list of what is
  knowingly unfinished.
