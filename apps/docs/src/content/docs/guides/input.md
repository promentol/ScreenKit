---
title: 'Input: remotes, gamepads, mouse and touch'
description: Every remote arrives as a keyboard event; gamepads arrive as keys until your app claims them through the Gamepad API; a mouse or touch screen arrives as pointer, mouse and touch events.
---

Every platform's input arrives as **DOM keyboard events**, because SDL has already normalised the
hardware:

| Hardware | Arrives as |
|---|---|
| tvOS Siri Remote | arrows, `Enter` (select), `Escape` (Menu) |
| Android TV / Fire TV remote | arrows, `Enter` (D-pad centre), `AC Back`, media keys |
| macOS / Linux keyboard | a keyboard |
| Game controllers | keys, until you claim them (below) |

Each becomes a `keydown` / `keyup` with `key`, `code` and the legacy `keyCode` that TV frameworks
still key on — Blits and Lightning read 37–40 for the arrows, 13 for enter and 8 for back.

```js
window.addEventListener('keydown', (e) => {
  switch (e.key) {
    case 'ArrowRight': focusNext(); break
    case 'Enter':      activate();  break
    case 'Escape':     goBack();    break   // tvOS Menu, Android Back
  }
})
```

## Gamepads

Gamepads are the W3C Gamepad API in the `standard` mapping. `gamepadconnected` and
`gamepaddisconnected` are trusted `GamepadEvent`s at `window`, fired as tasks that a pause holds
rather than drops — a controller connecting is a fact the page needs after it resumes.

```js
window.addEventListener('gamepadconnected', (e) => {
  console.log(e.gamepad.index, e.gamepad.id)
})

function frame () {
  const [pad] = navigator.getGamepads()
  if (pad?.buttons[0].pressed) jump()
  requestAnimationFrame(frame)
}
```

:::caution[The claim is one-way and process-wide]
Your app's **first** `navigator.getGamepads()` claims the gamepads for the whole process. From then
on, gamepad buttons and sticks produce no key events, and whatever keys they were holding are
released. Keyboards and remotes are unaffected, and there is no way back.

This is what you want if you read pads directly — and a surprise if you called `getGamepads()` to
feature-detect. Don't probe with it.
:::

## Mouse and touch

A mouse, trackpad or touch screen arrives as the DOM's own events, in a browser's order, so a game
written for the web keeps its click and tap handling:

| Input | Events |
|---|---|
| Mouse move | `pointerover`/`pointerenter` and `mouseover`/`mouseenter` on entering a target, then `pointermove`, `mousemove`; `pointerout`/`mouseout` on leaving the window |
| Mouse press and release | `pointerdown`, `mousedown`, `pointerup`, `mouseup`, then `click` (`dblclick` on the second), `auxclick` and `contextmenu` for the other buttons |
| Wheel, trackpad scroll | `wheel`, in pixels (`deltaMode` 0), a notch being 100 |
| Touch | `pointerdown` + `touchstart`, `pointermove` + `touchmove`, `pointerup` + `touchend`; a tap then fires `mousedown`, `mouseup` and `click` |

- **Coordinates** are page pixels: the drawable's, wherever the window is and however it is scaled.
  `clientX`/`clientY`, `offsetX`/`offsetY` (against the target's rectangle) and `movementX`/`movementY`
  are all set.
- **The target** is the topmost canvas that paints under the point, else `<body>`. There is no
  layout engine, so an ordinary `<div>` or `<button>` is never hit: draw your UI in the canvas, as
  PixiJS, Phaser, KAPLAY and three.js do. A pressed pointer keeps its target until released, and
  `setPointerCapture` moves it.
- **Cancelling** `pointerdown` suppresses that press's mouse events; cancelling `touchstart` or
  `touchend` suppresses the tap's.
- **Touch is advertised only where there is a touch screen** (iPhone, iPad, Android phones and
  tablets, Linux handhelds with one): `navigator.maxTouchPoints` and `'ontouchstart' in window`, which
  is how libraries decide. A Mac's trackpad is a mouse. Moves are coalesced to one per frame, as a
  browser does.
- **TVs** have no pointer: the Siri Remote's touch surface and an Android TV remote stay keys.
- **`<iframe>`s:** the one on screen under a press gets it. The press focuses that instance (the
  page freezes, as for `iframe.focus()`) and arrives in the instance's own coordinates; from then
  every move, release and wheel goes to it directly. A press outside it hands focus back to the page,
  which hears that press. Over an instance that is not focused, the page sees only the `<iframe>`
  element's boundary events.

## Input follows focus

Keys go to the focused browsing context and to nothing else. When a launcher calls `focus()` on an
`<iframe>`, the launcher stops receiving input and the instance starts. A focus switch releases keys
that were held, the way a controller disconnecting mid-press does, so no context is left with a key
down it will never see go up.

## Leaving the app

`window.close()` calls the host's exit path where the host defines one — the Android host finishes the
activity. On tvOS, the Menu button at the app's root does not yet exit to the Home screen; the
JavaScript-visible way out is the app's own `window.close()` call rather than a guess about Back.
