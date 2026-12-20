# The toolchain `screenkit build linux` builds the Linux host in, once per CPU
# (linux/amd64, linux/arm64, linux/arm/v7): Debian 12, so glibc 2.36 is the
# oldest the app runs on. Unlike tools/batocera, which links one device's own
# libraries, this builds SDL3 and SDL3_ttf from source (build.sh) and ships
# them inside the app; the media stack, EGL/GLES and OpenSSL come from the
# user's system by soname, as every Linux game's do.
FROM debian:bookworm-slim@sha256:88200866dfff7ea7f5cbcb6ec7c8a701889efe6fe859fe64d6990e4b07ea4171

RUN apt-get update \
 && apt-get install -y --no-install-recommends \
      ca-certificates cmake curl g++ make ninja-build pkg-config python3 xz-utils zlib1g-dev \
      libegl-dev libgles-dev libssl-dev \
      libvlc-dev libvlccore-dev libavcodec-dev libwayland-dev wayland-protocols libdrm-dev libgbm-dev \
      libx11-dev libxext-dev libxrandr-dev libxcursor-dev libxi-dev libxss-dev libxfixes-dev libxkbcommon-dev \
      libdecor-0-dev libasound2-dev libpulse-dev libudev-dev libdbus-1-dev \
      libfreetype-dev libharfbuzz-dev \
 && rm -rf /var/lib/apt/lists/*
