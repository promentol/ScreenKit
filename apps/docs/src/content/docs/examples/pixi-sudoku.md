---
title: Sudoku (PixiJS)
description: A complete TV game -- ten levels, remote-driven menus, sound and music, saved progress, layouts for any screen shape -- built as an ordinary PixiJS app and shipped as an APK, a Mac app and a tvOS app.
sidebar:
  order: 10
---

![Sudoku's menu: the title in gold, then Play, Levels, Sound, Music and Quit buttons, the first one focused](../../../assets/examples/pixi-sudoku.png)

**What you are looking at:** the menu of a finished game, captured from the Mac app that
`screenkit build macos` made. The same package runs on Android TV, Apple TV and Linux.

## What it is

PixiJS 8 and `@pixi/sound`, played with a TV remote or a handheld's buttons:

- **Ten levels**, from 44 clues down to 26, each unlocking the next, with best times.
- **A board** with a cursor, a number picker, highlighting of the row, column, box and same numbers,
  and mistakes in red. Hints, restart, a pause menu on Back.
- **Sound**: a click, a pluck, a buzz for a mistake, an arpeggio for a completed row, column or box,
  a fanfare to win, and quiet looping music. Sound and music can each be switched off.
- **Any screen shape**: 16:9 TVs, 4:3 and square handheld screens each get their own layout, and
  a window that changes shape lays itself out again.
- **Saved progress** in `localStorage`: after a restart the menu offers Continue with the board, the
  clock and the mistakes as they were. See [Saving data](/guides/storage/).

## What it proves

- An ordinary web game ships as native apps from one source: an APK for the Chromecast with Google
  TV, a Mac app, a tvOS app in the simulator.
- `package.json` names its icon and splash, and [`screenkit build`](/guides/native-builds/) makes
  every platform's set from them. On the Chromecast the splash covers the seconds it takes to start.

```sh
npm run build:screenkit -w screenkit-example-pixi-sudoku     # app.skpkg
npx screenkit build android --abi armeabi-v7a                # the APK, from examples/pixi-sudoku
npx screenkit build macos                                    # the Mac app
```
