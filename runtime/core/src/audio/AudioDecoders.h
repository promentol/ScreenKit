// Copyright (c) ScreenKit contributors. MIT.
//
// The vendored decoders behind a narrow C-style seam (AudioDecoders.cpp), so
// nothing else includes their headers. Each returns interleaved float32 frames,
// or null; the caller frees with the matching free function.
#pragma once

#include <cstddef>

namespace screenkit::audio::vendored {

float* wav(const void* data, size_t size, unsigned* channels, unsigned* rate, unsigned long long* frames);
float* mp3(const void* data, size_t size, unsigned* channels, unsigned* rate, unsigned long long* frames);
void freeDr(float* samples);
float* vorbis(const void* data, size_t size, unsigned* channels, unsigned* rate, unsigned long long* frames);
void freeVorbis(float* samples);

}  // namespace screenkit::audio::vendored
