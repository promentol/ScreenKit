#!/bin/sh
# The Linux host for one CPU, built in Docker, for `screenkit build linux`:
#
#   sh tools/linux/build.sh <x86_64|arm64|armhf> [hermes|spidermonkey] [novideo|video]
#
# Prints the build directory on its last line. Inside it: screenkit-host, the
# prelude, sdl/lib with the SDL3 and SDL3_ttf it was linked against, deps/ with
# every other library the host needs that a target system may lack (OpenSSL,
# FreeType, HarfBuzz, libstdc++...), and, with video, vlc-plugins/ -- what
# packages/cli/src/linux.js assembles into the app.
#
# `novideo` (the default, SCREENKIT_LINUX_MEDIA=OFF) links no libvlc, Wayland,
# libdrm or GBM, so the host starts on any distribution, handheld firmware or
# Flatpak runtime; `video` links them for <video>, for Batocera or a desktop
# with libvlc.
#
# Needs Docker; a CPU other than the Mac's runs under QEMU (Docker Desktop's
# binfmt), slowly the first time. The build trees stay in
# runtime/build/release-linux-<arch>[-sm], so the next build is incremental.
set -eu

ARCH=${1:?usage: build.sh <x86_64|arm64|armhf> [hermes|spidermonkey]}
ENGINE=${2:-hermes}
VIDEO=${3:-novideo}
HERE=$(cd "$(dirname "$0")" && pwd)
ROOT=$(cd "$HERE/../.." && pwd)
PREBUILTS=${SCREENKIT_PREBUILTS:-$HOME/.screenkit/prebuilts}

case "$ARCH" in
  x86_64) PLATFORM=linux/amd64 ;;
  arm64) PLATFORM=linux/arm64 ;;
  armhf) PLATFORM=linux/arm/v7 ;;
  *) echo "build.sh: unknown arch $ARCH (x86_64 | arm64 | armhf)" >&2; exit 2 ;;
esac
case "$ENGINE" in hermes|spidermonkey) ;; *) echo "build.sh: engine hermes or spidermonkey" >&2; exit 2 ;; esac
case "$VIDEO" in video) MEDIA=ON ;; novideo) MEDIA=OFF ;; *) echo "build.sh: video or novideo" >&2; exit 2 ;; esac
TARGET=linux-$ARCH

# SDL as tools/batocera/pi.sh pins it: the release the Linux host is tested with.
SDL_VERSION=3.2.18
SDL_SHA256=1a775bde924397a8e0c08bfda198926c17be859d0288ad0dec1dea1b2ee04f8f
TTF_VERSION=3.2.2
TTF_SHA256=63547d58d0185c833213885b635a2c0548201cc8f301e6587c0be1a67e1e045d

BUILD_NAME=release-linux-$ARCH
[ "$ENGINE" = spidermonkey ] && BUILD_NAME=$BUILD_NAME-sm
[ "$VIDEO" = video ] && BUILD_NAME=$BUILD_NAME-video
BUILD=$ROOT/runtime/build/$BUILD_NAME

say() { echo "[linux $ARCH] $*" >&2; }

say "prebuilts: hermes $TARGET"
node "$ROOT/tools/prebuilts/fetch.mjs" --dep hermes "$TARGET" >&2
if [ "$ENGINE" = spidermonkey ]; then
  say "prebuilts: SpiderMonkey $TARGET"
  sh "$ROOT/tools/spidermonkey/fetch.sh" "$TARGET" >&2
fi

IMAGE=screenkit-linux-build:$ARCH
say "toolchain image ($PLATFORM)"
docker build -q --platform "$PLATFORM" -t "$IMAGE" "$HERE" >/dev/null

