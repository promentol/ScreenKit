---
title: Howler.js hello world
description: Howler.js through both of its paths -- Web Audio, and an <audio> element -- with the screen pulsing to the sound.
sidebar:
  order: 13
---

[Howler.js](https://howlerjs.com) on ScreenKit, exercising both of its paths:
- a chime through Web Audio, Howler's default, once a second;
- background music with `html5: true`, through an `<audio>` element and the platform's own player.

The screen pulses with the chime, using nothing but a WebGL clear colour.

## What running it took

Howler's `html5` path loads its music from the package through an `<audio>` element. That found a
runtime bug: a package asset handed to the platform player kept its leading `/`, and was refused as
a path outside the package. `<video>` from a package had the same bug, fixed with it.

`tools/audio-examples.sh` runs this app with Phaser, `@pixi/sound` and KAPLAY and checks that each
one's output is not silent. See [Audio](/guides/audio/).
