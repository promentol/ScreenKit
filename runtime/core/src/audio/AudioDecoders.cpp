// Copyright (c) ScreenKit contributors. MIT.
//
// The vendored decoders' implementations, compiled in this one translation
// unit and in their own target (screenkit-audio-decoders), without the core's
// -Wall -Wextra: this is upstream's code, used exactly as pinned, and warnings
// we may not fix in place would only train people to ignore the build log.
// Nothing here is ours but the three wrappers at the bottom.

#define DR_WAV_IMPLEMENTATION
#define DR_WAV_NO_STDIO
#include "dr_wav.h"

#define DR_MP3_IMPLEMENTATION
#define DR_MP3_NO_STDIO
#include "dr_mp3.h"

#define STB_VORBIS_NO_STDIO
#define STB_VORBIS_NO_PUSHDATA_API
#include "stb_vorbis.c"

// stb_vorbis leaves these short macro names defined; they collide with
// anything that includes this TU's neighbours.
#undef L
#undef C
#undef R

#include "AudioDecoders.h"

namespace screenkit::audio::vendored {

float* wav(const void* data, size_t size, unsigned* channels, unsigned* rate, unsigned long long* frames) {
  drwav_uint64 n = 0;
  float* out = drwav_open_memory_and_read_pcm_frames_f32(data, size, channels, rate, &n, nullptr);
  *frames = n;
  return out;
}

float* mp3(const void* data, size_t size, unsigned* channels, unsigned* rate, unsigned long long* frames) {
  drmp3_config config{};
  drmp3_uint64 n = 0;
  float* out = drmp3_open_memory_and_read_pcm_frames_f32(data, size, &config, &n, nullptr);
  *channels = config.channels;
  *rate = config.sampleRate;
  *frames = n;
  return out;
}

void freeDr(float* samples) {
  // dr_wav and dr_mp3 allocate with the same default allocator (malloc).
  drwav_free(samples, nullptr);
}

float* vorbis(const void* data, size_t size, unsigned* channels, unsigned* rate, unsigned long long* frames) {
  int error = 0;
  stb_vorbis* v = stb_vorbis_open_memory(static_cast<const unsigned char*>(data), static_cast<int>(size),
                                         &error, nullptr);
  if (v == nullptr) return nullptr;
  stb_vorbis_info info = stb_vorbis_get_info(v);
  const unsigned total = stb_vorbis_stream_length_in_samples(v);
  const int ch = info.channels;
  if (ch <= 0 || total == 0) {
    stb_vorbis_close(v);
    return nullptr;
  }
  float* out = static_cast<float*>(malloc(sizeof(float) * static_cast<size_t>(total) * ch));
  if (out == nullptr) {
    stb_vorbis_close(v);
    return nullptr;
  }
  unsigned done = 0;
  while (done < total) {
    int got = stb_vorbis_get_samples_float_interleaved(v, ch, out + static_cast<size_t>(done) * ch,
                                                       static_cast<int>((total - done) * ch));
    if (got <= 0) break;
    done += static_cast<unsigned>(got);
  }
  stb_vorbis_close(v);
  *channels = static_cast<unsigned>(ch);
  *rate = info.sample_rate;
  *frames = done;
  return out;
}

void freeVorbis(float* samples) { free(samples); }

}  // namespace screenkit::audio::vendored
