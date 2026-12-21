# Sudoku for the TV and handhelds (PixiJS)

A complete little game in PixiJS 8, played with a TV remote or a handheld's buttons (d-pad, A to
choose, B to go back):

- **Menu:** Continue (a saved game), Play (the next unsolved level), Levels, Sound on/off,
  Music on/off, Quit.
- **Level list:** ten levels from *Warm-up* (44 clues) to *Expert* (26). Each level unlocks when the
  one before it is solved, and shows its best time once solved.
- **Board:** a cursor you move with the arrows. OK opens a number picker (1-9 and Clear). A
  keyboard's digits type straight in. Same numbers, the row, the column and the box are
  highlighted, and conflicts and wrong numbers turn red.
- **Side panel:** the timer, mistakes, cells left, and Hint, Restart and Menu buttons. Right from
  the last column moves the focus there.
- **Back pauses** with Resume, Restart, Levels and Quit to menu. Back on the menu quits.
- **Level complete:** your time and mistakes, then Next level, Levels or Menu.
- **Sound** through `@pixi/sound` (Web Audio):
  - a click to move, a pluck to place a number, a falling blip to clear one;
  - a buzz for a mistake, a sparkle for a hint;
  - an arpeggio when a row, column or box is complete, and a fanfare to win;
  - a soft blip for going back;
  - quiet background music on a loop.
- **Sound and Music** can each be switched off from the menu. The settings are saved with the rest.
- **Any screen shape.** Rather than letterboxing one 16:9 design, the layout follows the screen:

  | Screen | Layout |
  |---|---|
  | 16:9 and 16:10 (TVs, Steam Deck) | board left, panel right, levels in 5 columns |
  | 4:3 and 5:4 handhelds (640×480) | the same, the panel narrower, levels in 4 columns |
  | square handhelds (720×720) | board on top, the panel in a row beneath, levels in 3 columns |

  A window that changes shape lays itself out again and keeps the game.
- **Progress** is kept in `localStorage`, which ScreenKit persists on the device (`NSUserDefaults` on
  Apple TV and macOS, the app's private files on Android TV): solved levels, best times, and the game
  in progress. After a restart the menu offers **Continue** with the board, clock and mistakes as
  they were. The store is keyed by the package's `id`, `screenkit-example-pixi-sudoku`.

```sh
npm install
npm run dev               # the browser build, http://localhost:5180
npm run screenkit:dev     # live in a ScreenKit window
npm run build:screenkit   # -> app.skpkg
../../runtime/build/macos/screenkit-host --window app.skpkg
```

### Apple TV

The same way as Expo: `screenkit prebuild` writes an Xcode project to `tvos/`. That folder is
generated and gitignored, and `--clean` writes it again. The other commands use that project.

```sh
npm run tvos                          # screenkit run tvos: build, install and launch in the simulator, follow the log
npx screenkit run tvos --list         # the simulators and Apple TVs it can run on
npx screenkit run tvos --device "Living Room" --team ABCDE12345   # on an Apple TV
npm run open:tvos                     # screenkit open tvos: the project in Xcode; Run there works too
npm run build:tvos                    # a Release .app for the simulator, in dist-tvos/
npx screenkit build tvos --device --team ABCDE12345 --export-method app-store-connect   # .xcarchive + .ipa
```

Quit calls `window.close()`. On Android TV that finishes the app. In a desktop window or a browser
tab nothing can close it, so the game says goodbye instead.

## Where things come from

- `src/levels.json` is made by `npm run levels` (`scripts/make-levels.mjs`). The generator is
  seeded, so the same ten puzzles come out every time, and each one is checked to have exactly one
  solution.
- The sounds come from `node ../../tools/sounds/make-sounds.mjs public/assets chime click error win place erase hint unit back calm`.
- The font is Lato Black as an MSDF atlas (SIL Open Font License), the same one `pixi-hello` uses.

## Demo mode

A build with `VITE_SUDOKU_AUTOPLAY` set presses the remote's keys by itself (`src/autoplay.js`).
That shows any screen without a remote: `levels`, `picker`, `pause`, or `solve`, which solves level
1 by typing. An ordinary build leaves the demo out entirely.

```sh
VITE_SUDOKU_AUTOPLAY=solve npm run build:screenkit
```

Verified 2026-12-20 on macOS. Each screen was captured at 1280×720, 1280×800, 640×480, 720×720 and
960×544 (`screenkit-host --window --size WxH`), and the music measured in the output. Also: every screen captured, and level 1 solved to the complete screen,
with a clean log. Persistence was checked across four separate launches: a paused game came back as
Continue, and a solved level came back as "1 of 10 solved" with level 2 next.
