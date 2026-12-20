---
title: KAPLAY hello world
description: An ordinary KAPLAY game -- a bean, stars to collect, sound effects and music -- and the two runtime gaps it found.
sidebar:
  order: 12
---

A plain [KAPLAY](https://kaplayjs.com) game: a bean you move with the arrow keys, a d-pad or a
stick, stars to collect, each playing a chirp through Web Audio pitched up as the score grows, a
score counter, and background music through `loadMusic`.

## Two things specific to a TV runtime

- **Laid out at 1080p and scaled to the screen** with KAPLAY's own `scale` option,
  `window.innerHeight / 1080`. KAPLAY's `letterbox` mode sizes the canvas from its parent's layout,
  and ScreenKit has no layout engine.
- **The sound is a WAV made by a script**, and `decodeAudioData` reads WAV, MP3 and Ogg Vorbis on
  every platform.

## What running it took

KAPLAY found two runtime gaps, both fixed in the runtime rather than worked around in the app:
- **No Web Audio**: KAPLAY creates an `AudioContext` at start. ScreenKit now has
  [Web Audio over a native graph](/guides/audio/).
- **No `document.visibilityState`**: KAPLAY skips every frame unless the page is `visible`. Page
  Visibility now follows the app's lifecycle.
