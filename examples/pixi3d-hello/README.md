# Pixi3D hello world

[Pixi3D](https://pixi3d.org) on PixiJS 7, run on ScreenKit: a lit, physically based scene under a 2D
Pixi HUD.

- a gold cube turning in the middle, and a ring of spheres from rough to polished and from plastic
  to metal, on a floor, lit by a sun and a warm lamp with Pixi3D's own PBR shading;
- Pixi3D's orbit camera: **drag** to orbit, **scroll** to zoom, or the **arrow keys** and **+/-** on a
  keyboard or TV remote;
- **click or tap** a shape to change its colour: Pixi3D's picking renders the scene's ids into a small
  framebuffer and reads back the one under the pointer (`readPixels`);
- the panel is ordinary Pixi 2D (`Graphics` and `Text`) drawn over the 3D.

```sh
npm install
npm run dev               # the browser build, http://localhost:5182
npm run build:screenkit   # -> app.skpkg
../../runtime/build/macos/screenkit-host --window app.skpkg
npx screenkit build tvos  # the Apple TV simulator app, in dist-tvos/
```

Verified 2026-12-21:
- **macOS:** the scene renders; drag, scroll and clicks work, and every click picked the shape under
  the pointer (the cube and three different spheres).
- **The Apple TV simulator** (`screenkit build tvos`): the scene at 1080p, the arrow keys orbiting the
  camera, and the generated app icon on the home screen.

## Two things to know

- **PixiJS 7, not 8.** Pixi3D supports PixiJS 5 and 7 (`pixi3d/pixi7`), and was last released in
  December 2023. This example depends on `pixi.js@7` on its own; the other Pixi examples stay on 8.
- **No environment map**, so a fully metallic surface reflects nothing and reads as dark. The metals
  here are partly metallic. An image-based-lighting environment (Pixi3D's `ImageBasedLighting`) would
  allow full metal.

The pointer input it uses (mouse, wheel, touch, as the DOM's events) is the runtime's own:
`runtime/js/README.md`, "Pointer input".
