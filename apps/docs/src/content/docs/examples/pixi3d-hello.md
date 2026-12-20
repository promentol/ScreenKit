---
title: Pixi3D hello world
description: Pixi3D's physically based 3D on PixiJS 7 -- an orbit camera you drag, scroll and tap, picking by readPixels, and a 2D Pixi HUD over it, on macOS and the Apple TV simulator.
sidebar:
  order: 15
---

![A gold cube among six coloured spheres on a grey floor, lit from the side, under a dark panel titled Pixi3D on ScreenKit](../../../assets/examples/pixi3d-hello.png)

**What you are looking at:** [Pixi3D](https://pixi3d.org) on PixiJS 7. A turning cube and a ring of
spheres, from rough to polished and plastic to metal, lit by a sun and a warm lamp with Pixi3D's PBR
shading. Over it, an ordinary Pixi 2D panel.

## What it proves

- **3D on a 2D engine's renderer:** Pixi3D's own shaders, lights and depth buffer, sharing one WebGL
  context with Pixi's 2D drawing.
- **Pointer input** ([Input](/guides/input/)): Pixi3D's orbit camera listens for `mousedown`,
  `mousemove`, `mouseup`, `wheel` and the touch events on the canvas and `window`, as in a browser.
  Drag orbits, scroll zooms.
- **Picking:** clicking a shape changes its colour. Pixi3D renders object ids into a small framebuffer
  and reads the one under the pointer with `readPixels`, through Pixi's own event system.
- **A remote too:** the arrow keys orbit and +/- zoom, which is how it is driven on Apple TV.

It ran on macOS, where every click picked the right shape, and on the Apple TV simulator, built with
`screenkit build tvos`, with its generated app icon on the home screen.

## Where it stops

- **PixiJS 7:** Pixi3D supports PixiJS 5 and 7, not 8, and has not been released since December 2023.
  The example depends on `pixi.js@7`; the other Pixi examples stay on 8.
- **No environment map**, so a fully metallic surface reflects nothing and looks dark: the metals here
  are only partly metallic.