say "build: SDL3 $SDL_VERSION, SDL3_ttf $TTF_VERSION, screenkit-host ($ENGINE) in $BUILD"
docker run --rm --platform "$PLATFORM" \
  -v "$ROOT:/screenkit" -v "$PREBUILTS:/prebuilts:ro" \
  -e BUILD_NAME="$BUILD_NAME" -e ENGINE="$ENGINE" -e TARGET="$TARGET" -e MEDIA="$MEDIA" \
  -e SDL_VERSION="$SDL_VERSION" -e SDL_SHA256="$SDL_SHA256" -e TTF_VERSION="$TTF_VERSION" -e TTF_SHA256="$TTF_SHA256" \
  "$IMAGE" sh -c '
    set -e
    B=/screenkit/runtime/build/$BUILD_NAME
    SDL=$B/sdl
    mkdir -p $B/src
    fetch() {  # url sha256 file
      if [ ! -f "$B/src/$3" ]; then
        curl -fsSL "$1" -o "$B/src/$3.part" && mv "$B/src/$3.part" "$B/src/$3"
      fi
      echo "$2  $B/src/$3" | sha256sum -c - >/dev/null || { echo "checksum mismatch: $3" >&2; rm -f "$B/src/$3"; exit 1; }
    }
    if [ ! -f $SDL/lib/pkgconfig/sdl3.pc ] || [ ! -f $SDL/lib/pkgconfig/sdl3-ttf.pc ]; then
      fetch https://github.com/libsdl-org/SDL/releases/download/release-$SDL_VERSION/SDL3-$SDL_VERSION.tar.gz $SDL_SHA256 SDL3.tar.gz
      fetch https://github.com/libsdl-org/SDL_ttf/releases/download/release-$TTF_VERSION/SDL3_ttf-$TTF_VERSION.tar.gz $TTF_SHA256 SDL3_ttf.tar.gz
      rm -rf $B/src/SDL3-$SDL_VERSION $B/src/SDL3_ttf-$TTF_VERSION
      tar -xzf $B/src/SDL3.tar.gz -C $B/src
      tar -xzf $B/src/SDL3_ttf.tar.gz -C $B/src
      # X11, Wayland and KMS/DRM video, PulseAudio and ALSA, every one loaded
      # at run time (SDL_*_SHARED), so a desktop without Wayland or a handheld
      # without X still starts.
      cmake -S $B/src/SDL3-$SDL_VERSION -B $B/src/sdl-build -G Ninja -DCMAKE_BUILD_TYPE=Release \
        -DCMAKE_INSTALL_PREFIX=$SDL -DCMAKE_INSTALL_LIBDIR=lib -DSDL_SHARED=ON -DSDL_STATIC=OFF -DSDL_TESTS=OFF \
        -DSDL_X11=ON -DSDL_WAYLAND=ON -DSDL_KMSDRM=ON -DSDL_PULSEAUDIO=ON -DSDL_ALSA=ON >/dev/null
      cmake --build $B/src/sdl-build --target install >/dev/null
      cmake -S $B/src/SDL3_ttf-$TTF_VERSION -B $B/src/ttf-build -G Ninja -DCMAKE_BUILD_TYPE=Release \
        -DCMAKE_INSTALL_PREFIX=$SDL -DCMAKE_INSTALL_LIBDIR=lib -DCMAKE_PREFIX_PATH=$SDL \
        -DSDLTTF_VENDORED=OFF -DSDLTTF_SAMPLES=OFF >/dev/null
      cmake --build $B/src/ttf-build --target install >/dev/null
    fi
    PKG_CONFIG_PATH=$SDL/lib/pkgconfig cmake -S /screenkit/runtime -B $B -G Ninja \
      -DCMAKE_BUILD_TYPE=Release -DSCREENKIT_BUILD_TESTS=OFF -DSCREENKIT_ENGINE=$ENGINE \
      -DSCREENKIT_TARGET=$TARGET -DSCREENKIT_PREBUILTS=/prebuilts -DSCREENKIT_LINUX_MEDIA=$MEDIA \
      >/tmp/configure.log || { cat /tmp/configure.log; exit 1; }
    cmake --build $B --target screenkit-host
    # Every library the host and SDL load that a target may not have, copied
    # beside them: what ldd resolves, less what must be the system'"'"'s own --
    # glibc, the GPU driver (EGL, GLES, GBM, DRM), the display (Wayland, X11),
    # the sound server and device access (ALSA, PulseAudio, udev, D-Bus), and
    # libvlc, which only the video build links and Batocera provides.
    rm -rf $B/deps && mkdir -p $B/deps
    ENGINE_LIBS=$(dirname "$(find /prebuilts/hermes -path "*/$TARGET/lib/libhermesvm.so" | head -1)" 2>/dev/null || true)
    LD_LIBRARY_PATH="$SDL/lib:$ENGINE_LIBS:/screenkit/tools/spidermonkey/dist/$TARGET/lib" \
      ldd $B/screenkit-host $SDL/lib/libSDL3.so.0 $SDL/lib/libSDL3_ttf.so.0 2>/dev/null \
      | awk '"'"'/=> \//{print $1" "$3}'"'"' | sort -u | while read -r name path; do
        case "$name" in
          libc.so*|libm.so*|libdl.so*|librt.so*|libpthread.so*|ld-linux*|libresolv.so*|libutil.so*) continue ;;
          libEGL*|libGL*|libGLES*|libgbm*|libdrm*|libwayland*|libX*|libxcb*|libxkbcommon*) continue ;;
          libasound*|libpulse*|libudev*|libdbus*|libsystemd*|libvlc*|libSDL3*) continue ;;
          libhermesvm*|libicu*|libmozjs*|libjsi*) continue ;;
        esac
        cp -L "$path" $B/deps/
      done
    ls $B/deps'
if [ "$ENGINE" = spidermonkey ] && [ "$ARCH" = arm64 ]; then
  # The prelude precompiled, eagerly: it runs in full before every app. Only
  # where screenkit-smc has an image for this CPU (tools/spidermonkey).
  sh "$ROOT/tools/spidermonkey/smc.sh" --eager "$BUILD/dom-shim.js" "$BUILD/dom-shim.stencil" >&2
fi
echo "$BUILD"
