# Blits L3 Example App

## Getting started

Clone this repository and run `npm install` in the project root.

Then run `npm run dev` to start the dev server and open the URL printed in your terminal to check the App.

This Blits L3 Example App contains a demo of a TMDB integration. Head over to https://developers.themoviedb.org/3/getting-started/introduction to get your own TMDB API key and paste it inside a `.env` file (following the example in `.example.env`). To use your own TMDB API key, you also need to change `VITE_TMDB_BASE_URL` in your `.env` file to `https://api.themoviedb.org/3`.

You can also take a look at the [hosted version](http://blits-demo.lightningjs.io) of this App.

## Visual Regression Test


[BackstopJS](https://github.com/garris/BackstopJS) is a tool that facilitates automated visual regression testing for responsive web user interfaces.
It accomplishes this by comparing DOM screenshots over time.

### Setup

To get started with BackstopJS, follow these steps:

1. Run the App via the command: `npm run start:test` or `NODE_ENV=testing npm run dev`
2. Run `npm test` to test the App against the reference bitmaps.


> Note: To ensure consistency regarding the performance of the app while creating the reference bitmaps or running the tests, `asyncCaptureLimit` should be set to `1` in the `backstop.cjs` file. This will ensure that the tests are run sequentially and not in parallel (so concurrency won't affect the performance of the app).

> Note: The default host and port of the dev server is `http://localhost:5173`. If you are running the app on a different host or port, you should update `TEST_HOST` and `TEST_PORT` in the `.env` file. Or you can directly modify the `backstop.cjs` file.

### Creating Reference Bitmaps

To create reference bitmaps for visual regression testing, use the following command in the terminal:

```bash
npm run test:reference
```

This command will remove any existing reference snapshots and generate new ones based on the provided configuration `URL` in the previous section.


### Creating Test Bitmaps

Generate test bitmaps by using the following command in the terminal:

```bash
$ npm test
```

This command will produce a new set of bitmaps in the `bitmap_test/<timestamp>` folder. After bitmap generation is complete,
a report comparing the most recent bitmaps against the reference will be displayed.


### Browser Options

BackstopJS supports both Puppeteer and Playwright. The existing reference bitmaps were created using Puppeteer with its default browser (Chrome headless). Changing browser settings may change page load and animation timings so after a change reference bitmaps might not match with test bitmaps. In that case, reference bitmaps should be generated again.


If you want to modify browser configuration, use the following settings in your `backstop.cjs` file:

To use webkit:


```json
"engine": "playwright",
"engineOptions": {
    "args": ["--no-sandbox"],
    "browser": "webkit"
},

```

### Debugging

In case you prefer to visually monitor your application's state during the tests, you can enable the debug window using the following setting:

```json
"debugWindow": true
```

## Bugs or issues?

If you find any bugs or issues, please feel free to file a GitHub issue or open a PR.


## ScreenKit

_Added by ScreenKit; not part of the upstream app._

`vite.screenkit.config.js` is this app's own `vite.config.js` plus `@screenkit/vite-plugin`, so the
browser build is unchanged. `npm run build:screenkit` builds `dist-screenkit/` and packs it into
`app.skpkg/` with `screenkit bundle`, including the lazily imported `/demos/loading` page.

```sh
npm run build:screenkit
../../runtime/build/macos/screenkit-host --window app.skpkg
```

On the tvOS simulator the Portal home screen renders at 60 fps with no errors: text in all
four MSDF fonts (the `opensans` web font is loaded from its MSDF atlas), gradients, and the
transparent Blits logo.

Remote, keyboard and gamepad input work: arrows move focus one card at a time, Enter opens a
page (the Intro animation plays), and back returns to the Portal. Delete is back from a Mac
keyboard; with a keyboard attached on tvOS the host forwards the remote's presses itself (see
`runtime/README.md`, *Input*). `SCREENKIT_LOG_INPUT=1` logs each key the app receives.

The window stays open while the app waits for input; close it (or Ctrl-C) to quit.

Changes to this app for ScreenKit, each marked in the source with a `ScreenKit:` comment:

- **Video player page commented out** (`src/App.js`, `src/pages/Portal.js`). shaka-player needs
  `<video>` and Media Source Extensions (M8) and ran into missing APIs as soon as it was imported.

Changes to `package.json` alone, which the source does not show:

- **`@screenkit/cli` and `@screenkit/vite-plugin` are workspace dependencies** (`"*"`) rather than
  relative `file:` paths, since this app is a workspace of the ScreenKit monorepo.
- **`backstopjs` and its `test` / `test:reference` scripts are removed.** It is upstream's visual
  regression suite, it needs a browser ScreenKit does not have, nothing here ever ran it, and it was
  the only source of high-severity advisories in the whole workspace (a vulnerable `extract-zip`
  under puppeteer). Run it from a clone of the upstream app if you need it.

Not working yet:

- **Remote content.** The TMDB page and the remote images on the Images, MemoryGame and ShadersCustom
  pages need network access; `fetch`/XHR/`Image` read only files inside the package.
- **Firebolt page.** It needs `WebSocket` and a Firebolt device.
