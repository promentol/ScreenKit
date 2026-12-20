// Copyright (c) ScreenKit contributors. MIT.
//
// The process's sound output: one SDL3 playback stream, float32 stereo, and a
// mixer that sums every voice of every AudioContext into it. Web Audio's object
// model is JavaScript (runtime/js/dom-shim.js, "Audio"); this is what it drives,
// through `__screenkit.audio` (bindings/Audio.h).
//
// The mixer runs on SDL's audio thread. It takes the engine's mutex for one
// callback's worth of mixing; every JS-side call takes it briefly too. Nothing
// here touches JSI: an ended voice is reported to its VoiceListener after the
// mutex is released, and the listener posts to the JS thread.
#pragma once

#include <atomic>
#include <cstdint>
#include <limits>
#include <memory>
#include <mutex>
#include <string>
#include <unordered_map>
#include <vector>

#include "AudioDecode.h"

struct SDL_AudioStream;

namespace screenkit::audio {

/// One runtime's sound, as the lifecycle sees it. A `Paused` runtime
/// (Architecture.md 5.1) is silent and its contexts' clocks stand still; resume
/// picks up where it stopped. Set from any thread.
struct AudioOwner {
  std::atomic<bool> paused{false};
};

/// What may change on a playing voice.
struct VoiceParams {
  double rate = 1;  // playbackRate * 2^(detune / 1200)
  // How the buffer's two channels reach the two outputs, the graph's gains and
  // pans folded together by the shim: outL = l*ll + r*rl, outR = l*lr + r*rr.
  // A mono buffer is read as l == r.
  double ll = 1, rl = 0, lr = 0, rr = 1;
  bool loop = false;
  double loopStart = 0;  // seconds in the buffer
  double loopEnd = 0;    // seconds; 0 (or <= loopStart) is the buffer's end
};

class VoiceListener {
 public:
  virtual ~VoiceListener() = default;
  /// The voice reached its end or its stop time. Called on the audio thread,
  /// without the engine's lock held, once per voice.
  virtual void ended(std::uint64_t voice) = 0;
};

class Engine {
 public:
  /// The process's engine. Never destroyed: SDL closes the device at exit.
  static Engine& get();

  /// The mixing rate, which is every context's `sampleRate`. SDL converts to
  /// whatever the device runs at.
  static constexpr int kSampleRate = 48000;

  /// Open the device if it is not open yet. False, with `error`, when there is
  /// no audio device at all.
  bool open(std::string& error);

  std::uint64_t createContext(std::shared_ptr<AudioOwner> owner);
  void setSuspended(std::uint64_t context, bool suspended);
  /// Drops the context and its voices; their listeners are not told.
  void closeContext(std::uint64_t context);
  /// Seconds of audio this context has played while running.
  double currentTime(std::uint64_t context);

  /// Starts at `when` on the context's clock (now, if `when` has passed), from
  /// `offset` seconds into the buffer, for `duration` seconds of buffer time
  /// (infinity: to the end). 0 if the context is gone.
  std::uint64_t start(std::uint64_t context, std::shared_ptr<const Pcm> pcm, double when, double offset,
                      double duration, const VoiceParams& params, std::shared_ptr<VoiceListener> listener);
  void update(std::uint64_t voice, const VoiceParams& params);
  /// Ends the voice at `when` on its context's clock (now, if it has passed).
  void stop(std::uint64_t voice, double when);

 private:
  struct Context {
    std::shared_ptr<AudioOwner> owner;
    bool suspended = false;
    std::uint64_t frames = 0;
  };
  struct Voice {
    std::uint64_t id = 0;
    std::uint64_t context = 0;
    std::shared_ptr<const Pcm> pcm;
    double startFrame = 0;  // on the context clock
    double stopFrame = std::numeric_limits<double>::infinity();
    double pos = 0;         // in buffer frames
    double endPos = 0;      // in buffer frames, when not looping
    VoiceParams params;
    std::shared_ptr<VoiceListener> listener;
  };
  struct Ended {
    std::uint64_t voice;
    std::shared_ptr<VoiceListener> listener;
  };

  Engine();
  static void callback(void* userdata, SDL_AudioStream* stream, int additional, int total);
  void render(SDL_AudioStream* stream, int bytes);
  /// Mixes one voice into `out` over `count` frames. True when it has ended.
  static bool mixVoice(Voice& voice, const Context& context, float* out, int count);

  std::mutex mutex_;
  bool opened_ = false;
  SDL_AudioStream* stream_ = nullptr;
  std::unordered_map<std::uint64_t, Context> contexts_;
  std::vector<Voice> voices_;
  std::uint64_t nextId_ = 1;
  std::vector<float> mix_;
  std::vector<Ended> ended_;
};

}  // namespace screenkit::audio
