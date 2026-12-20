---
title: Quickstart
description: Add ScreenKit to an existing Vite app, run it live in a ScreenKit window, then build the package a TV runs.
sidebar:
  order: 2
---

ScreenKit runs the app you already have. It never replaces your bundler or edits your config: it
**adds a second config beside yours**, and your browser build and its `dist/` stay exactly as they
were.

## 1. Add ScreenKit

From your app's root:

```sh
npx screenkit init
npm install
```

`init` finds the bundler your project uses and writes a ScreenKit config for it. For Vite that is
`vite.screenkit.config.js`, which imports your `vite.config.*` and layers ScreenKit's settings on
top. It also adds three npm scripts (`screenkit:dev`, `screenkit:build`, `screenkit:run`), the
`@screenkit/*` dev dependencies, and `.gitignore` entries for the build output.

Running it again changes nothing. The config is yours to edit, and `init` overwrites it only with
`--force`.

```sh
npx screenkit doctor
```

checks everything the other commands need, from your bundler's versions to whether the host can run
what the pinned `hermesc` compiles. It prints a one-line fix for anything that's wrong.

## 2. Develop live

```sh
npm run screenkit:dev        # screenkit dev
```

This starts your app's own `vite dev` with the ScreenKit config and opens a **ScreenKit window**
running the app from it, on the same runtime a TV runs. Save a file and the window shows the change:

- Vite does the watching and transforming. After an edit, only the modules it invalidated travel to
  the window again; everything else comes from the window's cache.
- A module that accepts HMR (`import.meta.hot.accept`) is updated in place. Anything else restarts
  the app in a fresh runtime, in the same window.
- A syntax error, a failed import or an unreachable server is drawn **on screen** and logged in your
  terminal. The next good save recovers.
- **⌘R** in the window reloads, as in a browser.

`console.*` from the app appears in the same terminal. `screenkit dev` also prints the server's LAN
address, which is what a ScreenKit host on another device connects to.

## 3. Build and run the package

```sh
npm run screenkit:run        # screenkit run macos
```

`run` builds with your bundler and the ScreenKit config, packs the output into `app.skpkg/`, and
runs the package in a ScreenKit window: exactly what ships. `screenkit build` does the first two
steps alone.

A `.skpkg` is a **directory**, not a zip: `manifest.json`, `app.hbc` and your assets. The packer
resolves the module graph at build time, compiles it to Hermes bytecode, and records a sha256 per
file. The host checks the manifest **before evaluating anything**, so a bytecode version it can't
run, or a file whose hash doesn't match, is refused with a message rather than a crash inside the
engine.

## Dev and release differ in one way that matters

In dev every `import()` works, because Vite resolves it live. In a package, an `import()` has to be
resolvable at build time, and the build fails if it isn't. Run `screenkit run macos` before you
ship, not only `screenkit dev`.

## What will fail the build, on purpose

The packer is strict where a browser would be forgiving, because there is no module loader at runtime
to recover with:

- **A dynamic `import()` it cannot resolve.** `import(variable)`, a template with holes, or a literal
  naming a chunk that is not in the build fails the build, naming the chunk and the call site. An
  `import()` with a literal argument that resolves to a real chunk is supported and packed like any
  other.
- **Passing the import context around.** Stored, destructured or handed to a function — an `import()`
  made through it would go unchecked.
- **Code Hermes cannot compile**, reported with `hermesc`'s first diagnostic against the chunk it
  came from.
- **A font without its MSDF atlas.**
- **`@vitejs/plugin-legacy` twice.** The generated config already leaves out a browser `legacy()`
  preset your own config brings.

:::note
`index.html` is read as a manifest of entry points. Anything beyond the polyfill and entry
`<script>`s is ignored — it is never rendered as markup.
:::

## Using Shaka Player

`shaka-player` — and every subpath of it — resolves to
[`@screenkit/shaka`](/reference/shaka/), which **mirrors Shaka Player 5's API** over the platform's
own player. Shaka's own code cannot run here (it feeds Media Source Extensions, and there are none),
but *your* code written against Shaka builds and runs unmodified: the same `Player`, the same
`configure` merge, the same networking-engine filters, the same events and the same error codes.

```js
import shaka from 'shaka-player'   // resolves to @screenkit/shaka

const player = new shaka.Player()
await player.attach(video)
await player.load('https://cdn.example/stream.mpd')
```

## Today's limits

- `dev` and `run` drive the **macOS** host. Android TV, tvOS and the Raspberry Pi still go through
  the device scripts in the repository (`tools/android/android.sh`, `tools/batocera/pi.sh`).
- The host comes from the ScreenKit repository's own build (`runtime/build/macos`) or from
  `--host` / `SCREENKIT_HOST`. A downloadable host is next.
- **Vite** projects are supported. A webpack or esbuild project is detected and named, but not built
  yet.
