# Howler.js hello world

[Howler.js](https://howlerjs.com) on ScreenKit, exercising both of its paths:
- a chime through Web Audio (Howler's default), once a second;
- background music with `html5: true`, through an `<audio>` element.

The screen pulses with the chime, using nothing but a WebGL clear colour.

```sh
npm install
npm run dev               # the browser build, http://localhost:5179
npm run build:screenkit   # -> app.skpkg
../../runtime/build/macos/screenkit-host --window app.skpkg
sh ../../tools/audio-examples.sh howler-hello   # proves both play
```

The sounds are synthesized by `node ../../tools/sounds/make-sounds.mjs public chime music`, so no
third-party audio is committed.

## What running it took

Howler's `html5` path loads `/music.wav` from the package through an `<audio>` element. That found a
runtime bug, fixed in the runtime: a package asset passed to the platform player kept its leading
`/`, and the confinement check read it as a path on the filesystem ("no such asset"). `<video>`
from the package had the same bug; the media rows only ever played over HTTP.
