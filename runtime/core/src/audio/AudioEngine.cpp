// Copyright (c) ScreenKit contributors. MIT.
#include "AudioEngine.h"

#include <algorithm>
#include <cmath>

#include <SDL3/SDL.h>

namespace screenkit::audio {

Engine& Engine::get() {
  // Leaked on purpose: SDL closes the device in SDL_Quit, and a static
  // destructor running after that would close a stream that no longer exists.
  static Engine* engine = new Engine();
  return *engine;
}

Engine::Engine() { mix_.resize(4096 * 2); }

bool Engine::open(std::string& error) {
  std::lock_guard<std::mutex> lock(mutex_);
  if (opened_) return true;
#if defined(SDL_PLATFORM_TVOS) || defined(SDL_PLATFORM_IOS)
  // Sound that plays with the silent switch on and mixes like a media app's.
  SDL_SetHint(SDL_HINT_AUDIO_CATEGORY, "playback");
#endif
  if (!SDL_WasInit(SDL_INIT_AUDIO) && !SDL_InitSubSystem(SDL_INIT_AUDIO)) {
    error = std::string("no audio: SDL_InitSubSystem(SDL_INIT_AUDIO) failed: ") + SDL_GetError();
    return false;
  }
  SDL_AudioSpec spec;
  spec.format = SDL_AUDIO_F32;
  spec.channels = 2;
  spec.freq = kSampleRate;
  SDL_AudioStream* stream =
      SDL_OpenAudioDeviceStream(SDL_AUDIO_DEVICE_DEFAULT_PLAYBACK, &spec, &Engine::callback, this);
  if (stream == nullptr) {
    error = std::string("no audio device: ") + SDL_GetError();
    return false;
  }
  stream_ = stream;
  opened_ = true;
  SDL_ResumeAudioStreamDevice(stream);
  return true;
}

std::uint64_t Engine::add(std::shared_ptr<Graph> graph, std::shared_ptr<AudioOwner> owner) {
  std::lock_guard<std::mutex> lock(mutex_);
  const std::uint64_t id = nextId_++;
  Context context;
  context.graph = std::move(graph);
  context.owner = std::move(owner);
  context.pending.assign(static_cast<std::size_t>(kQuantum) * 2, 0.0f);
  contexts_.emplace(id, std::move(context));
  return id;
}

void Engine::setSuspended(std::uint64_t context, bool suspended) {
  std::lock_guard<std::mutex> lock(mutex_);
  auto it = contexts_.find(context);
  if (it != contexts_.end()) it->second.suspended = suspended;
}

void Engine::remove(std::uint64_t context) {
  std::shared_ptr<Graph> graph;
  {
    std::lock_guard<std::mutex> lock(mutex_);
    auto it = contexts_.find(context);
    if (it == contexts_.end()) return;
    graph = std::move(it->second.graph);
    contexts_.erase(it);
  }
  // `graph` goes here, on the caller's thread, not inside the audio callback.
}

void Engine::callback(void* userdata, SDL_AudioStream* stream, int additional, int) {
  if (additional > 0) static_cast<Engine*>(userdata)->render(stream, additional);
}

void Engine::render(SDL_AudioStream* stream, int bytes) {
  const int count = bytes / static_cast<int>(sizeof(float) * 2);
  if (count <= 0) return;
  std::lock_guard<std::mutex> lock(mutex_);
  if (mix_.size() < static_cast<std::size_t>(count) * 2) mix_.resize(static_cast<std::size_t>(count) * 2);
  std::fill(mix_.begin(), mix_.begin() + count * 2, 0.0f);
  for (auto& entry : contexts_) {
    Context& c = entry.second;
    if (c.suspended || (c.owner && c.owner->paused.load())) continue;
    int done = 0;
    while (done < count) {
      if (c.pendingAt >= kQuantum) {
        c.graph->renderQuantum(c.pending.data(), 2);
        c.pendingAt = 0;
      }
      const int take = std::min(kQuantum - c.pendingAt, count - done);
      const float* src = c.pending.data() + static_cast<std::size_t>(c.pendingAt) * 2;
      float* dst = mix_.data() + static_cast<std::size_t>(done) * 2;
      for (int i = 0; i < take * 2; ++i) dst[i] += src[i];
      c.pendingAt += take;
      done += take;
    }
  }
  for (int i = 0; i < count * 2; ++i) mix_[i] = std::clamp(mix_[i], -1.0f, 1.0f);
  SDL_PutAudioStreamData(stream, mix_.data(), count * static_cast<int>(sizeof(float) * 2));
}

}  // namespace screenkit::audio
