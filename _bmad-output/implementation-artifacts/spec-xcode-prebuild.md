---
title: 'tvOS and iOS the Expo way: screenkit prebuild, open, run and build through a generated Xcode project'
type: 'feature'
created: '2026-12-21'
status: 'done'
route: 'direct'
context:
  - '{project-root}/Architecture.md'
  - '{project-root}/packages/cli/src/xcode.js'
---

## Intent

**Problem:** On tvOS and iOS, `screenkit build` produced an `.app` from Ninja alone. That left no Xcode
project to open, no `run` (you had to call `simctl` by hand) and no archive or export step, so the App
Store was out of reach. Capacitor and Expo users expect `open`, `run` and `build`.

**Decisions (human, 2026-12-21):** "how expo does". The Xcode project is generated from `package.json`,
disposable and gitignored (Continuous Native Generation), not an owned project the way Capacitor's is.
The commands are "like capacitor/expo".

- **The runtime never goes through Xcode's generator** (Architecture.md 11). Ninja builds a new
  `ScreenKit` target (`runtime/apple/CMakeLists.txt`) as a dynamic framework, one tree per slice
  (`runtime/build/sdk-<platform>-{simulator,device}`). The CLI joins those slices, together with
  Hermes, SDL3 and SDL3_ttf, into xcframeworks with `xcodebuild -create-xcframework`.
- **The app's `main.mm` calls `ScreenKitMain`.** That function, in `HostMain.mm` under
  `SCREENKIT_HOST_LIBRARY`, runs SDL's main callbacks through `SDL_RunApp`. The prelude
  (`dom-shim.hbc`) is shipped inside the framework.
- **What is written once and what every prebuild rewrites:** the project, `Info.plist` and `main.mm`
  are written once, so changes made in Xcode survive until `--clean`. The identity
  (`ScreenKit.xcconfig`), the asset catalog and the frameworks are refreshed on every prebuild.
- **The package is bundled by a build phase,** as Expo bundles JS. `run` and `build` pass
  `SKIP_BUNDLING=1` because they have built it already.
- **Signing:** automatic with `--team` / `screenkit.<platform>.teamId`, or manual with `--sign`
  (and optionally `--profile`). `--export-method` takes Xcode's methods; the default is `debugging`.
- **arm64 only,** the simulator included, as the runtime is.

## Commands

`screenkit prebuild tvos|ios [--clean]`, `screenkit open tvos|ios`,
`screenkit run tvos|ios [--device <name|id>] [--list] [--configuration] [--team]`,
`screenkit build tvos|ios [--device [--export-method] [--team | --sign --profile]]`.

## Verification (2026-12-21, Xcode 26.6, tvOS 26.5 simulator)

- `ScreenKit.framework` built for the tvOS simulator and device (about 23 s from cold).
  `_ScreenKitMain` is exported, with rpaths `@executable_path/Frameworks` and `@loader_path/..`.
- `examples/pixi-sudoku`: `screenkit run tvos --list` listed three Apple TV simulators.
  `screenkit run tvos` built the package, prebuilt the project, ran xcodebuild (Debug), booted
  "Apple TV 4K (3rd generation)", installed and launched the app, and streamed its log:
  `[sudoku] ready: 10 levels, 0 solved`, ~60 fps. A screenshot showed the menu.
- The built `.app` carries `app.skpkg` and the four frameworks, has Info.plist identity
  `dev.screenkit.sudoku` 1.0.0 (10000), and `codesign -v` passes.
- `packages/cli`: 94 tests, 91 pass, 0 fail (new: project generation, xcconfig, signing and export
  options, destination listing and picking, .gitignore).

- The bundling build phase: xcodebuild without `SKIP_BUNDLING` ran `screenkit build` inside Xcode, and
  the embedded `app.skpkg` matched the rebuilt package file for file (`diff -rq`).
- `screenkit build tvos`: a Release `dist-tvos/Sudoku-simulator.app` that passes `codesign -v`.
  Installed and launched, it showed the menu with focus on Play.
- `screenkit open tvos`: Xcode opened `Sudoku.xcodeproj` (checked with AppleScript).

**Not verified:** device run, archive and export (this Mac has no signing identity), and iOS.
