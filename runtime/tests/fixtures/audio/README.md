# Audio fixtures

The `audio-decode` row decodes these with the runtime's vendored decoders
(dr_mp3, stb_vorbis). Each is a 0.25 s, 440 Hz sine at -6 dB, made with ffmpeg:

```sh
ffmpeg -f lavfi -i "sine=frequency=440:sample_rate=44100:duration=0.25" -af "volume=-6dB" \
  -ac 1 -c:a libmp3lame -b:a 64k -id3v2_version 0 -write_xing 0 tone.mp3
ffmpeg -f lavfi -i "sine=frequency=440:sample_rate=44100:duration=0.25" -af "volume=-6dB" \
  -ac 2 -c:a libvorbis -q:a 2 tone.ogg
```

The WAV case needs no file: the row writes its WAV bytes in JavaScript.
