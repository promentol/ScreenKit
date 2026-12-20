---
title: "Saving data: localStorage"
description: localStorage persists on the device -- NSUserDefaults on Apple TV and macOS, the app's private files on Android and Linux -- one store per app, with the browser's interface and quota errors.
---

`localStorage` and `sessionStorage` have the browser's interface: `length`, `key()`, `getItem()`,
`setItem()`, `removeItem()`, `clear()`, and named properties (`localStorage.score = 3`). Game saves,
settings and progress work as they do on the web, and **`localStorage` persists on the device**:

| Platform | Where it is kept |
|---|---|
| Apple TV, macOS | `NSUserDefaults`. A tvOS app has no lasting files of its own, only caches the system may purge, so the defaults database is what survives. |
| Android TV, Fire TV | a file in the app's private data directory |
| Linux, Batocera | a file under `$XDG_DATA_HOME` |

- **One store per app**, keyed by the package's `id`, which `screenkit bundle` writes from
  `package.json`'s `name`. A page from a dev server is keyed by the server's host, so development
  never touches the installed app's store.
- **Every write lands whole.** The store is written on every change; file stores go to a temporary
  file renamed into place, so a crash leaves the previous store.
- **Quota:** 5 M characters (keys plus values), 256 K on Apple TV. Past that, `setItem` throws
  `QuotaExceededError` and changes nothing.
- **`sessionStorage`** is the same interface, in memory, for the life of the app.
- **A sandboxed `<iframe>`** without `allow-storage` has no `localStorage`; reading it throws
  `SecurityError`, as in a browser.
- **Not provided:** IndexedDB, and the `storage` event (an app has one document).

[Sudoku](/examples/pixi-sudoku/) keeps solved levels, best times, its settings and the game in
progress this way, and offers Continue after a restart.
