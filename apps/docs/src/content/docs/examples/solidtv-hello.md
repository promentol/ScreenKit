---
title: Solid TV hello world
description: An ordinary Solid TV app (SolidJS for Lightning) -- a row of focusable tiles driven by the remote, with MSDF text on the GPU.
sidebar:
  order: 14
---

An ordinary [Solid TV](https://solidtv.dev) app, `@solidtv/solid`: a title, then a `Row` of five
tiles that the remote's arrow keys move through. The focused tile grows through its `$focus` style,
and a Solid signal shows its name. The Vite config is the usual Solid TV setup, `vite-plugin-solid`
in universal mode.

## Two things specific to a TV runtime

- **Text comes from an MSDF atlas** that Lightning draws on the GPU (Lato, SIL Open Font License).
- **Laid out at 1080p and scaled to the screen** through
  `deviceLogicalPixelRatio = window.innerHeight / 1080`, as Solid TV's starter does per device.

Solid TV warns that it has no image workers, because ScreenKit has no Web Workers; images then load
on the main thread.
