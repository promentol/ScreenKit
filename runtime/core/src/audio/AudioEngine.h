// Copyright (c) ScreenKit contributors. MIT.
//
// The process's sound output: one SDL3 playback stream, float32 stereo, into
// which every running AudioContext's graph (Graph.h) renders. Web Audio's object
// model is JavaScript (runtime/js/dom-shim.js, "Audio"); the graph is native and
// driven through `__screenkit.audio` (bindings/Audio.h).
#pragma once

#include <atomic>
#include <cstdint>
#include <memory>
#include <mutex>
#include <string>
#include <unordered_map>
#include <vector>

#include "Graph.h"

struct SDL_AudioStream;

namespace screenkit::audio {

/// One runtime's sound, as the lifecycle sees it. A `Paused` runtime
/// (Architecture.md 5.1) is silent and its contexts' clocks stand still; resume
/// picks up where it stopped. Set from any thread.
struct AudioOwner {
  std::atomic<bool> paused{false};
};

class Engine {
 public:
  /// The process's engine. Never destroyed: SDL closes the device at exit.
  static Engine& get();

  /// The rate every realtime context renders at; SDL converts to the device's.
  static constexpr int kSampleRate = 48000;

  /// Open the device if it is not open yet. False, with `error`, when there is
  /// no audio device at all.
  bool open(std::string& error);

  /// A realtime context: rendered on SDL's audio thread while it is running.
  std::uint64_t add(std::shared_ptr<Graph> graph, std::shared_ptr<AudioOwner> owner);
  void setSuspended(std::uint64_t context, bool suspended);
  void remove(std::uint64_t context);

 private:
  struct Context {
    std::shared_ptr<Graph> graph;
    std::shared_ptr<AudioOwner> owner;
    bool suspended = false;
    // One rendered quantum, partly consumed: the device asks for any number of
    // frames, the graph renders 128 at a time.
    std::vector<float> pending;
    int pendingAt = kQuantum;
  };

  Engine();
  static void callback(void* userdata, SDL_AudioStream* stream, int additional, int total);
  void render(SDL_AudioStream* stream, int bytes);

  std::mutex mutex_;
  bool opened_ = false;
  SDL_AudioStream* stream_ = nullptr;
  std::unordered_map<std::uint64_t, Context> contexts_;
  std::uint64_t nextId_ = 1;
  std::vector<float> mix_;
};

}  // namespace screenkit::audio
