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

Engine::Engine() {
  voices_.reserve(256);
  ended_.reserve(256);
  mix_.resize(4096 * 2);
}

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

std::uint64_t Engine::createContext(std::shared_ptr<AudioOwner> owner) {
  std::lock_guard<std::mutex> lock(mutex_);
  const std::uint64_t id = nextId_++;
  contexts_[id] = Context{std::move(owner), false, 0};
  return id;
}

void Engine::setSuspended(std::uint64_t context, bool suspended) {
  std::lock_guard<std::mutex> lock(mutex_);
  auto it = contexts_.find(context);
  if (it != contexts_.end()) it->second.suspended = suspended;
}

void Engine::closeContext(std::uint64_t context) {
  std::lock_guard<std::mutex> lock(mutex_);
  contexts_.erase(context);
  voices_.erase(std::remove_if(voices_.begin(), voices_.end(),
                               [context](const Voice& v) { return v.context == context; }),
                voices_.end());
}

double Engine::currentTime(std::uint64_t context) {
  std::lock_guard<std::mutex> lock(mutex_);
  auto it = contexts_.find(context);
  return it == contexts_.end() ? 0 : static_cast<double>(it->second.frames) / kSampleRate;
}

std::uint64_t Engine::start(std::uint64_t context, std::shared_ptr<const Pcm> pcm, double when, double offset,
                            double duration, const VoiceParams& params, std::shared_ptr<VoiceListener> listener) {
  std::lock_guard<std::mutex> lock(mutex_);
  auto it = contexts_.find(context);
  if (it == contexts_.end() || !pcm) return 0;
  Voice voice;
  voice.id = nextId_++;
  voice.context = context;
  const double now = static_cast<double>(it->second.frames);
  voice.startFrame = std::max(now, std::isfinite(when) ? when * kSampleRate : now);
  const double total = static_cast<double>(pcm->frames);
  voice.pos = std::clamp(std::isfinite(offset) ? offset * pcm->sampleRate : 0.0, 0.0, total);
  voice.endPos = std::isfinite(duration) && duration >= 0 ? std::min(total, voice.pos + duration * pcm->sampleRate)
                                                         : total;
  voice.params = params;
  voice.pcm = std::move(pcm);
  voice.listener = std::move(listener);
  voices_.push_back(std::move(voice));
  return voices_.back().id;
}

void Engine::update(std::uint64_t voice, const VoiceParams& params) {
  std::lock_guard<std::mutex> lock(mutex_);
  for (Voice& v : voices_) {
    if (v.id == voice) {
      v.params = params;
      return;
    }
  }
}

void Engine::stop(std::uint64_t voice, double when) {
  std::lock_guard<std::mutex> lock(mutex_);
  for (Voice& v : voices_) {
    if (v.id != voice) continue;
    auto it = contexts_.find(v.context);
    const double now = it == contexts_.end() ? 0 : static_cast<double>(it->second.frames);
    const double at = std::isfinite(when) ? std::max(now, when * kSampleRate) : now;
    v.stopFrame = std::min(v.stopFrame, at);
    return;
  }
}

void Engine::callback(void* userdata, SDL_AudioStream* stream, int additional, int) {
  if (additional > 0) static_cast<Engine*>(userdata)->render(stream, additional);
}

bool Engine::mixVoice(Voice& v, const Context& context, float* out, int count) {
  const Pcm& pcm = *v.pcm;
  if (pcm.frames == 0 || pcm.channels.empty()) return true;
  const float* left = pcm.channels[0]->samples.data();
  const float* right = pcm.channels.size() > 1 ? pcm.channels[1]->samples.data() : left;
  const double total = static_cast<double>(pcm.frames);
  const double step = std::max(0.0, v.params.rate) * pcm.sampleRate / kSampleRate;
  const float ll = static_cast<float>(v.params.ll);
  const float rl = static_cast<float>(v.params.rl);
  const float lr = static_cast<float>(v.params.lr);
  const float rr = static_cast<float>(v.params.rr);

  double loopStart = std::clamp(v.params.loopStart * pcm.sampleRate, 0.0, total);
  double loopEnd = v.params.loopEnd * pcm.sampleRate;
  if (!(loopEnd > loopStart) || loopEnd > total) loopEnd = total;
  if (!(loopEnd > loopStart)) loopStart = 0;

  for (int i = 0; i < count; ++i) {
    const double frame = static_cast<double>(context.frames) + i;
    if (frame < v.startFrame) continue;
    if (frame >= v.stopFrame) return true;
    if (v.params.loop) {
      if (v.pos >= loopEnd) v.pos = loopStart + std::fmod(v.pos - loopEnd, loopEnd - loopStart);
    } else if (v.pos >= v.endPos) {
      return true;
    }
    const std::size_t a = static_cast<std::size_t>(v.pos);
    const std::size_t b = a + 1 < pcm.frames ? a + 1 : (v.params.loop ? static_cast<std::size_t>(loopStart) : a);
    const float t = static_cast<float>(v.pos - static_cast<double>(a));
    const float l = left[a] + (left[b] - left[a]) * t;
    const float r = right[a] + (right[b] - right[a]) * t;
    out[i * 2] += l * ll + r * rl;
    out[i * 2 + 1] += l * lr + r * rr;
    v.pos += step;
  }
  return false;
}

void Engine::render(SDL_AudioStream* stream, int bytes) {
  const int count = bytes / static_cast<int>(sizeof(float) * 2);
  if (count <= 0) return;
  {
    std::lock_guard<std::mutex> lock(mutex_);
    if (mix_.size() < static_cast<std::size_t>(count) * 2) mix_.resize(static_cast<std::size_t>(count) * 2);
    std::fill(mix_.begin(), mix_.begin() + count * 2, 0.0f);
    for (std::size_t i = 0; i < voices_.size();) {
      Voice& v = voices_[i];
      auto ctx = contexts_.find(v.context);
      if (ctx == contexts_.end()) {
        ++i;
        continue;
      }
      const Context& context = ctx->second;
      if (context.suspended || (context.owner && context.owner->paused.load())) {
        ++i;
        continue;
      }
      if (mixVoice(v, context, mix_.data(), count)) {
        ended_.push_back(Ended{v.id, std::move(v.listener)});
        v = std::move(voices_.back());
        voices_.pop_back();
      } else {
        ++i;
      }
    }
    for (auto& entry : contexts_) {
      Context& context = entry.second;
      if (!context.suspended && !(context.owner && context.owner->paused.load())) {
        context.frames += static_cast<std::uint64_t>(count);
      }
    }
    for (int i = 0; i < count * 2; ++i) mix_[i] = std::clamp(mix_[i], -1.0f, 1.0f);
    SDL_PutAudioStreamData(stream, mix_.data(), count * static_cast<int>(sizeof(float) * 2));
  }
  // Outside the lock: a listener posts to a JS thread, which may be calling in.
  for (Ended& e : ended_) {
    if (e.listener) e.listener->ended(e.voice);
  }
  ended_.clear();
}

}  // namespace screenkit::audio
