# dr_libs (dr_wav, dr_mp3), vendored

Two single-file decoders behind `decodeAudioData`'s WAV and MP3 support
(`runtime/core/src/audio/AudioDecoders.cpp` is the only file that includes them). Taken whole, with no
patches, from one upstream commit and pinned by sha256 in `tools/vendor/audio-decoders.sh`.

| | |
|---|---|
| Upstream | https://github.com/mackron/dr_libs |
| Commit | `dfbebc36e7a17a0f9511798c1bd77d96f0e74413` (master, 2026-11-26) |
| Licence | public domain (Unlicense) or MIT No Attribution -- see `LICENSE` |

Never hand-edit this tree: change the pin and run `sh tools/vendor/audio-decoders.sh`. The build runs
`--check` at configure time, and so does the `audio-decoders-vendor` ctest row.
