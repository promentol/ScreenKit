// Copyright (c) ScreenKit contributors. MIT.
//
// `__screenkit.audio`, the handle API over audio::Engine. AudioContext, the
// node graph, AudioParam and AudioBuffer are JavaScript (runtime/js/dom-shim.js,
// "Audio"); this file only moves calls one way and events the other.
#include "Audio.h"

#include <cmath>
#include <condition_variable>
#include <cstring>
#include <deque>
#include <limits>
#include <mutex>
#include <string>
#include <thread>
#include <unordered_map>
#include <unordered_set>
#include <utility>
#include <vector>

#include <screenkit/Log.h>

#include "../audio/AudioDecode.h"
#include "../audio/AudioEngine.h"
#include "../loop/EventLoop.h"
#include "EventChannel.h"

namespace jsi = facebook::jsi;

namespace screenkit {

std::shared_ptr<audio::AudioOwner> makeAudioOwner() { return std::make_shared<audio::AudioOwner>(); }

void setAudioRuntimePaused(audio::AudioOwner& owner, bool paused) { owner.paused.store(paused); }

namespace {

/// The samples behind an AudioBuffer, carried by the opaque `pcm` object.
class PcmHandle final : public jsi::NativeState {
 public:
  explicit PcmHandle(std::shared_ptr<const audio::Pcm> pcm) : pcm(std::move(pcm)) {}
  std::shared_ptr<const audio::Pcm> pcm;
};

void setFunction(jsi::Runtime& rt, jsi::Object& target, const char* name, unsigned params,
                 jsi::HostFunctionType body) {
  target.setProperty(rt, name,
                     jsi::Function::createFromHostFunction(rt, jsi::PropNameID::forAscii(rt, name), params,
                                                           std::move(body)));
}

double number(jsi::Runtime&, const jsi::Value* args, size_t count, size_t i, double fallback) {
  return i < count && args[i].isNumber() ? args[i].getNumber() : fallback;
}

std::uint64_t idArg(jsi::Runtime& rt, const jsi::Value* args, size_t count, const char* fn) {
  if (count < 1 || !args[0].isNumber()) {
    throw jsi::JSError(rt, std::string("__screenkit.audio.") + fn + " requires an id");
  }
  return static_cast<std::uint64_t>(args[0].getNumber());
}

audio::VoiceParams paramsFrom(jsi::Runtime& rt, const jsi::Value& value) {
  audio::VoiceParams p;
  if (!value.isObject()) return p;
  jsi::Object o = value.getObject(rt);
  auto num = [&](const char* name, double fallback) {
    jsi::Value v = o.getProperty(rt, name);
    return v.isNumber() && std::isfinite(v.getNumber()) ? v.getNumber() : fallback;
  };
  p.rate = num("rate", 1);
  p.ll = num("ll", 1);
  p.rl = num("rl", 0);
  p.lr = num("lr", 0);
  p.rr = num("rr", 1);
  jsi::Value loop = o.getProperty(rt, "loop");
  p.loop = loop.isBool() && loop.getBool();
  p.loopStart = num("loopStart", 0);
  p.loopEnd = num("loopEnd", 0);
  return p;
}

}  // namespace

class AudioBinding : public ChannelTarget, public std::enable_shared_from_this<AudioBinding> {
 public:
  std::shared_ptr<audio::AudioOwner> owner;
  std::shared_ptr<JsExecutor> executor;
  std::weak_ptr<EventLoop> loop;
  std::shared_ptr<EventChannel> channel;
  std::string tag;
  std::unique_ptr<jsi::Object> api;
  bool stopped = false;

  std::unordered_set<std::uint64_t> contexts;
  /// voice -> its context, for every voice whose `ended` is still owed.
  std::unordered_map<std::uint64_t, std::uint64_t> voices;
  std::unordered_set<std::uint32_t> pendingDecodes;
  std::uint32_t nextSerial = 1;

  // The decoder: one worker thread, started with the first decode.
  struct Job {
    std::uint32_t serial;
    std::vector<std::uint8_t> bytes;
  };
  std::mutex jobsMutex;
  std::condition_variable jobsCv;
  std::deque<Job> jobs;
  bool jobsStop = false;
  std::thread worker;

  bool channelStopped() const override { return stopped; }
  const std::string& channelTag() const override { return tag; }

  void hold() {
    if (auto live = loop.lock()) live->holdWork();
  }
  void release() {
    if (auto live = loop.lock()) live->releaseWork();
  }

