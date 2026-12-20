# KAPLAY hello world

An ordinary [KAPLAY](https://kaplayjs.com) game, built with Vite and run on ScreenKit. `src/main.js` is
plain KAPLAY:
- a bean you move with the arrow keys, a gamepad's d-pad or its left stick;
- stars to collect, each playing a short chirp through Web Audio, pitched up as the score grows;
- a score counter;
- background music through `loadMusic`. KAPLAY plays it with an `<audio>` element routed into Web Audio by `createMediaElementSource`.

```sh
npm install
npm run dev               # the browser build, http://localhost:5178
npm run screenkit:dev     # live in a ScreenKit window, with Vite's HMR
npm run build:screenkit   # vite build (vite.screenkit.config.js) -> dist-screenkit/, screenkit bundle -> app.skpkg/
../../runtime/build/macos/screenkit-host --window app.skpkg
```

`vite.screenkit.config.js` was written by `screenkit init`.

Verified 2026-12-20 on macOS: a clean log, and a window capture shows the title, the bean, three
stars and the score at 720p.

## Two things specific to a TV runtime

- **The game is laid out at 1080p and scaled to the screen** with KAPLAY's own `scale` option,
  `window.innerHeight / 1080`. KAPLAY's `letterbox` mode sizes the canvas from its parent's layout
  width, and ScreenKit has no layout engine, so that width is 0.
- **The sound is a WAV made by a script**: `public/star.wav` comes from
  `node scripts/make-star-sound.mjs`. `decodeAudioData` reads WAV, MP3 and Ogg Vorbis on every
  platform.

## What running it took

KAPLAY found two runtime gaps. Both were fixed in the runtime, not worked around in this app:

- **No Web Audio.** KAPLAY creates an `AudioContext` inside `kaplay()` and decodes its built-in sound
  at start, so it threw before the first frame. ScreenKit now has Web Audio over a native mixer
  (`runtime/js/README.md`, "Audio").
- **No `document.visibilityState`.** KAPLAY's loop skips every frame unless the page is `visible`, so
  the game loaded and then never drew. Page Visibility now follows the runtime's lifecycle.
