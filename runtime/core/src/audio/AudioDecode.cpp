// Copyright (c) ScreenKit contributors. MIT.
#include "AudioDecode.h"

#include <cstring>

#include "AudioDecoders.h"

namespace screenkit::audio {

namespace {

// Ten minutes of 8-channel 192 kHz audio: past that, a "sound" is a hostile or
// broken file, and refusing it beats allocating gigabytes.
constexpr unsigned long long kMaxSamples = 10ull * 60 * 192000 * 8;

bool startsWith(const std::uint8_t* bytes, std::size_t length, const char* magic) {
  const std::size_t n = std::strlen(magic);
  return length >= n && std::memcmp(bytes, magic, n) == 0;
}

bool looksLikeMp3(const std::uint8_t* bytes, std::size_t length) {
  if (startsWith(bytes, length, "ID3")) return true;
  // An MPEG audio frame header: 11 sync bits, then a layer that is not 0.
  return length >= 2 && bytes[0] == 0xFF && (bytes[1] & 0xE0) == 0xE0 && (bytes[1] & 0x06) != 0;
}

bool fill(float* interleaved, unsigned channels, unsigned rate, unsigned long long frames, Pcm& out,
          std::string& error) {
  if (channels == 0 || rate == 0 || frames == 0) {
    error = "the file has no audio";
    return false;
  }
  if (frames * channels > kMaxSamples || channels > 32) {
    error = "the file is too long to decode into memory";
    return false;
  }
  out.sampleRate = rate;
  out.frames = static_cast<std::size_t>(frames);
  out.channels.clear();
  for (unsigned c = 0; c < channels; ++c) {
    auto channel = std::make_shared<Channel>(out.frames);
    float* dst = channel->samples.data();
    for (std::size_t i = 0; i < out.frames; ++i) dst[i] = interleaved[i * channels + c];
    out.channels.push_back(std::move(channel));
  }
  return true;
}

}  // namespace

const std::vector<std::string>& decodableFormats() {
  static const std::vector<std::string> formats{"wav", "mp3", "ogg"};
  return formats;
}

bool decode(const std::uint8_t* bytes, std::size_t length, Pcm& out, std::string& error) {
  unsigned channels = 0;
  unsigned rate = 0;
  unsigned long long frames = 0;
  if (startsWith(bytes, length, "RIFF") || startsWith(bytes, length, "RF64")) {
    float* pcm = vendored::wav(bytes, length, &channels, &rate, &frames);
    if (pcm == nullptr) {
      error = "not a decodable WAV file";
      return false;
    }
    const bool ok = fill(pcm, channels, rate, frames, out, error);
    vendored::freeDr(pcm);
    return ok;
  }
  if (startsWith(bytes, length, "OggS")) {
    float* pcm = vendored::vorbis(bytes, length, &channels, &rate, &frames);
    if (pcm == nullptr) {
      error = "not a decodable Ogg Vorbis file (Opus is not supported)";
      return false;
    }
    const bool ok = fill(pcm, channels, rate, frames, out, error);
    vendored::freeVorbis(pcm);
    return ok;
  }
  if (looksLikeMp3(bytes, length)) {
    float* pcm = vendored::mp3(bytes, length, &channels, &rate, &frames);
    if (pcm == nullptr) {
      error = "not a decodable MP3 file";
      return false;
    }
    const bool ok = fill(pcm, channels, rate, frames, out, error);
    vendored::freeDr(pcm);
    return ok;
  }
  error = "unknown audio format: ScreenKit decodes WAV, MP3 and Ogg Vorbis";
  return false;
}

}  // namespace screenkit::audio