  void deliver(jsi::Runtime& rt, std::uint64_t, const char* type, const jsi::Value& payload, bool) override {
    if (stopped || !api) return;
    const std::string kind(type);
    if (kind == "ended") {
      const auto voice = static_cast<std::uint64_t>(payload.getObject(rt).getProperty(rt, "voice").getNumber());
      // A voice its context's close() already dropped owes nothing.
      if (voices.erase(voice) == 0) return;
      release();
    } else {
      const auto serial =
          static_cast<std::uint32_t>(payload.getObject(rt).getProperty(rt, "serial").getNumber());
      if (pendingDecodes.erase(serial) == 0) return;
      release();
    }
    jsi::Value handler = api->getProperty(rt, "onevent");
    if (!handler.isObject() || !handler.getObject(rt).isFunction(rt)) return;
    try {
      handler.getObject(rt).getFunction(rt).call(rt, jsi::String::createFromAscii(rt, type), payload);
    } catch (const jsi::JSError& e) {
      log(LogLevel::Error, tag,
          std::string("uncaught error in an audio ") + type + " event: " + e.getMessage() + "\n" + e.getStack());
    } catch (const std::exception& e) {
      log(LogLevel::Error, tag, std::string("exception in an audio ") + type + " event: " + e.what());
    }
  }

  void enqueue(std::uint32_t serial, std::vector<std::uint8_t> bytes) {
    {
      std::lock_guard<std::mutex> lock(jobsMutex);
      jobs.push_back(Job{serial, std::move(bytes)});
    }
    if (!worker.joinable()) {
      std::weak_ptr<EventChannel> ch = channel;
      worker = std::thread([this, ch] { runDecoder(ch); });
    }
    jobsCv.notify_one();
  }

  /// The worker thread. Touches only the job queue and the channel.
  void runDecoder(std::weak_ptr<EventChannel> weakChannel) {
    for (;;) {
      Job job;
      {
        std::unique_lock<std::mutex> lock(jobsMutex);
        jobsCv.wait(lock, [this] { return jobsStop || !jobs.empty(); });
        if (jobsStop) return;
        job = std::move(jobs.front());
        jobs.pop_front();
      }
      auto pcm = std::make_shared<audio::Pcm>();
      std::string error;
      const bool ok = audio::decode(job.bytes.data(), job.bytes.size(), *pcm, error);
      auto ch = weakChannel.lock();
      if (!ch) return;
      const std::uint32_t serial = job.serial;
      if (ok) {
        ch->post("decoded", false, [serial, pcm](jsi::Runtime& rt) -> jsi::Value {
          jsi::Object out(rt);
          out.setProperty(rt, "serial", static_cast<double>(serial));
          jsi::Object handle(rt);
          handle.setNativeState(rt, std::make_shared<PcmHandle>(pcm));
          out.setProperty(rt, "pcm", handle);
          jsi::Array channels(rt, pcm->channels.size());
          for (size_t i = 0; i < pcm->channels.size(); ++i) {
            channels.setValueAtIndex(rt, i, jsi::ArrayBuffer(rt, pcm->channels[i]));
          }
          out.setProperty(rt, "channels", channels);
          out.setProperty(rt, "sampleRate", pcm->sampleRate);
          out.setProperty(rt, "length", static_cast<double>(pcm->frames));
          return out;
        });
      } else {
        ch->post("decodeError", false, [serial, error](jsi::Runtime& rt) -> jsi::Value {
          jsi::Object out(rt);
          out.setProperty(rt, "serial", static_cast<double>(serial));
          out.setProperty(rt, "message", jsi::String::createFromUtf8(rt, error));
          return out;
        });
      }
    }
  }

  void closeContext(std::uint64_t ctx) {
    if (contexts.erase(ctx) == 0) return;
    audio::Engine::get().closeContext(ctx);
    for (auto it = voices.begin(); it != voices.end();) {
      if (it->second == ctx) {
        it = voices.erase(it);
        release();
      } else {
        ++it;
      }
    }
  }

  void shutdown() {
    if (stopped) return;
    stopped = true;
    std::vector<std::uint64_t> all(contexts.begin(), contexts.end());
    for (std::uint64_t ctx : all) closeContext(ctx);
    {
      std::lock_guard<std::mutex> lock(jobsMutex);
      jobsStop = true;
      jobs.clear();
    }
    jobsCv.notify_all();
    if (worker.joinable()) worker.join();
    for (size_t i = 0; i < pendingDecodes.size(); ++i) release();
    pendingDecodes.clear();
    api.reset();
  }
};

namespace {

/// Reports ended voices from the audio thread to the JS thread.
class ChannelListener final : public audio::VoiceListener {
 public:
  explicit ChannelListener(std::weak_ptr<EventChannel> channel) : channel_(std::move(channel)) {}
  void ended(std::uint64_t voice) override {
    auto ch = channel_.lock();
    if (!ch) return;
    ch->post("ended", false, [voice](jsi::Runtime& rt) -> jsi::Value {
      jsi::Object out(rt);
      out.setProperty(rt, "voice", static_cast<double>(voice));
      return out;
    });
  }

