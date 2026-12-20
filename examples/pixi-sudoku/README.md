# Sudoku for the TV (PixiJS)

A complete little TV game in PixiJS 8, played with a remote:

- **Menu:** Play (the next unsolved level), Levels, Quit.
- **Level list:** ten levels from *Warm-up* (44 clues) to *Expert* (26). Each level unlocks when the
  one before it is solved, and shows its best time once solved.
- **Board:** a cursor you move with the arrows. OK opens a number picker (1-9 and Clear). A
  keyboard's digits type straight in. Same numbers, the row, the column and the box are
  highlighted, and conflicts and wrong numbers turn red.
- **Side panel:** the timer, mistakes, cells left, and Hint, Restart and Menu buttons. Right from
  the last column moves the focus there.
- **Back pauses** with Resume, Restart, Levels and Quit to menu. Back on the menu quits.
- **Level complete:** your time and mistakes, then Next level, Levels or Menu.
- **Sound** through `@pixi/sound` (Web Audio): a click to move, a chime to place, a buzz for a
  mistake, a fanfare to win.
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

Quit calls `window.close()`. On Android TV that finishes the app. In a desktop window or a browser
tab nothing can close it, so the game says goodbye instead.

## Where things come from

- `src/levels.json` is made by `npm run levels` (`scripts/make-levels.mjs`). The generator is
  seeded, so the same ten puzzles come out every time, and each one is checked to have exactly one
  solution.
- The sounds come from `node ../../tools/sounds/make-sounds.mjs public/assets chime click error win`.
- The font is Lato Black as an MSDF atlas (SIL Open Font License), the same one `pixi-hello` uses.

## Demo mode

A build with `VITE_SUDOKU_AUTOPLAY` set presses the remote's keys by itself (`src/autoplay.js`).
That shows any screen without a remote: `levels`, `picker`, `pause`, or `solve`, which solves level
1 by typing. An ordinary build leaves the demo out entirely.

```sh
VITE_SUDOKU_AUTOPLAY=solve npm run build:screenkit
```

Verified 2026-12-20 on macOS: every screen captured, and level 1 solved to the complete screen,
with a clean log. Persistence was checked across four separate launches: a paused game came back as
Continue, and a solved level came back as "1 of 10 solved" with level 2 next.
