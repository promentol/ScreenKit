---
title: Audio
description: Web Audio over a native audio graph, every node but script-run ones, and <audio> through the platform's own player. Phaser, @pixi/sound, Howler.js and KAPLAY play as they do in a browser.
---

Web Audio works as browsers implement it, apart from script-run audio. The object model is
JavaScript; the graph is native and renders in 128-frame quanta on its own thread, so sound never
waits on your frame.

| | |
|---|---|
| Contexts | `AudioContext` (48 kHz, starts `running`: a TV has no gesture to wait for), `OfflineAudioContext` |
| Sources | `AudioBufferSourceNode`, `OscillatorNode` (every type and `PeriodicWave`, band-limited), `ConstantSourceNode`, `MediaElementAudioSourceNode` |
| Processing | `GainNode`, `StereoPannerNode`, `BiquadFilterNode` (all eight types), `IIRFilterNode`, `DelayNode`, `DynamicsCompressorNode`, `WaveShaperNode`, `ConvolverNode`, `ChannelSplitterNode`, `ChannelMergerNode`, `PannerNode` and `AudioListener` |
| Analysis | `AnalyserNode`: time-domain and frequency data |
| Params | `AudioParam`: every automation method, a-rate and k-rate, and modulation from connected nodes |
| Decoding | `decodeAudioData` for WAV, MP3 and Ogg Vorbis, the same decoders on every platform |

**`<audio>`** and `new Audio(src)` play through the platform's player, the one `<video>` uses:
AVPlayer on Apple, ExoPlayer on Android, libvlc on Linux. You get all of `HTMLMediaElement`, and an
element can be routed into the graph with `createMediaElementSource`.

## Engines that play as they do in a browser

| Library | Example |
|---|---|
| Phaser (Web Audio) | [Phaser hello world](/examples/phaser-hello/) |
| `@pixi/sound` | [Sudoku](/examples/pixi-sudoku/): effects and looping music, each switchable |
| Howler.js, both its Web Audio and `html5` paths | [Howler hello world](/examples/howler-hello/) |
| KAPLAY, sounds and `loadMusic` | [KAPLAY hello world](/examples/kaplay-hello/) |

## Where it differs from a browser

- HRTF panning renders as equal-power, and `PannerNode` computes its position once per quantum.
- `DynamicsCompressorNode` has no look-ahead; `WaveShaperNode`'s oversampling is linear.
- A cycle with no `DelayNode` in it is muted, as the spec says.
- With no audio device, an `AudioContext` still runs silently on the clock, and sources still end on time.
- A paused app is silent, and its contexts' clocks stand still.

**Not provided:** `AudioWorklet` and `ScriptProcessorNode` (script-run audio needs JavaScript on the
audio thread), the `MediaStream` nodes and `webkitAudioContext`. They are `undefined`, so an engine
that feature-detects falls back. Opus is not decoded.
