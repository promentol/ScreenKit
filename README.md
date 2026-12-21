# ScreenKit

**Ship your web app to TVs, game consoles and gaming handhelds, as a native app.**

You already have a JavaScript app built with Vite, esbuild or webpack. ScreenKit turns it into a
native app for Apple TV, Android TV, Linux gaming handhelds and the desktop. It has no WebView and no
browser inside: just your code, running on the GPU.

If you know **Apache Cordova**, **Capacitor** or **Expo**, you already know the idea. ScreenKit
brings it to screens those tools don't reach.

## ✨ Features

- 🎯 **No HTML, no CSS. Just WebGL and the web APIs.** Your app draws to a `<canvas>`, and there is no layout engine or stylesheet to fight. In exchange you get every pixel of the GPU and a start-up measured in seconds, not a browser boot:
  - **Graphics:** WebGL, WebGL2 and Canvas2D (text, images, pixels).
  - **Input:** keyboard and TV remote events, the Gamepad API with rumble, and mouse, wheel and touch as the DOM's pointer, mouse and touch events.
  - **Network:** `fetch`, `XMLHttpRequest`, `WebSocket` and `EventSource`.
  - **Storage:** `localStorage`, persistent on the device (`NSUserDefaults` on Apple TV, the app's private files on Android TV and Linux), and `sessionStorage`.
  - **Timing:** `requestAnimationFrame`, timers and `performance`.
  - **Data:** `URL`, `TextEncoder`/`TextDecoder`, `Blob`, `crypto.getRandomValues` and `structuredClone`.
  - **Media:** `<video>` and `<audio>` through the platform's player, and Web Audio: the full node graph (oscillators, filters, delays, compressor, convolver, analyser, panner), sample-accurate automation, `OfflineAudioContext`, `decodeAudioData` for WAV, MP3 and Ogg Vorbis.
- 🧩 **Add it to the project you have.** `screenkit init` detects Vite, esbuild or webpack and adds a ScreenKit build beside your web build. Your browser build stays untouched.
- 📦 **One package, every platform.** `screenkit build` produces a single `app.skpkg`, and the same package runs on every target.
- ⚡ **No native compile, ever.** The runtime is a prebuilt native shell, like Capacitor's. No Xcode project, Gradle file or C++ to maintain.
- 🔥 **Live reload on a real TV.** `screenkit dev` runs your own dev server, with your bundler's HMR, on a TV or in a desktop window.
- 📱 **ScreenKit Go**, in the spirit of Expo Go. Install it on the TV once; it finds your dev server on the LAN, and the remote's Menu key opens a dev menu.
- 🚀 **Fast start-up.** JavaScript is compiled to bytecode at build time, so the device never parses source. **Hermes** interprets that bytecode, and **SpiderMonkey** JIT-compiles the hot code where the platform allows it.
- 🎮 **WebGL on the metal.** WebGL and WebGL2 run on the GPU through SDL3, with ANGLE on Apple. Lightning, Blits, PixiJS and Phaser run as they are.
- 🎬 **Real video, with DRM.** `<video>` plays through the platform's own player: AVPlayer on Apple TV, ExoPlayer on Android TV, libvlc on Linux. FairPlay and Widevine are supported. A Shaka Player–compatible API is included.
- 🌐 **The web APIs you use.** `fetch`, XHR, WebSocket, EventSource, `localStorage`, timers and `requestAnimationFrame` are all there, on each platform's own network stack.
- 🪶 **Small.** One process and tens of megabytes of memory, not a bundled Chromium.

## 👥 Who it's for

ScreenKit is built for two kinds of developers.

### 🎮 HTML5 game developers: games

You make games with PixiJS, Phaser or another WebGL engine, and you want them on a TV, a console,
a gaming handheld or the desktop as a real native app, not wrapped in Electron or a WebView.
ScreenKit runs your game's build as it is, played with a gamepad, remote, keyboard, mouse or touch screen.

> 🤝 **Free onboarding and support.** Do you have a game built with PixiJS, Phaser, Construct or another
> HTML5 engine that you want to launch on TVs, handhelds or the desktop? We'll help you port it and
> ship it, for free. [Get in touch](https://github.com/promentol).

| Engine | Status |
|---|---|
| [PixiJS](https://pixijs.com) | ✅ runs, with `@pixi/sound` (`examples/pixi-hello`) |
| [Phaser](https://phaser.io) | ✅ runs, with Web Audio (`examples/phaser-hello`) |
| [KAPLAY](https://kaplayjs.com) | ✅ runs, with sound (`examples/kaplay-hello`) |
| [Howler.js](https://howlerjs.com) (sound library) | ✅ runs, Web Audio and `<audio>` (`examples/howler-hello`) |
| Sudoku, a complete TV game (PixiJS + `@pixi/sound`) | ✅ ten levels, remote-driven menus (`examples/pixi-sudoku`) |
| [three.js](https://threejs.org) | ✅ runs (`examples/threejs-cube`, `examples/threejs-stress`) |
| [Pixi3D](https://pixi3d.org) (on PixiJS 7) | ✅ runs: PBR, an orbit camera, picking (`examples/pixi3d-hello`) |
| [Construct 3](https://www.construct.net) (HTML5 export) | 📋 planned |
| Any WebGL / WebGL2 engine | should work if it fits the [environment contract](runtime/js/README.md) |

Games get WebGL and WebGL2, a software Canvas2D subset for text and sprites, the Gamepad API,
Web Audio for sound, and `localStorage` for saves. The same package that runs on a TV also runs as a desktop game on
macOS today, with Linux and Windows under construction (see below).

### 📺 Lightning.js developers: TV apps

You build streaming apps, launchers and 10-foot UIs with [Lightning](https://lightningjs.io), and
you're tired of every TV's browser being slower, older or different. ScreenKit runs your Lightning
or Blits app as a native app with the same code. It ships to Apple TV, where there is no browser at
all, and to Android TV and Fire TV without a WebView.

> 🤝 **Free onboarding and support.** Do you have a Lightning app (Lightning 3, Blits, or
> [Solid TV](https://solidtv.dev)) that you want to launch on Apple TV
> and Android TV? We'll help you get it there for free, from the first build to the store release.
> [Get in touch](https://github.com/promentol).

- **UI:** [Lightning 3](https://lightningjs.io), [Blits](https://lightningjs.io/blits) and [Solid TV](https://solidtv.dev), which are WebGL-native and focus-driven. The DOM shim is measured against their bundles (`examples/lightning3-blits`, `examples/solidtv-hello`).
- **Video:** a real `<video>` element backed by the platform's own player: AVPlayer on Apple TV, Media3 ExoPlayer on Android TV and Fire TV, and libvlc on Linux. It does direct play beneath the canvas, with HDR where the platform has it.
- **DRM:** FairPlay on Apple; Widevine and ClearKey on Android. `@screenkit/shaka` mirrors Shaka Player's API, so existing Shaka code runs unmodified.
- **Platform networking:** `fetch`, XHR, WebSocket and EventSource run on NSURLSession or OkHttp, with HTTP/2 and the system trust store.
- **Multiple apps:** `<iframe>` hosts another package in its own runtime, so a launcher can embed apps and games.

---

## 🏁 Get started

**1. Add ScreenKit to your existing project.** It works with Vite, esbuild and webpack.

```sh
cd my-app
npx screenkit init
```

This writes a ScreenKit config for your bundler and adds `screenkit:*` scripts to `package.json`.

**2. Run it live.** Your dev server and its HMR run in a native window, or on a TV running ScreenKit Go.

```sh
npx screenkit dev
```

**3. Build the package.**

```sh
npx screenkit build        # → app.skpkg
```

**4. Build for Android TV, Google TV, Fire TV and Chromebooks**, like `npx cap build android`:

```sh
npx screenkit build android                          # debug APK: arm64-v8a + x86_64
npx screenkit build android --abi armeabi-v7a        # 32-bit sticks (Fire TV, Chromecast HD)
npx screenkit build android --release --aab          # an App Bundle for Google Play
```

The app's id and name come from `package.json` (`"screenkit": { "android": { "appId": ... } }`).

**5. Run it as a native app.**

```sh
npx screenkit run macos        # a native macOS window
npx screenkit run tvos         # the Apple TV simulator, or --device for an Apple TV
npx screenkit open tvos        # the app's generated Xcode project, as Expo's prebuild makes it
```

`screenkit run` covers macOS, tvOS and iOS. For other TVs and handhelds, install ScreenKit Go and use
`screenkit dev`. To install a package on a device, this repository has scripts for its examples:
`tools/android/android.sh` for Android TV and `tools/batocera/pi.sh` for Batocera.

Something not working? `npx screenkit doctor` checks your app, its bundler and the toolchain.

### How it compares

Electron, Cordova and Capacitor ship a browser engine with your app, or borrow the system's. Expo
ships React Native. ScreenKit ships neither: your web build runs straight on the GPU, which is what
gets it onto consoles, TV sticks and 1 GB handhelds that a browser engine doesn't fit or isn't allowed on.

| | Electron | Cordova / Capacitor | Expo | **ScreenKit** |
|---|---|---|---|---|
| Your app | a web app | a web app | React Native | **a web app** (Vite / esbuild / webpack) |
| Runs in | its own Chromium + Node.js | the system WebView | native views | **WebGL, with no browser and no WebView** |
| JavaScript | V8 (JIT), parsed at start-up | the WebView's engine | Hermes bytecode | **Hermes bytecode, or SpiderMonkey with JIT** |
| HTML and CSS layout | ✅ full | ✅ full | ❌ native components | ❌ **canvas and WebGL only** |
| Memory, a minimal app | ~100 to 300 MB reported | a WebView renderer on top of the app | a native app's | **55 to 85 MB** measured, a whole Phaser game |
| Download, "Hello World" | ~115 MB | a few MB (the WebView is the OS's) | tens of MB | **the runtime (tens of MB) plus your package** |
| Per-app native build | electron-builder | yes | yes (prebuild / EAS Build) | **no: a prebuilt runtime** |
| Dev app on the device | ❌ | ❌ | Expo Go | **ScreenKit Go** |

**Where it runs.** Consoles and handhelds first, because that is where the others stop.

| Platform | Electron | Cordova / Capacitor | Expo | **ScreenKit** |
|---|---|---|---|---|
| 🎮 PlayStation 5, Xbox Series, Nintendo Switch | ❌ | ❌ | ❌ | 🔒 **private ports**: [contact us](https://github.com/promentol) |
| 🎮 Steam Deck, ROG Ally, Claw, Legion Go | ⚠️ as a desktop app, a full Chromium | ❌ | ❌ | 🚧 **native, through Linux or Windows** |
| 🕹️ Retro handhelds, 1 GB (Batocera, PortMaster OSes) | ❌ too heavy | ❌ | ❌ | ✅ **Batocera today**, 📋 PortMaster planned |
| 📺 Apple TV | ❌ | ❌ tvOS has no WebView | ✅ react-native-tvos | ✅ |
| 📺 Android TV, Google TV, Fire TV | ❌ | ⚠️ through the stick's WebView | ✅ react-native-tvos | ✅ |
| 🖥️ macOS, Windows, Linux | ✅ | ⚠️ through Electron | ❌ | ✅ macOS, 🚧 Linux and Windows |
| 📱 iOS, Android phones | ❌ | ✅ | ✅ | 🚧 `screenkit build ios`, Android APKs |

**What your code can use.**

| Web feature | Electron | Cordova / Capacitor | **ScreenKit** |
|---|---|---|---|
| HTML layout, CSS | ✅ | ✅ | ❌ by design: draw to a `<canvas>` |
| DOM | ✅ full | ✅ full | ⚠️ the subset engines use: element tree, selectors, events, attributes |
| WebGL 1 and 2 | ✅ | ✅ (the WebView's) | ✅ ANGLE on Apple, the GPU's GLES elsewhere |
| Canvas 2D | ✅ | ✅ | ⚠️ a software subset, for text and sprites |
| Web Audio | ✅ | ✅ | ✅ a native audio graph, every node but worklets |
| `<video>`, `<audio>` | ✅ | ✅ | ✅ the platform's player: AVPlayer, ExoPlayer, libvlc |
| DRM | ⚠️ Widevine through the castLabs fork | ⚠️ the WebView's | ✅ FairPlay, Widevine, ClearKey |
| `fetch`, XHR, WebSocket, EventSource | ✅ | ✅ | ✅ on each platform's own network stack |
| `localStorage`, `sessionStorage` | ✅ | ✅ | ✅ persistent |
| IndexedDB | ✅ | ✅ | ❌ |
| Gamepad API | ✅ | ⚠️ varies by WebView | ✅ with rumble |
| Mouse, wheel, touch | ✅ | ✅ | ✅ pointer, mouse and touch events, in a browser's order |
| Web Workers, `OffscreenCanvas` | ✅ | ✅ | ❌ |
| `<iframe>` | ✅ | ✅ | ✅ as a second runtime, with `postMessage` |
| Node.js APIs | ✅ | ❌ (plugins instead) | ❌ |

The memory and download figures for the other tools are published reports, not our measurements;
ScreenKit's come from [`EMBEDDED_LINUX_EXPERIMENTS.md`](EMBEDDED_LINUX_EXPERIMENTS.md) (a Raspberry Pi
running Phaser). See [Compared with Electron on Linux](#compared-with-electron-on-linux) for the detail.

---

## Two JavaScript engines: interpreted or JIT

Your JavaScript is never parsed on the device. `screenkit build` compiles it into bytecode on your
machine, so the device loads that bytecode and starts running it straight away. What differs is what
happens after that:

- **Hermes** stays an interpreter: no machine code is generated on the device.
- **SpiderMonkey is a hybrid.** The ahead-of-time half happens at build time, when your code becomes
  a **stencil**, SpiderMonkey's intermediate bytecode. The just-in-time half happens on the device,
  where SpiderMonkey's **JIT** compiles the hot code to machine code as it runs.

Neither engine compiles your JavaScript to native machine code ahead of time.

### Which engine should I use?

```mermaid
flowchart TD
    A[Does the platform allow JIT?] -->|No| H1["<b>Hermes</b><br/>Apple TV · PlayStation · Xbox · Nintendo Switch"]
    A -->|Yes| B{Is it an app or a game?}
    B -->|App: TV UI, streaming, launcher| H2["<b>Hermes</b><br/>fast start, low memory"]
    B -->|Game: CPU-heavy logic| S["<b>SpiderMonkey</b><br/>hybrid: stencil built ahead of time,<br/>then JIT on the device"]
```

- **No JIT allowed:** use **Hermes**. Apple TV, PlayStation, Xbox and Nintendo Switch forbid generating
  executable code at run time, so an interpreter is the only option.
- **JIT allowed, and it's an app:** use **Hermes**. A TV UI spends most of its time waiting for the
  remote, not computing. What matters there is a quick start and low memory, and those are
  Hermes' strengths.
- **JIT allowed, and it's a game:** use **SpiderMonkey**. Its stencil starts as quickly, and its JIT
  then makes game logic, physics and many sprites run several times faster.

| | **Hermes**: bytecode ahead of time, interpreted | **SpiderMonkey**: bytecode ahead of time, then JIT |
|---|---|---|
| Compiled at build time | Hermes bytecode (`app.hbc`) | a SpiderMonkey stencil (`app.stencil`) |
| On the device | a fast bytecode interpreter; no machine code is generated, low memory | the bytecode starts in an interpreter; hot code moves up to the Baseline JIT, then to the optimizing WarpMonkey JIT |
| Best for | **apps**, and any platform that forbids JIT: Apple TV, PlayStation, Xbox, Nintendo Switch | **games** on platforms that allow JIT: Linux gaming OSes and the desktop |
| Available on | every target (the default) | Linux today (`SCREENKIT_ENGINE=spidermonkey`); other JIT-capable platforms to follow |

Your app doesn't change between engines. Both sit behind the same JSI interface, so the DOM shim, WebGL,
networking and media are identical. One package can carry both bytecodes
(`screenkit bundle --spidermonkey=eager`).

What this looked like on a Raspberry Pi running Batocera
([`EMBEDDED_LINUX_EXPERIMENTS.md`](EMBEDDED_LINUX_EXPERIMENTS.md) §11):
- **Benchmark:** SpiderMonkey's JIT ran Phaser-shaped JavaScript 5 to 10 times faster than the
  Hermes interpreter.
- **Startup to a ready `phaser-hello`:**
  - SpiderMonkey with an eager stencil: 2.2 to 2.6 s
  - Hermes bytecode: 2.6 to 3.3 s
  - SpiderMonkey from source: 4.5 s

The cost is memory: about 81 to 85 MB of RSS for SpiderMonkey, against 55 MB for Hermes.
Frame-rate comparisons are still to be re-measured, because the Pi was throttled.

---

## Supported platforms

ScreenKit is pre-1.0. ✅ means a target is built and tested in this repo. 🚧 means it is under construction or
not yet fully verified. 📋 means it is planned and in the works. 🔍 means it is under consideration. 🔒 means it is handled privately. Check
[`deferred-work.md`](_bmad-output/implementation-artifacts/deferred-work.md) before you rely on a
target you have not tried yourself.

### TV and streaming sticks

| Platform | Status | Notes |
|---|---|---|
| **Apple TV** (tvOS) | ✅ | Primary target. Metal through ANGLE; simulator verified, device needs signing |
| **Android TV / Google TV** | ✅ | Chromecast with Google TV and other sticks; ARMv7 and ARM64 |
| **Amazon Fire TV** | 🚧 | The Android host; cold start on a real Fire TV not yet measured |

> 🤝 **Free onboarding and support.** Launching a Lightning, Blits or Solid TV app on Apple TV, Android TV
> or Fire TV? We'll help you get it there for free. [Get in touch](https://github.com/promentol).

Samsung Tizen, LG webOS and VIDAA aren't planned: they already run HTML5 apps out of the box.

### Linux-based gaming OSes

Retro consoles, handhelds and single-board computers, from Raspberry Pi boxes to Anbernic and
TrimUI handhelds. ScreenKit ships a native Linux binary, so it only targets OSes that can run native
Linux apps. Most handheld firmwares get those through [PortMaster](https://portmaster.games), the
ports installer that runs on [40+ Linux handhelds](https://portmaster.games/installation/supported-handhelds/).

| OS | Status | Notes |
|---|---|---|
| **[Batocera](https://batocera.org)** | ✅ | Runs natively on Raspberry Pi: Wayland (sway), libvlc (`tools/batocera/pi.sh`); PortMaster too |
| **[PortMaster](https://portmaster.games)** | 📋 | Not an OS: the channel that ships a ScreenKit game to every OS marked "PortMaster" |
| **[ROCKNIX](https://rocknix.org)** | 📋 | PortMaster |
| **[Knulli](https://knulli.org)** | 📋 | PortMaster |
| **[muOS](https://muos.dev)** | 📋 | PortMaster |
| **[ArkOS](https://github.com/christianhaitian/arkos)** | 📋 | PortMaster, including the community-maintained ArkOS builds |
| **[AmberELEC](https://amberelec.org)** | 📋 | PortMaster |
| **EmuELEC** | 📋 | PortMaster |
| **UnofficialOS** | 📋 | PortMaster |
| **TheRA** | 📋 | PortMaster |
| **TrimUI** firmware (Brick, Smart Pro) | 📋 | PortMaster |
| **[SteamOS](https://store.steampowered.com/steamos)** | 🔍 | Valve's Arch-based OS (Steam Deck, Legion Go S); native Linux apps |
| **[Bazzite](https://bazzite.gg)** | 🔍 | Fedora-based; native Linux apps |
| **[CachyOS](https://cachyos.org)** (Handheld Edition) | 🔍 | Arch-based; native Linux apps |
| **PlaytronOS** | 🔍 | Fedora-based OS for handheld PCs; native Linux apps |
| **SteamFork** | 🔍 | SteamOS-derived, for handheld PCs; native Linux apps |
| **[Garuda Linux](https://garudalinux.org)** (Gaming) | 🔍 | Arch-based; native Linux apps |
| **Drauger OS** | 🔍 | Ubuntu-based gaming distribution; native Linux apps |
| **Regata OS** | 🔍 | openSUSE-based gaming distribution; native Linux apps |
| **[ChimeraOS](https://chimeraos.org)** | 🔍 | Arch-based; native Linux apps |
| **[Nobara](https://nobaraproject.org)** | 🔍 | Fedora-based; native Linux apps |
| **[RetroPie](https://retropie.org.uk)** | 🔍 | Runs on Raspberry Pi OS, so native Linux apps run beside it |
| **Raspberry Pi OS** | 🔍 | Debian-based; the base RetroPie runs on |
| **REG-Linux** | 🔍 | Batocera-derived; native ports |
| **dArkOS** | 🔍 | ArkOS successor; PortMaster support not confirmed |
| **CrossMix-OS** | 🔍 | TrimUI Smart Pro; PortMaster support not confirmed |
| **spruceOS** | 🔍 | Miyoo A30 / Flip; PortMaster support not confirmed |
| **NextUI** | 🔍 | TrimUI Brick and Smart Pro; native apps as paks |

> 🤝 **Free onboarding and support.** Want your HTML5 game on Batocera, or as a PortMaster port on
> retro handhelds? We'll help you port it and ship it, for free. [Get in touch](https://github.com/promentol).

**Not supported:** [Lakka](https://www.lakka.tv) and [Recalbox](https://www.recalbox.com). They run
emulator cores, not native Linux apps.

Any other desktop distribution (Ubuntu, Debian, Fedora, Arch and the rest) is covered by the Linux
desktop host under **Desktop** below.

### Game consoles

| Console | Status | Notes |
|---|---|---|
| **PlayStation 5** | 🔒 | Private: [contact us](https://github.com/promentol) |
| **Xbox Series X\|S** | 🔒 | Private: [contact us](https://github.com/promentol) |
| **Nintendo Switch** | 🔒 | Private: [contact us](https://github.com/promentol) |
| **SHIELD TV** (NVIDIA) | 🚧 | Through Android TV: runs the Android TV host; not yet tested on a SHIELD |
| **Steam Deck** (Valve) | 🚧 | Through Linux (SteamOS) |
| **ROG Ally** (ASUS) | 🚧 | Through Windows, or Linux (SteamOS, Bazzite) |
| **Claw** (MSI) | 🚧 | Through Windows, or Linux (Bazzite) |
| **Legion Go** (Lenovo) | 🚧 | Through Windows, or Linux (SteamOS on the Legion Go S, Bazzite) |

> 🤝 **Free onboarding and support.** Bringing an HTML5 game to Steam Deck, ROG Ally, Claw, Legion Go
> or SHIELD TV? We'll help you port it and ship it, for free. [Get in touch](https://github.com/promentol).

> 🎮 **Already on Steam or itch.io? Bring it to PlayStation, Xbox and Nintendo Switch, for free.**
> Do you have an HTML5 game already published on [Steam](https://store.steampowered.com) or
> [itch.io](https://itch.io)? For a limited time, we'll port it to PlayStation, and to Xbox and
> Nintendo Switch, free of charge. [Get in touch](https://github.com/promentol).

🔒 PlayStation, Xbox and Nintendo ports depend on licensed platform SDKs that are under NDA, so they
are not part of this public repository and are handled privately. If you are a licensed developer
for one of these consoles, contact us privately.

The handheld gaming PCs need no port of their own. They run the same desktop hosts as any PC: the
Linux host (🚧) and the Windows host (🚧, under construction). Their status follows those hosts.

### Desktop (games)

| Platform | Status | Notes |
|---|---|---|
| **macOS** | ✅ | Windowed host; also the fastest dev loop (`screenkit run macos`) |
| **Linux** | 🚧 | The Batocera host on desktop distributions |
| **Windows** | 🚧 | Under construction: SDL3 + ANGLE (Direct3D 11) |

> 🤝 **Free onboarding and support.** Shipping your HTML5 game as a native desktop app on macOS, Linux
> or Windows instead of Electron? We'll help you port it and ship it, for free. [Get in touch](https://github.com/promentol).

### Compared with Electron on Linux

Electron is the usual way to ship a JavaScript game to a Linux desktop. It bundles all of
Chromium, so every app runs a browser: a main process, a renderer, a GPU process and helpers.
ScreenKit runs one process with no browser in it.

| | **Electron** | **ScreenKit** |
|---|---|---|
| What runs | Chromium + Node.js, several processes | one native process: SDL3, a JS engine, GL |
| Rendering | full HTML/CSS layout engine | WebGL and Canvas2D only, no layout engine |
| JavaScript | V8, parsed from source at start-up | bytecode built ahead of time, Hermes or SpiderMonkey |
| Memory, a minimal app | about 100 to 300 MB reported; around 500 MB in Tauri's old Linux benchmark | **55 MB** RSS (Hermes) or **81 to 85 MB** (SpiderMonkey) for a whole Phaser app on a Raspberry Pi |
| Download | about 115 MB for "Hello World" | the host plus your `.skpkg` |
| Runs on a 1 GB handheld | not practical | yes: Batocera on a Pi today, PortMaster handhelds planned |

**Caution:** the Electron figures are published reports gathered from the web, not our own
measurements. The ScreenKit figures come from
[`EMBEDDED_LINUX_EXPERIMENTS.md`](EMBEDDED_LINUX_EXPERIMENTS.md). Nobody has run the two side by
side on the same machine yet. The trade is deliberate: Electron runs any web page, while ScreenKit
runs canvas and WebGL apps only, and uses a fraction of the memory.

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
- **`screenkit build`** produces one `.skpkg`: precompiled bytecode (Hermes, plus a SpiderMonkey
  stencil when asked), assets and a versioned manifest. The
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
runtime/core         JSI engine (Hermes AOT / SpiderMonkey JIT) · GL · compositor · media · networking · .skpkg loader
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