 private:
  std::weak_ptr<EventChannel> channel_;
};

}  // namespace

std::shared_ptr<AudioBinding> installAudio(jsi::Runtime& runtime, std::shared_ptr<JsExecutor> executor,
                                           std::shared_ptr<EventLoop> loop,
                                           std::shared_ptr<audio::AudioOwner> owner,
                                           const RuntimeConfig& config) {
  auto binding = std::make_shared<AudioBinding>();
  binding->owner = owner ? std::move(owner) : makeAudioOwner();
  binding->executor = executor;
  binding->loop = loop;
  binding->tag = config.name;
  binding->channel = std::make_shared<EventChannel>(binding, executor, 0);
  auto listener = std::make_shared<ChannelListener>(binding->channel);

  std::weak_ptr<AudioBinding> weak = binding;
  jsi::Object api(runtime);

  setFunction(runtime, api, "capabilities", 0,
              [](jsi::Runtime& rt, const jsi::Value&, const jsi::Value*, size_t) -> jsi::Value {
                std::string problem;
                const bool available = audio::Engine::get().open(problem);
                jsi::Object out(rt);
                out.setProperty(rt, "available", available);
                out.setProperty(rt, "problem", jsi::String::createFromUtf8(rt, problem));
                out.setProperty(rt, "sampleRate", audio::Engine::kSampleRate);
                const auto& formats = audio::decodableFormats();
                jsi::Array list(rt, formats.size());
                for (size_t i = 0; i < formats.size(); ++i) {
                  list.setValueAtIndex(rt, i, jsi::String::createFromAscii(rt, formats[i]));
                }
                out.setProperty(rt, "formats", list);
                return out;
              });

  setFunction(runtime, api, "createContext", 0,
              [weak](jsi::Runtime& rt, const jsi::Value&, const jsi::Value*, size_t) -> jsi::Value {
                auto b = weak.lock();
                if (!b || b->stopped) throw jsi::JSError(rt, "the audio layer has shut down");
                std::string error;
                if (!audio::Engine::get().open(error)) throw jsi::JSError(rt, error);
                const std::uint64_t ctx = audio::Engine::get().createContext(b->owner);
                b->contexts.insert(ctx);
                return jsi::Value(static_cast<double>(ctx));
              });

  setFunction(runtime, api, "suspend", 1,
              [weak](jsi::Runtime& rt, const jsi::Value&, const jsi::Value* args, size_t count) -> jsi::Value {
                const std::uint64_t ctx = idArg(rt, args, count, "suspend");
                auto b = weak.lock();
                if (b && b->contexts.count(ctx)) audio::Engine::get().setSuspended(ctx, true);
                return jsi::Value::undefined();
              });
  setFunction(runtime, api, "resume", 1,
              [weak](jsi::Runtime& rt, const jsi::Value&, const jsi::Value* args, size_t count) -> jsi::Value {
                const std::uint64_t ctx = idArg(rt, args, count, "resume");
                auto b = weak.lock();
                if (b && b->contexts.count(ctx)) audio::Engine::get().setSuspended(ctx, false);
                return jsi::Value::undefined();
              });
  setFunction(runtime, api, "close", 1,
              [weak](jsi::Runtime& rt, const jsi::Value&, const jsi::Value* args, size_t count) -> jsi::Value {
                const std::uint64_t ctx = idArg(rt, args, count, "close");
                if (auto b = weak.lock()) b->closeContext(ctx);
                return jsi::Value::undefined();
              });
  setFunction(runtime, api, "currentTime", 1,
              [weak](jsi::Runtime& rt, const jsi::Value&, const jsi::Value* args, size_t count) -> jsi::Value {
                const std::uint64_t ctx = idArg(rt, args, count, "currentTime");
                auto b = weak.lock();
                if (!b || !b->contexts.count(ctx)) return jsi::Value(0);
                return jsi::Value(audio::Engine::get().currentTime(ctx));
              });

  setFunction(runtime, api, "createBuffer", 2,
              [](jsi::Runtime& rt, const jsi::Value&, const jsi::Value* args, size_t count) -> jsi::Value {
                if (count < 2 || !args[0].isObject() || !args[0].getObject(rt).isArray(rt) || !args[1].isNumber()) {
                  throw jsi::JSError(rt, "__screenkit.audio.createBuffer requires channels and a sample rate");
                }
                jsi::Array channels = args[0].getObject(rt).getArray(rt);
                auto pcm = std::make_shared<audio::Pcm>();
                pcm->sampleRate = args[1].getNumber();
                const size_t n = channels.size(rt);
                for (size_t i = 0; i < n; ++i) {
                  jsi::Value item = channels.getValueAtIndex(rt, i);
                  if (!item.isObject() || !item.getObject(rt).isArrayBuffer(rt)) {
                    throw jsi::JSError(rt, "__screenkit.audio.createBuffer: each channel is an ArrayBuffer");
                  }
                  jsi::ArrayBuffer buffer = item.getObject(rt).getArrayBuffer(rt);
                  const size_t frames = buffer.size(rt) / sizeof(float);
                  if (i == 0) pcm->frames = frames;
                  auto channel = std::make_shared<audio::Channel>(pcm->frames);
                  std::memcpy(channel->samples.data(), buffer.data(rt),
                              std::min(frames, pcm->frames) * sizeof(float));
                  pcm->channels.push_back(std::move(channel));
                }
                jsi::Object handle(rt);
                handle.setNativeState(rt, std::make_shared<PcmHandle>(pcm));
                return handle;
              });

  setFunction(runtime, api, "decode", 1,
              [weak](jsi::Runtime& rt, const jsi::Value&, const jsi::Value* args, size_t count) -> jsi::Value {
                auto b = weak.lock();
                if (!b || b->stopped) throw jsi::JSError(rt, "the audio layer has shut down");
                if (count < 1 || !args[0].isObject() || !args[0].getObject(rt).isArrayBuffer(rt)) {
                  throw jsi::JSError(rt, "__screenkit.audio.decode requires an ArrayBuffer");
                }
                jsi::ArrayBuffer buffer = args[0].getObject(rt).getArrayBuffer(rt);
                const std::uint8_t* data = buffer.data(rt);
                std::vector<std::uint8_t> bytes(data, data + buffer.size(rt));
                const std::uint32_t serial = b->nextSerial++;
                b->pendingDecodes.insert(serial);
                b->hold();
                b->enqueue(serial, std::move(bytes));
                return jsi::Value(static_cast<double>(serial));
              });

  setFunction(runtime, api, "start", 6,
              [weak, listener](jsi::Runtime& rt, const jsi::Value&, const jsi::Value* args,
                               size_t count) -> jsi::Value {
                auto b = weak.lock();
                if (!b || b->stopped) throw jsi::JSError(rt, "the audio layer has shut down");
                const std::uint64_t ctx = idArg(rt, args, count, "start");
                if (count < 2 || !args[1].isObject() || !args[1].getObject(rt).hasNativeState<PcmHandle>(rt)) {
                  throw jsi::JSError(rt, "__screenkit.audio.start requires a pcm handle");
                }
                if (!b->contexts.count(ctx)) return jsi::Value(0);
                auto pcm = args[1].getObject(rt).getNativeState<PcmHandle>(rt)->pcm;
                const double inf = std::numeric_limits<double>::infinity();
                const std::uint64_t voice = audio::Engine::get().start(
                    ctx, pcm, number(rt, args, count, 2, 0), number(rt, args, count, 3, 0),
                    number(rt, args, count, 4, inf), count > 5 ? paramsFrom(rt, args[5]) : audio::VoiceParams{},
                    listener);
                if (voice != 0) {
                  b->voices[voice] = ctx;
                  b->hold();
                }
                return jsi::Value(static_cast<double>(voice));
              });

  setFunction(runtime, api, "update", 2,
              [](jsi::Runtime& rt, const jsi::Value&, const jsi::Value* args, size_t count) -> jsi::Value {
                const std::uint64_t voice = idArg(rt, args, count, "update");
                audio::Engine::get().update(voice, count > 1 ? paramsFrom(rt, args[1]) : audio::VoiceParams{});
                return jsi::Value::undefined();
              });

  setFunction(runtime, api, "stop", 2,
              [](jsi::Runtime& rt, const jsi::Value&, const jsi::Value* args, size_t count) -> jsi::Value {
                const std::uint64_t voice = idArg(rt, args, count, "stop");
                audio::Engine::get().stop(voice, number(rt, args, count, 1, 0));
                return jsi::Value::undefined();
              });

  jsi::Object host = runtime.global().getPropertyAsObject(runtime, "__screenkit");
  host.setProperty(runtime, "audio", api);
  binding->api = std::make_unique<jsi::Object>(host.getPropertyAsObject(runtime, "audio"));
  return binding;
}

void shutdownAudio(AudioBinding& binding) { binding.shutdown(); }

}  // namespace screenkit
