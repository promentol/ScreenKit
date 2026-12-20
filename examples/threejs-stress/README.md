# three.js stress test

How much 3D a device holds at its display rate, and what the JavaScript costs
per frame. Pure three.js and WebGL: the progress is drawn as WebGL bars (one
per phase, filling with the load that held, and a rate bar that is green while
the target holds). No 2D canvas, whose software rendering would itself be the
load on a TV stick.

```sh
npm run build:screenkit                       # app.skpkg
npm run screenkit:run                         # this Mac
sh ../../tools/android/android.sh run threejs-stress 300   # an Android TV device
```

The baseline is two seconds of an empty scene; the target is 90% of its rate,
at most 54 fps. Each phase grows its load about 30% a second while the target
holds, and ends after two slow seconds:

| Phase | Load | What it measures |
|---|---|---|
| meshes | separate cubes, a draw call each | three.js's own per-object work |
| instanced | one InstancedMesh, every matrix recomposed in JS | JS math through `Object3D` |
| physics | balls colliding in a grid, matrices written directly | plain JS math |
| particles | one Points cloud, every position moved in JS | JS loops and buffer uploads |

The log has a `stress(three): ...` line a second and one `result {json}` at the
end. `VITE_PHASES=meshes,physics` runs only those phases.

## Chromecast with Google TV HD (2026-12-20)

32-bit ARM (Cortex-A35), Mali-G31, Android 14; Hermes, bytecode compiled ahead
of time, interpreted, no JIT. Baseline 55 fps, target 50.

| Phase | Held at 50 fps | JS per frame |
|---|---|---|
| meshes | 43 meshes | 0.7 ms update + 13 ms three.js render |
| instanced | 550 instances | 10.2 ms |
| physics | 818 balls | 10.6 ms |
| particles | 4,827 particles | 12.7 ms |

Every phase ends when the JavaScript reaches 10-13 ms a frame: on this stick
the interpreter is the limit, not the GPU.
