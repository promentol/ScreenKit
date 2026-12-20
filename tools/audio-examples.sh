#!/bin/sh
# End to end: every example that makes sound really makes it.
#
# Each example is built (`screenkit build`), then run in a ScreenKit window for a
# few seconds on SDL's `disk` audio driver, which writes what the device would
# have played to a file instead of the speakers. The row passes when:
#   - the log names what the app played ("[sound] ..." lines the examples print),
#   - the log has no error,
#   - and, for sound that goes through Web Audio, the written output is not
#     silence (its RMS is above a threshold).
# <audio> plays through the platform player (AVPlayer here), which the disk
# driver does not see: that path is proven by its `[sound]` line, printed from
# the element's own `play` event.
#
#   sh tools/audio-examples.sh                 every example below
#   sh tools/audio-examples.sh phaser-hello    one of them
#   HOST=<screenkit-host> SECONDS_EACH=6 sh tools/audio-examples.sh
set -eu

ROOT=$(cd "$(dirname "$0")/.." && pwd)
HOST=${HOST:-$ROOT/runtime/build/macos/screenkit-host}
SECONDS_EACH=${SECONDS_EACH:-6}
TMP=$(mktemp -d "${TMPDIR:-/tmp}/screenkit-audio.XXXXXX")
trap 'rm -rf "$TMP"' EXIT INT TERM

# example | the [sound] lines it must print (|-separated) | minimum RMS of the Web Audio output
EXAMPLES="
phaser-hello|phaser: WebAudioSoundManager playing chime|0.01
pixi-hello|pixi: @pixi/sound (Web Audio) playing chime|0.01
howler-hello|howler: chime playing through Web Audio|howler: music playing through <audio>|0.01
kaplay-hello|kaplay: music playing (paused=false)|0
"

[ -x "$HOST" ] || { echo "no screenkit-host at $HOST (cmake --build runtime/build/macos)" >&2; exit 1; }

echo "$EXAMPLES" | while IFS= read -r row; do
  [ -n "$row" ] || continue
  name=${row%%|*}
  if [ $# -gt 0 ] && [ "$1" != "$name" ]; then continue; fi
  rest=${row#*|}
  min=${row##*|}
  needles=${rest%|*}
  dir="$ROOT/examples/$name"
  log="$TMP/$name.log"
  raw="$TMP/$name.raw"

  printf '%-16s build ... ' "$name"
  if ! (cd "$dir" && npm run --silent build:screenkit >"$TMP/$name.build" 2>&1); then
    echo "FAILED to build"; tail -20 "$TMP/$name.build"; exit 1
  fi

  printf 'run %ss ... ' "$SECONDS_EACH"
  SDL_AUDIO_DRIVER=disk SDL_AUDIO_DISK_OUTPUT_FILE="$raw" "$HOST" --window "$dir/app.skpkg" >"$log" 2>&1 &
  pid=$!
  sleep "$SECONDS_EACH"
  kill "$pid" 2>/dev/null || true
  wait "$pid" 2>/dev/null || true

  problems=""
  old=$IFS
  IFS='|'
  for needle in $needles; do
    grep -qF "[sound] $needle" "$log" || problems="$problems missing \"[sound] $needle\";"
  done
  IFS=$old
  if grep -E '\] error:|\[sound\].*failed' "$log" >/dev/null; then
    problems="$problems errors in the log;"
  fi
  rms=$(node -e '
    const fs = require("fs");
    let b; try { b = fs.readFileSync(process.argv[1]); } catch { console.log(0); process.exit(0); }
    const f = new Float32Array(b.buffer, b.byteOffset, Math.floor(b.length / 4));
    let s = 0; for (const v of f) s += v * v;
    console.log(f.length ? Math.sqrt(s / f.length).toFixed(4) : 0);
  ' "$raw")
  if [ "$(node -e "console.log(+process.argv[1] >= +process.argv[2])" "$rms" "$min")" != "true" ]; then
    problems="$problems Web Audio output RMS $rms below $min;"
  fi

  if [ -z "$problems" ]; then
    echo "ok (Web Audio RMS $rms)"
  else
    echo "FAILED:$problems"
    grep -E '\[sound\]|error' "$log" | head -20
    exit 1
  fi
done
