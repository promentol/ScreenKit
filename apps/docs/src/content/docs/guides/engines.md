---
title: "Engines: Hermes and SpiderMonkey"
description: Your JavaScript is compiled to bytecode before it reaches the device. Hermes then interprets it; SpiderMonkey adds a JIT. Which one a build uses, and why.
---

Your JavaScript is never parsed on the device. `screenkit build` compiles it into bytecode on your
machine, so the device loads that bytecode and starts running it straight away. What differs is what
happens after that:

- **Hermes** stays an interpreter: no machine code is generated on the device.
- **SpiderMonkey is a hybrid.** The ahead-of-time half happens at build time, when your code becomes
  a **stencil**, SpiderMonkey's intermediate bytecode. The just-in-time half happens on the device,
  where its JIT compiles the hot code to machine code as it runs.

Neither engine compiles your JavaScript to native machine code ahead of time.

## Which engine a build uses

| Platform | Default | Why |
|---|---|---|
| Apple TV, iOS | **Hermes, always** | Apple allows no JIT outside its own browser engine |
| PlayStation, Xbox, Nintendo Switch | **Hermes** | the consoles forbid generating executable code at run time |
| Linux, Android, macOS, Windows | **SpiderMonkey** where it is built, else Hermes | JIT is allowed, and games gain the most from it |

SpiderMonkey is built for **Linux arm64** today. Elsewhere a build that only defaulted to it uses
Hermes and says so in its output; a build that asked for SpiderMonkey by name stops with the reason.

Choose per app, or per platform, in `package.json`:

```json
{ "screenkit": { "engine": "hermes" } }
{ "screenkit": { "engine": { "linux": "spidermonkey", "android": "hermes" } } }
```

or for one build: `screenkit build linux --engine hermes`. Asking for SpiderMonkey on Apple TV or
iOS is an error.

## Apps or games

- **An app** (a TV UI, a streaming app, a launcher) spends most of its time waiting for the remote.
  What matters is a quick start and low memory: **Hermes**.
- **A game** with real logic, physics or thousands of sprites is CPU-bound in JavaScript:
  **SpiderMonkey** where the platform allows a JIT.

| | **Hermes** | **SpiderMonkey** |
|---|---|---|
| Built ahead of time | Hermes bytecode (`app.hbc`) | a stencil (`app.stencil`), or the source |
| On the device | a fast interpreter, no machine code, low memory | an interpreter first; hot code moves up to the Baseline JIT, then the optimizing WarpMonkey JIT |
| Memory, `phaser-hello` on a Raspberry Pi | 55 MB | 81 to 85 MB |

Your app does not change between engines: both sit behind the same JSI interface, so the DOM shim,
WebGL, networking and media are identical. One package can carry both bytecodes
(`screenkit bundle --spidermonkey=eager`).

## Measured

On a Raspberry Pi running Batocera:
- SpiderMonkey's JIT ran Phaser-shaped JavaScript **5 to 10 times faster** than the Hermes interpreter.
- Startup to a ready `phaser-hello`: SpiderMonkey with an eager stencil 2.2 to 2.6 s, Hermes 2.6 to
  3.3 s, SpiderMonkey from source 4.5 s.

On a Chromecast with Google TV HD (32-bit ARM, Hermes, no JIT), the
[three.js stress test](/examples/threejs-stress/) stops growing every phase when the JavaScript
reaches 10 to 13 ms a frame: on cheap TV hardware the interpreter, not the GPU, is the limit. That is
the case a JIT is for, and why SpiderMonkey for Android is next.
