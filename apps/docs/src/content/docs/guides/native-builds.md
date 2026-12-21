---
title: Native builds, icons and splash screens
description: screenkit build android, macos, tvos, ios, linux and windows -- one config in package.json, icons and splash screens generated from one image, as Capacitor does.
---

`screenkit build <platform>` builds your web app with its own bundler, packs it into a `.skpkg`, and
puts that package inside the platform's prebuilt native host. Your app is never compiled into the
host: a build only adds a package, an identity and images to it.

| Command | What you get | Status |
|---|---|---|
| `screenkit build android` | an APK or (`--aab`) App Bundle for arm64-v8a, armeabi-v7a and x86_64 | ✅ run on a Chromecast with Google TV |
| `screenkit build macos` | a universal Mac app (arm64 + x86_64) with everything inside | ✅ arm64 run; the universal join is new |
| `screenkit build tvos`, `ios` | through a generated Xcode project: an `.app` for the simulator, or an `.xcarchive` and an `.ipa` for a device or the App Store | ✅ tvOS simulator run; device and export new |
| `screenkit build linux` | per CPU (x86_64, arm64, armhf): a desktop tarball with an installer, a Batocera port, a PortMaster port, or a Flatpak | 🚧 new, built in Docker |
| `screenkit build windows --host <dir>` | a folder and `.zip` around a Windows host build | 🚧 the Windows host is not written yet |

The [CLI reference](/reference/cli/) lists every option.

## Apple TV and iOS: the Expo way

tvOS and iOS work like Expo: an Xcode project is generated from your config, and you can open it,
run it and archive it like any other.

```sh
screenkit prebuild tvos                 # writes tvos/ (gitignored; --clean makes it anew)
screenkit run tvos                      # build, install and launch in the simulator, follow the log
screenkit run tvos --list               # simulators and devices
screenkit run tvos --device "Living Room" --team ABCDE12345
screenkit open tvos                     # the project in Xcode
screenkit build tvos --device --team ABCDE12345 --export-method app-store-connect
```

| Expo / Capacitor | ScreenKit |
|---|---|
| `npx expo prebuild` | `screenkit prebuild tvos` |
| `npx expo run:ios`, `npx cap run ios` | `screenkit run tvos` |
| `npx cap open ios` | `screenkit open tvos` |
| `eas build --local`, `npx cap build ios` | `screenkit build tvos --device` |

## One config for every platform

```json
{
  "name": "sudoku",
  "version": "1.0.0",
  "screenkit": {
    "appId": "com.example.sudoku",
    "name": "Sudoku",
    "icon": "resources/icon.png",
    "iconForeground": "resources/icon-foreground.png",
    "splash": "resources/splash.png",
    "backgroundColor": "#0f1420",
    "engine": { "linux": "spidermonkey" },
    "android": { "abis": ["arm64-v8a", "armeabi-v7a"] },
    "macos": { "fullscreen": false }
  }
}
```

A platform's own block (`android`, `macos`, `tvos`, `ios`, `linux`, `windows`) overrides the shared
fields for that platform, and command-line flags override both. With nothing set, the id is derived
from `name`, the label is `productName` or `name`, and the version is `version` (`1.2.3` becomes
Android's version code `10203`).

## Icons and splash screens

Give it a few images and it makes every size each platform needs, like `@capacitor/assets`:

| Source | Size | Becomes |
|---|---|---|
| `icon` | 1024x1024 | launcher icons at every Android density, the Mac's `.icns`, the iOS app icon, the Apple TV layered icon, Linux's hicolor icons, the Windows `.ico` |
| `iconForeground` (optional) | 1024x1024, transparent | Android's adaptive icon foreground, so the system can cut its own shape; without it the icon is shrunk into the safe zone |
| `splash` | 2732x2732 | the splash on every screen, centre-cropped: keep what matters in the middle |
| `tvBanner` (optional) | 16:9 | the Android TV home-screen banner; else the icon on the background colour |
| `backgroundColor` | | behind the icon and the splash |

With no icon at all, the app gets its initial on its background colour, so every build has one. The
generator is plain JavaScript in the CLI: nothing native to install.

The splash stays up from the moment the app is opened until it has drawn its first frame. On a TV
stick, where starting takes several seconds, that is the difference between a black screen and your
app's own picture:

![Sudoku's splash on a Chromecast with Google TV: a nine-cell box in the game's colours, centred on its dark blue background](../../../assets/examples/pixi-sudoku-splash.png)

## Signing

- **Android:** `--release` builds are minified and unsigned unless you pass `--keystore` and
  `--key-alias`; the passwords come from `SCREENKIT_KEYSTORE_PASSWORD` and `SCREENKIT_KEY_PASSWORD`.
- **macOS:** signed ad hoc, so it runs on your Mac. To give it to others, sign it with a Developer ID
  and notarize it.
- **tvOS and iOS devices:** `--team <id>` (or `screenkit.<platform>.teamId`) for automatic signing,
  or `--sign "<identity>" --profile <app.mobileprovision>` for manual signing. `--export-method`
  picks App Store, ad hoc, development or enterprise.
