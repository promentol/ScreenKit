// Copyright (c) ScreenKit contributors. MIT.
//
// decodeAudioData's decoders: WAV (dr_wav), MP3 (dr_mp3) and Ogg Vorbis
// (stb_vorbis), all vendored and pinned (tools/vendor/audio-decoders.sh). The
// same code on every platform, so a game's sound decodes the same everywhere.
#pragma once

#include <cstddef>
#include <cstdint>
#include <memory>
#include <string>
#include <vector>

#include <jsi/jsi.h>

namespace screenkit::audio {

/// One channel of PCM: float32 samples, -1..1. A jsi::MutableBuffer, so the
/// same memory is the mixer's source and the Float32Array an AudioBuffer's
/// getChannelData() returns: decoded audio is never copied into JS.
class Channel final : public facebook::jsi::MutableBuffer {
 public:
  explicit Channel(std::size_t frames) : samples(frames, 0.0f) {}
  std::size_t size() const override { return samples.size() * sizeof(float); }
  std::uint8_t* data() override { return reinterpret_cast<std::uint8_t*>(samples.data()); }
  std::vector<float> samples;
};

/// Planar PCM at its own sample rate. Shared by the voices playing it.
struct Pcm {
  double sampleRate = 0;
  std::size_t frames = 0;
  std::vector<std::shared_ptr<Channel>> channels;
};

/// The formats decode() reads, by the names capabilities() reports.
const std::vector<std::string>& decodableFormats();

/// Decode a whole file. The format is taken from its first bytes, not from a
/// name or MIME type: RIFF/RF64 is WAV, OggS is Ogg (Vorbis), and an ID3 tag
/// or an MPEG audio frame sync is MP3. False with `error` set on anything else,
/// and on a file the decoder refuses.
bool decode(const std::uint8_t* bytes, std::size_t length, Pcm& out, std::string& error);

}  // namespace screenkit::audio
