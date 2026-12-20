---
title: How it compares
description: ScreenKit next to Electron, Cordova / Capacitor and Expo -- what each runs in, where each runs (consoles and handhelds included), the memory each takes, and the web features each gives your code.
---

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
| Web Workers, `OffscreenCanvas` | ✅ | ✅ | ❌ |
| `<iframe>` | ✅ | ✅ | ✅ as a second runtime, with `postMessage` |
| Node.js APIs | ✅ | ❌ (plugins instead) | ❌ |

The memory and download figures for the other tools are published reports, not our measurements;
ScreenKit's come from [`EMBEDDED_LINUX_EXPERIMENTS.md`](https://github.com/promentol/ScreenKit/blob/main/EMBEDDED_LINUX_EXPERIMENTS.md) (a Raspberry Pi
running Phaser).

## Compared with Electron on Linux

Electron is the usual way to ship a JavaScript game to a Linux desktop. It bundles all of Chromium,
so every app runs a browser: a main process, a renderer, a GPU process and helpers. ScreenKit runs
one process with no browser in it.

| | **Electron** | **ScreenKit** |
|---|---|---|
| What runs | Chromium + Node.js, several processes | one native process: SDL3, a JS engine, GL |
| Rendering | full HTML/CSS layout engine | WebGL and Canvas2D only, no layout engine |
| JavaScript | V8, parsed from source at start-up | bytecode built ahead of time, Hermes or SpiderMonkey |
| Memory, a minimal app | about 100 to 300 MB reported | **55 MB** RSS (Hermes) or **81 to 85 MB** (SpiderMonkey) for a whole Phaser app on a Raspberry Pi |
| Download | about 115 MB for "Hello World" | the runtime plus your `.skpkg` |
| Runs on a 1 GB handheld | not practical | yes: Batocera on a Pi today, PortMaster handhelds planned |

The trade is deliberate: Electron runs any web page, while ScreenKit runs canvas and WebGL apps
only, and uses a fraction of the memory.
