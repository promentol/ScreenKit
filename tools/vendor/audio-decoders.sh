#!/bin/sh
# Vendor the audio decoders behind decodeAudioData into runtime/third_party/:
#
#   dr_libs/     dr_wav.h, dr_mp3.h   mackron/dr_libs   (public domain or MIT-0)
#   stb_vorbis/  stb_vorbis.c         nothings/stb      (public domain or MIT)
#
# Each is a single file taken whole from one upstream commit and pinned by the
# sha256 of the file itself -- the shape of tools/vendor/httplib.sh, without a
# patch table: these are used exactly as upstream ships them.
#
#   sh tools/vendor/audio-decoders.sh           re-import at the pinned commits
#   sh tools/vendor/audio-decoders.sh --check   verify the tree matches the pins; write nothing
#
# To bump: put a new commit in the pin block, run with --print to see the new
# sha256s, put them in the block, then re-run with no arguments.
#
# The tree is never hand-edited (Architecture.md 10.3): a change is a new pin
# here and a re-run. `--check` is what runtime/cmake/AudioDecodersVendored.cmake
# runs at configure time, so a hand-edit fails the build rather than shipping.
set -eu

# ---- the pins ---------------------------------------------------------------
# Commits, never tags or branches: an object cannot be moved. The sha256s are
# what actually decide. Both were master on 2026-12-20.
DRLIBS_REPO="mackron/dr_libs"
DRLIBS_COMMIT="dfbebc36e7a17a0f9511798c1bd77d96f0e74413"
STB_REPO="nothings/stb"
STB_COMMIT="21866938dc8288aec83f31bb02e655a0d3847cd7"

# dir/file  repo  commit  upstream-path  sha256
FILES="
dr_libs/dr_wav.h        $DRLIBS_REPO $DRLIBS_COMMIT dr_wav.h      b5e762adf507b1d7ed02bc479475b5520a80522f32fa8e25701c4279e50f5969
dr_libs/dr_mp3.h        $DRLIBS_REPO $DRLIBS_COMMIT dr_mp3.h      bd539c0cafee96a73b6075607aa3caae375ca1eda7eeb8479b87b33b16212570
dr_libs/LICENSE         $DRLIBS_REPO $DRLIBS_COMMIT LICENSE       dd1c647e6f767f8ff4b2dfae0fed314726600a01e0cf1ef556afddd5fa96ff15
stb_vorbis/stb_vorbis.c $STB_REPO    $STB_COMMIT    stb_vorbis.c  97a8febc738e6a29fafc8d8bc557c7f17ad3db7ba6544485f59395cc6008b764
stb_vorbis/LICENSE      $STB_REPO    $STB_COMMIT    LICENSE       eb36e45c704dd0b59730115523e089b051852625b4db0a6fe76c991900af20e7
"

ROOT=$(cd "$(dirname "$0")/../.." && pwd)
OUT="$ROOT/runtime/third_party"

MODE=import
case "${1:-}" in
    "") ;;
    --check) MODE=check ;;
    --print) MODE=print ;;
    -h|--help) sed -n '2,20p' "$0" | sed 's|^# \{0,1\}||'; exit 0 ;;
    *) echo "unknown argument: $1" >&2; exit 64 ;;
esac

if command -v shasum >/dev/null 2>&1; then
    sha256() { shasum -a 256 "$1" | cut -d' ' -f1; }
elif command -v sha256sum >/dev/null 2>&1; then
    sha256() { sha256sum "$1" | cut -d' ' -f1; }
else
    echo "neither shasum nor sha256sum is on PATH" >&2
    exit 1
fi

say() { printf '>>> %s\n' "$*"; }

# --check reads only what is already here: it must work offline.
if [ "$MODE" = check ]; then
    failed=0
    echo "$FILES" | while read -r path repo commit upstream want; do
        [ -n "$path" ] || continue
        if [ ! -f "$OUT/$path" ]; then
            echo "missing $OUT/$path -- run: sh tools/vendor/audio-decoders.sh" >&2
            echo fail
            continue
        fi
        got=$(sha256 "$OUT/$path")
        if [ "$got" != "$want" ]; then
            echo "$OUT/$path does not match the pin ($repo@$commit)" >&2
            echo "  expected $want" >&2
            echo "  found    $got" >&2
            echo "  vendored code is never hand-edited: re-run sh tools/vendor/audio-decoders.sh" >&2
            echo fail
        fi
    done | grep -q fail && failed=1
    [ "$failed" = 0 ] || exit 1
    say "audio decoders: dr_wav.h, dr_mp3.h (dr_libs ${DRLIBS_COMMIT%"${DRLIBS_COMMIT#???????}"}) and stb_vorbis.c (stb ${STB_COMMIT%"${STB_COMMIT#???????}"}) match the pins"
    exit 0
fi

tmp=$(mktemp -d)
trap 'rm -rf "$tmp"' EXIT INT TERM

echo "$FILES" | while read -r path repo commit upstream want; do
    [ -n "$path" ] || continue
    mkdir -p "$tmp/$(dirname "$path")"
    curl -fsSL -o "$tmp/$path" "https://raw.githubusercontent.com/$repo/$commit/$upstream"
    got=$(sha256 "$tmp/$path")
    if [ "$MODE" = print ]; then
        printf '%-24s %s\n' "$path" "$got"
    elif [ "$got" != "$want" ]; then
        echo "checksum mismatch for $upstream at $repo@$commit: $got" >&2
        exit 1
    fi
done

[ "$MODE" = print ] && exit 0

for dir in dr_libs stb_vorbis; do
    mkdir -p "$OUT/$dir"
    for f in "$tmp/$dir"/*; do cp "$f" "$OUT/$dir/"; done
done
say "audio decoders written to $OUT/{dr_libs,stb_vorbis}"
sh "$0" --check
