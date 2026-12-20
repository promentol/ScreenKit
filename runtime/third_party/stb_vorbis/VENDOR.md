# stb_vorbis, vendored

The single-file Ogg Vorbis decoder behind `decodeAudioData`'s Ogg support
(`runtime/core/src/audio/AudioDecoders.cpp` is the only file that includes it). Taken whole, with no
patches, from one upstream commit and pinned by sha256 in `tools/vendor/audio-decoders.sh`.

| | |
|---|---|
| Upstream | https://github.com/nothings/stb |
| Commit | `21866938dc8288aec83f31bb02e655a0d3847cd7` (master, 2026-12-11) |
| Licence | public domain or MIT -- see `LICENSE` |

Never hand-edit this tree: change the pin and run `sh tools/vendor/audio-decoders.sh`. The build runs
`--check` at configure time, and so does the `audio-decoders-vendor` ctest row.
