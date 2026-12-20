# Solid TV hello world

An ordinary [Solid TV](https://solidtv.dev) app (SolidJS for Lightning, `@solidtv/solid`), built with
Vite and run on ScreenKit. `src/index.jsx` shows a title, then a `Row` of five tiles that the remote's
arrow keys move through. The focused tile grows through its `$focus` style, and a Solid signal shows
its name.

```sh
npm install
npm run dev               # the browser build, http://localhost:5177
npm run screenkit:dev     # live in a ScreenKit window, with Vite's HMR
npm run build:screenkit   # vite build (vite.screenkit.config.js) -> dist-screenkit/, screenkit bundle -> app.skpkg/
../../runtime/build/macos/screenkit-host --window app.skpkg
```

`vite.screenkit.config.js` was written by `screenkit init`. The app's own `vite.config.js` is the
usual Solid TV setup: `vite-plugin-solid` in universal mode, pointed at `@solidtv/solid`.

Verified 2026-12-20 on macOS: a clean log, and a window capture shows the title, the subtitle and
the five tiles, with the first one focused and scaled.

## Two things specific to a TV runtime

- **Text comes from an MSDF atlas**, `public/fonts/Lato-Regular.msdf.{json,png}` (Lato, SIL Open Font
  License; see `OFL.txt`). Lightning draws it on the GPU. It is the atlas Blits generates for
  `examples/lightning3-blits`.
- **The app is laid out at 1080p and scaled to the screen**, through
  `deviceLogicalPixelRatio = window.innerHeight / 1080`. Solid TV's starter sets the same value per
  device: 0.6667 for 720p, 2 for 4K.

Solid TV warns that it has no image workers, because ScreenKit has no Web Workers. Images then load
on the main thread, and this app has none.
