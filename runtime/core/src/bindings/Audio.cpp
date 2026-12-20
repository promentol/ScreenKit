// Copyright (c) ScreenKit contributors. MIT.
//
// `__screenkit.audio`, the handle API over the native audio graph
// (core/src/audio/). AudioContext, the node interfaces, AudioParam and their
// validation are JavaScript (runtime/js/dom-shim.js, "Audio"); this file moves
// commands one way -- applied by the graph at its next quantum boundary -- and
// events the other.
#include "Audio.h"

#include <algorithm>
#include <cmath>
#include <condition_variable>
#include <cstring>
#include <deque>
#include <limits>
#include <mutex>
#include <set>
#include <string>
#include <thread>
#include <unordered_map>
#include <unordered_set>
#include <utility>
#include <vector>

#include <screenkit/Log.h>

#include "../audio/AudioDecode.h"
#include "../audio/AudioEngine.h"
#include "../audio/Graph.h"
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

/// Bound to a node's JS object: when the collector takes it, the graph is told
/// the node is released (it lives on while it can still sound).
class NodeHandle final : public jsi::NativeState {
 public:
  NodeHandle(std::weak_ptr<audio::Graph> graph, std::uint64_t id) : graph_(std::move(graph)), id_(id) {}
  ~NodeHandle() override {
    if (auto g = graph_.lock()) {
      const std::uint64_t id = id_;
      g->command([id](audio::Graph& graph) { graph.release(graph.find(id)); });
    }
  }

 private:
  std::weak_ptr<audio::Graph> graph_;
  std::uint64_t id_;
};

void setFunction(jsi::Runtime& rt, jsi::Object& target, const char* name, unsigned params,
                 jsi::HostFunctionType body) {
  target.setProperty(rt, name,
                     jsi::Function::createFromHostFunction(rt, jsi::PropNameID::forAscii(rt, name), params,
                                                           std::move(body)));
}

double num(const jsi::Value* args, size_t count, size_t i, double fallback) {
  return i < count && args[i].isNumber() ? args[i].getNumber() : fallback;
}

std::uint64_t id(jsi::Runtime& rt, const jsi::Value* args, size_t count, size_t i, const char* fn) {
  if (i >= count || !args[i].isNumber()) {
    throw jsi::JSError(rt, std::string("__screenkit.audio.") + fn + ": argument " + std::to_string(i + 1) +
                               " must be an id");
  }
  return static_cast<std::uint64_t>(args[i].getNumber());
}

std::string str(jsi::Runtime& rt, const jsi::Value* args, size_t count, size_t i) {
  return i < count && args[i].isString() ? args[i].getString(rt).utf8(rt) : std::string();
}

/// A Float32Array's floats, or an array of numbers'.
std::vector<float> floats(jsi::Runtime& rt, const jsi::Value& value) {
  std::vector<float> out;
  if (!value.isObject()) return out;
  jsi::Object o = value.getObject(rt);
  if (o.isArray(rt)) {
    jsi::Array a = o.getArray(rt);
    const size_t n = a.size(rt);
    out.reserve(n);
    for (size_t i = 0; i < n; ++i) out.push_back(static_cast<float>(a.getValueAtIndex(rt, i).asNumber()));
    return out;
  }
  jsi::Value buffer = o.getProperty(rt, "buffer");
  if (!buffer.isObject() || !buffer.getObject(rt).isArrayBuffer(rt)) return out;
  jsi::ArrayBuffer ab = buffer.getObject(rt).getArrayBuffer(rt);
  const auto offset = static_cast<size_t>(o.getProperty(rt, "byteOffset").asNumber());
  const auto length = static_cast<size_t>(o.getProperty(rt, "length").asNumber());
  if (offset + length * sizeof(float) > ab.size(rt)) return out;
  out.resize(length);
  std::memcpy(out.data(), ab.data(rt) + offset, length * sizeof(float));
  return out;
}

/// An array of numbers (IIR and PeriodicWave coefficients keep double precision).
std::vector<double> doubles(jsi::Runtime& rt, const jsi::Value& value) {
  std::vector<double> out;
  if (!value.isObject()) return out;
  jsi::Object o = value.getObject(rt);
  if (!o.isArray(rt)) {
    for (float f : floats(rt, value)) out.push_back(f);
    return out;
  }
  jsi::Array a = o.getArray(rt);
  for (size_t i = 0; i < a.size(rt); ++i) out.push_back(a.getValueAtIndex(rt, i).asNumber());
  return out;
}

/// The numeric (and boolean) members of an options object.
std::unordered_map<std::string, double> numbers(jsi::Runtime& rt, const jsi::Value& value) {
  std::unordered_map<std::string, double> out;
  if (!value.isObject()) return out;
  jsi::Object o = value.getObject(rt);
  jsi::Array names = o.getPropertyNames(rt);
  for (size_t i = 0; i < names.size(rt); ++i) {
    const std::string name = names.getValueAtIndex(rt, i).getString(rt).utf8(rt);
    jsi::Value v = o.getProperty(rt, name.c_str());
    if (v.isNumber()) out[name] = v.getNumber();
    else if (v.isBool()) out[name] = v.getBool() ? 1 : 0;
  }
  return out;
}

}  // namespace

class AudioBinding : public ChannelTarget, public std::enable_shared_from_this<AudioBinding> {
 public:
  struct Context {
    std::uint64_t id = 0;
    std::shared_ptr<audio::Graph> graph;
    std::uint64_t engineId = 0;  // a realtime context's entry in the engine
    bool offline = false;
    // node id -> type, and the readouts JS reads synchronously.
    std::unordered_map<std::uint64_t, std::string> types;
    std::unordered_map<std::uint64_t, std::shared_ptr<audio::Readout>> readouts;
    std::uint64_t nextNode = 16;
    // An OfflineAudioContext's render.
    int channels = 2;
    std::size_t length = 0;
    std::thread worker;
    std::mutex mutex;
    std::condition_variable cv;
    bool paused = false;
    bool stop = false;
    std::set<std::uint64_t> suspendFrames;
  };

  std::shared_ptr<audio::AudioOwner> owner;
  std::shared_ptr<JsExecutor> executor;
  std::weak_ptr<EventLoop> loop;
  std::shared_ptr<EventChannel> channel;
  std::string tag;
  std::unique_ptr<jsi::Object> api;
  bool stopped = false;

  std::unordered_map<std::uint64_t, std::unique_ptr<Context>> contexts;
  std::uint64_t nextContext = 1;
  /// (context, node) of every started source whose `ended` is still owed.
  std::set<std::pair<std::uint64_t, std::uint64_t>> playing;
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
  std::thread decoder;

  bool channelStopped() const override { return stopped; }
  const std::string& channelTag() const override { return tag; }

  void hold() {
    if (auto live = loop.lock()) live->holdWork();
  }
  void release() {
    if (auto live = loop.lock()) live->releaseWork();
  }

  Context* find(jsi::Runtime& rt, std::uint64_t ctx) {
    auto it = contexts.find(ctx);
    if (it == contexts.end()) throw jsi::JSError(rt, "__screenkit.audio: no such context");
    return it->second.get();
  }

  void deliver(jsi::Runtime& rt, std::uint64_t, const char* type, const jsi::Value& payload, bool) override {
    if (stopped || !api) return;
    const std::string kind(type);
    jsi::Object p = payload.getObject(rt);
    if (kind == "ended") {
      const auto key = std::make_pair(static_cast<std::uint64_t>(p.getProperty(rt, "context").getNumber()),
                                      static_cast<std::uint64_t>(p.getProperty(rt, "node").getNumber()));
      if (playing.erase(key) == 0) return;  // its context closed first
      release();
    } else if (kind == "decoded" || kind == "decodeError") {
      const auto serial = static_cast<std::uint32_t>(p.getProperty(rt, "serial").getNumber());
      if (pendingDecodes.erase(serial) == 0) return;
      release();
    } else if (kind == "offlineComplete") {
      auto it = contexts.find(static_cast<std::uint64_t>(p.getProperty(rt, "context").getNumber()));
      if (it == contexts.end()) return;
      if (it->second->worker.joinable()) {
        it->second->worker.join();
        release();
      }
    } else if (kind == "offlineSuspended" || kind == "elementEnded") {
      if (contexts.find(static_cast<std::uint64_t>(p.getProperty(rt, "context").getNumber())) == contexts.end()) {
        return;
      }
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
    if (!decoder.joinable()) {
      std::weak_ptr<EventChannel> ch = channel;
      decoder = std::thread([this, ch] { runDecoder(ch); });
    }
    jobsCv.notify_one();
  }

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
        ch->post("decoded", false, [serial, pcm](jsi::Runtime& rt) { return pcmPayload(rt, pcm, "serial", serial); });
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

  static jsi::Value pcmPayload(jsi::Runtime& rt, const std::shared_ptr<audio::Pcm>& pcm, const char* key,
                               double value) {
    jsi::Object out(rt);
    out.setProperty(rt, key, value);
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
  }

  /// An OfflineAudioContext's render, on its own thread.
  static void runOffline(Context* c, std::weak_ptr<EventChannel> weakChannel) {
    auto pcm = std::make_shared<audio::Pcm>();
    pcm->sampleRate = c->graph->sampleRate();
    pcm->frames = c->length;
    for (int ch = 0; ch < c->channels; ++ch) pcm->channels.push_back(std::make_shared<audio::Channel>(c->length));
    std::vector<float> quantum(static_cast<std::size_t>(audio::kQuantum) * static_cast<std::size_t>(c->channels));
    const std::uint64_t ctx = c->id;
    for (std::size_t frame = 0; frame < c->length; frame += audio::kQuantum) {
      {
        std::unique_lock<std::mutex> lock(c->mutex);
        if (c->stop) return;
        auto at = c->suspendFrames.find(frame);
        if (at != c->suspendFrames.end()) {
          c->suspendFrames.erase(at);
          c->paused = true;
          if (auto ch = weakChannel.lock()) {
            ch->post("offlineSuspended", false, [ctx, frame](jsi::Runtime& rt) -> jsi::Value {
              jsi::Object out(rt);
              out.setProperty(rt, "context", static_cast<double>(ctx));
              out.setProperty(rt, "frame", static_cast<double>(frame));
              return out;
            });
          }
          c->cv.wait(lock, [c] { return !c->paused || c->stop; });
          if (c->stop) return;
        }
      }
      c->graph->renderQuantum(quantum.data(), c->channels);
      const std::size_t take = std::min<std::size_t>(audio::kQuantum, c->length - frame);
      for (int ch = 0; ch < c->channels; ++ch) {
        float* dst = pcm->channels[static_cast<std::size_t>(ch)]->samples.data() + frame;
        for (std::size_t i = 0; i < take; ++i) {
          dst[i] = quantum[i * static_cast<std::size_t>(c->channels) + static_cast<std::size_t>(ch)];
        }
      }
    }
    if (auto ch = weakChannel.lock()) {
      ch->post("offlineComplete", false,
               [ctx, pcm](jsi::Runtime& rt) { return pcmPayload(rt, pcm, "context", static_cast<double>(ctx)); });
    }
  }

  void closeContext(std::uint64_t ctx) {
    auto it = contexts.find(ctx);
    if (it == contexts.end()) return;
    Context* c = it->second.get();
    if (c->engineId != 0) audio::Engine::get().remove(c->engineId);
    if (c->worker.joinable()) {
      {
        std::lock_guard<std::mutex> lock(c->mutex);
        c->stop = true;
      }
      c->cv.notify_all();
      c->worker.join();
      release();  // the render's hold
    }
    for (auto p = playing.begin(); p != playing.end();) {
      if (p->first == ctx) {
        p = playing.erase(p);
        release();
      } else {
        ++p;
      }
    }
    contexts.erase(it);
  }

  void shutdown() {
    if (stopped) return;
    stopped = true;
    std::vector<std::uint64_t> all;
    for (auto& entry : contexts) all.push_back(entry.first);
    for (std::uint64_t ctx : all) closeContext(ctx);
    {
      std::lock_guard<std::mutex> lock(jobsMutex);
      jobsStop = true;
      jobs.clear();
    }
    jobsCv.notify_all();
    if (decoder.joinable()) decoder.join();
    for (size_t i = 0; i < pendingDecodes.size(); ++i) release();
    pendingDecodes.clear();
    api.reset();
  }
};

namespace {

/// Reports a context's graph events from its rendering thread to the JS thread.
class ContextListener final : public audio::GraphListener {
 public:
  ContextListener(std::weak_ptr<EventChannel> channel, std::uint64_t context)
      : channel_(std::move(channel)), context_(context) {}
  void ended(std::uint64_t node) override { post("ended", node); }
  void elementEnded(std::uint64_t node) override { post("elementEnded", node); }

 private:
  void post(const char* type, std::uint64_t node) {
    auto ch = channel_.lock();
    if (!ch) return;
    const std::uint64_t ctx = context_;
    ch->post(type, false, [ctx, node](jsi::Runtime& rt) -> jsi::Value {
      jsi::Object out(rt);
      out.setProperty(rt, "context", static_cast<double>(ctx));
      out.setProperty(rt, "node", static_cast<double>(node));
      return out;
    });
  }
  std::weak_ptr<EventChannel> channel_;
  std::uint64_t context_;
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

  std::weak_ptr<AudioBinding> weak = binding;
  jsi::Object api(runtime);
  using Ctx = AudioBinding::Context;

  const auto live = [weak](jsi::Runtime& rt) {
    auto b = weak.lock();
    if (!b || b->stopped) throw jsi::JSError(rt, "the audio layer has shut down");
    return b;
  };
  // A node-addressed command: find the node on the rendering thread, then act.
  const auto onNode = [](Ctx* c, std::uint64_t node, std::function<void(audio::Node&)> work) {
    c->graph->command([node, work](audio::Graph& g) {
      if (audio::Node* n = g.find(node)) work(*n);
    });
  };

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

  // createContext() -> ctx: a realtime context on the device. Throws when
  // there is no device; the shim then runs one silently.
  setFunction(runtime, api, "createContext", 0,
              [live](jsi::Runtime& rt, const jsi::Value&, const jsi::Value*, size_t) -> jsi::Value {
                auto b = live(rt);
                std::string error;
                if (!audio::Engine::get().open(error)) throw jsi::JSError(rt, error);
                auto c = std::make_unique<Ctx>();
                c->id = b->nextContext++;
                c->graph = std::make_shared<audio::Graph>(
                    audio::Engine::kSampleRate, std::make_shared<ContextListener>(b->channel, c->id));
                c->engineId = audio::Engine::get().add(c->graph, b->owner);
                const std::uint64_t ctx = c->id;
                b->contexts.emplace(ctx, std::move(c));
                return jsi::Value(static_cast<double>(ctx));
              });

  // createOffline(channels, length, sampleRate) -> ctx
  setFunction(runtime, api, "createOffline", 3,
              [live](jsi::Runtime& rt, const jsi::Value&, const jsi::Value* args, size_t count) -> jsi::Value {
                auto b = live(rt);
                auto c = std::make_unique<Ctx>();
                c->id = b->nextContext++;
                c->offline = true;
                c->channels = std::clamp(static_cast<int>(num(args, count, 0, 1)), 1, audio::kMaxChannels);
                c->length = static_cast<std::size_t>(std::max(1.0, num(args, count, 1, 1)));
                c->graph = std::make_shared<audio::Graph>(num(args, count, 2, 44100),
                                                          std::make_shared<ContextListener>(b->channel, c->id));
                c->graph->destination()->channelCount = c->channels;
                const std::uint64_t ctx = c->id;
                b->contexts.emplace(ctx, std::move(c));
                return jsi::Value(static_cast<double>(ctx));
              });

  setFunction(runtime, api, "suspend", 1,
              [live](jsi::Runtime& rt, const jsi::Value&, const jsi::Value* args, size_t count) -> jsi::Value {
                auto b = live(rt);
                Ctx* c = b->find(rt, id(rt, args, count, 0, "suspend"));
                if (c->engineId) audio::Engine::get().setSuspended(c->engineId, true);
                return jsi::Value::undefined();
              });
  setFunction(runtime, api, "resume", 1,
              [live](jsi::Runtime& rt, const jsi::Value&, const jsi::Value* args, size_t count) -> jsi::Value {
                auto b = live(rt);
                Ctx* c = b->find(rt, id(rt, args, count, 0, "resume"));
                if (c->engineId) {
                  audio::Engine::get().setSuspended(c->engineId, false);
                } else if (c->offline) {
                  {
                    std::lock_guard<std::mutex> lock(c->mutex);
                    c->paused = false;
                  }
                  c->cv.notify_all();
                }
                return jsi::Value::undefined();
              });
  setFunction(runtime, api, "close", 1,
              [weak](jsi::Runtime& rt, const jsi::Value&, const jsi::Value* args, size_t count) -> jsi::Value {
                if (auto b = weak.lock()) b->closeContext(id(rt, args, count, 0, "close"));
                return jsi::Value::undefined();
              });
  setFunction(runtime, api, "currentTime", 1,
              [weak](jsi::Runtime& rt, const jsi::Value&, const jsi::Value* args, size_t count) -> jsi::Value {
                auto b = weak.lock();
                if (!b) return jsi::Value(0);
                auto it = b->contexts.find(id(rt, args, count, 0, "currentTime"));
                return it == b->contexts.end() ? jsi::Value(0) : jsi::Value(it->second->graph->time());
              });

  // createNode(ctx, type, numericOptions) -> handle {id}. The destination is
  // node 1 and the AudioListener's params are on node 2 of every context.
  setFunction(runtime, api, "createNode", 3,
              [live](jsi::Runtime& rt, const jsi::Value&, const jsi::Value* args, size_t count) -> jsi::Value {
                auto b = live(rt);
                Ctx* c = b->find(rt, id(rt, args, count, 0, "createNode"));
                const std::string type = str(rt, args, count, 1);
                auto node =
                    audio::makeNode(*c->graph, type,
                                    count > 2 ? numbers(rt, args[2]) : std::unordered_map<std::string, double>());
                if (!node) throw jsi::JSError(rt, "__screenkit.audio.createNode: unknown node type " + type);
                const std::uint64_t nodeId = c->nextNode++;
                node->id = nodeId;
                c->types[nodeId] = type;
                if (node->readout) c->readouts[nodeId] = node->readout;
                // std::function needs a copyable closure: hand the node over
                // through a shared holder.
                auto holder = std::make_shared<std::unique_ptr<audio::Node>>(std::move(node));
                c->graph->command([holder](audio::Graph& g) { g.add(std::move(*holder)); });
                jsi::Object handle(rt);
                handle.setProperty(rt, "id", static_cast<double>(nodeId));
                handle.setNativeState(rt, std::make_shared<NodeHandle>(c->graph, nodeId));
                return handle;
              });

  // connect(ctx, from, output, to, input) · connectParam(ctx, from, output, to, param)
  setFunction(runtime, api, "connect", 5,
              [live](jsi::Runtime& rt, const jsi::Value&, const jsi::Value* args, size_t count) -> jsi::Value {
                auto b = live(rt);
                Ctx* c = b->find(rt, id(rt, args, count, 0, "connect"));
                const auto from = id(rt, args, count, 1, "connect");
                const int output = static_cast<int>(num(args, count, 2, 0));
                const auto to = id(rt, args, count, 3, "connect");
                const int input = static_cast<int>(num(args, count, 4, 0));
                c->graph->command([from, output, to, input](audio::Graph& g) {
                  g.connect(g.find(from), output, g.find(to), input);
                });
                return jsi::Value::undefined();
              });
  setFunction(runtime, api, "connectParam", 5,
              [live](jsi::Runtime& rt, const jsi::Value&, const jsi::Value* args, size_t count) -> jsi::Value {
                auto b = live(rt);
                Ctx* c = b->find(rt, id(rt, args, count, 0, "connectParam"));
                const auto from = id(rt, args, count, 1, "connectParam");
                const int output = static_cast<int>(num(args, count, 2, 0));
                const auto to = id(rt, args, count, 3, "connectParam");
                const std::string name = str(rt, args, count, 4);
                c->graph->command([from, output, to, name](audio::Graph& g) {
                  audio::Node* target = g.find(to);
                  if (target) g.connectParam(g.find(from), output, target->param(name));
                });
                return jsi::Value::undefined();
              });
  // disconnect(ctx, from, output|-1, to|0, input|-1) · disconnectParam(ctx, from, output|-1, to, param)
  setFunction(runtime, api, "disconnect", 5,
              [live](jsi::Runtime& rt, const jsi::Value&, const jsi::Value* args, size_t count) -> jsi::Value {
                auto b = live(rt);
                Ctx* c = b->find(rt, id(rt, args, count, 0, "disconnect"));
                const auto from = id(rt, args, count, 1, "disconnect");
                const int output = static_cast<int>(num(args, count, 2, -1));
                const auto to = static_cast<std::uint64_t>(num(args, count, 3, 0));
                const int input = static_cast<int>(num(args, count, 4, -1));
                c->graph->command([from, output, to, input](audio::Graph& g) {
                  g.disconnect(g.find(from), output, to ? g.find(to) : nullptr, input);
                });
                return jsi::Value::undefined();
              });
  setFunction(runtime, api, "disconnectParam", 5,
              [live](jsi::Runtime& rt, const jsi::Value&, const jsi::Value* args, size_t count) -> jsi::Value {
                auto b = live(rt);
                Ctx* c = b->find(rt, id(rt, args, count, 0, "disconnectParam"));
                const auto from = id(rt, args, count, 1, "disconnectParam");
                const int output = static_cast<int>(num(args, count, 2, -1));
                const auto to = id(rt, args, count, 3, "disconnectParam");
                const std::string name = str(rt, args, count, 4);
                c->graph->command([from, output, to, name](audio::Graph& g) {
                  audio::Node* target = g.find(to);
                  if (target) g.disconnectParam(g.find(from), output, target->param(name));
                });
                return jsi::Value::undefined();
              });

  // param(ctx, node, name, op, value, time, extra, curve)
  //   op: set | linear | exponential | target (extra: timeConstant) |
  //       curve (curve, extra: duration) | cancel | hold | rate (value: 1 a-rate)
  setFunction(runtime, api, "param", 8,
              [live, onNode](jsi::Runtime& rt, const jsi::Value&, const jsi::Value* args,
                             size_t count) -> jsi::Value {
                auto b = live(rt);
                Ctx* c = b->find(rt, id(rt, args, count, 0, "param"));
                const auto node = id(rt, args, count, 1, "param");
                const std::string name = str(rt, args, count, 2);
                const std::string op = str(rt, args, count, 3);
                const double value = num(args, count, 4, 0);
                const double time = num(args, count, 5, 0);
                const double extra = num(args, count, 6, 0);
                auto curve = std::make_shared<std::vector<float>>(count > 7 ? floats(rt, args[7]) : std::vector<float>());
                onNode(c, node, [name, op, value, time, extra, curve](audio::Node& n) {
                  audio::Param* p = n.param(name);
                  if (!p) return;
                  using E = audio::Param::EventType;
                  if (op == "set") p->insert({E::Set, time, value});
                  else if (op == "linear") p->insert({E::Linear, time, value});
                  else if (op == "exponential") p->insert({E::Exponential, time, value});
                  else if (op == "target") p->insert({E::Target, time, value, extra});
                  else if (op == "curve") p->insert({E::Curve, time, 0, 0, extra, *curve});
                  else if (op == "cancel") p->cancel(time, false);
                  else if (op == "hold") p->cancel(time, true);
                  else if (op == "rate") p->setAutomationRate(value != 0);
                });
                return jsi::Value::undefined();
              });

  // set(ctx, node, name, number|boolean|string|Float32Array)
  setFunction(runtime, api, "set", 4,
              [live, onNode](jsi::Runtime& rt, const jsi::Value&, const jsi::Value* args,
                             size_t count) -> jsi::Value {
                auto b = live(rt);
                Ctx* c = b->find(rt, id(rt, args, count, 0, "set"));
                const auto node = id(rt, args, count, 1, "set");
                const std::string name = str(rt, args, count, 2);
                if (count > 3 && (args[3].isNumber() || args[3].isBool())) {
                  const double v = args[3].isNumber() ? args[3].getNumber() : (args[3].getBool() ? 1 : 0);
                  onNode(c, node, [name, v](audio::Node& n) {
                    // The AudioNode channel attributes every node has.
                    if (name == "channelCount") n.channelCount = std::clamp(static_cast<int>(v), 1, audio::kMaxChannels);
                    else if (name == "channelCountMode") n.countMode = static_cast<audio::CountMode>(static_cast<int>(v));
                    else if (name == "channelInterpretation") n.interpretation = static_cast<audio::Interpretation>(static_cast<int>(v));
                    else n.setNumber(name, v);
                  });
                } else if (count > 3 && args[3].isString()) {
                  const std::string v = args[3].getString(rt).utf8(rt);
                  onNode(c, node, [name, v](audio::Node& n) { n.setString(name, v); });
                } else {
                  auto v = std::make_shared<std::vector<float>>(count > 3 ? floats(rt, args[3]) : std::vector<float>());
                  onNode(c, node, [name, v](audio::Node& n) { n.setFloats(name, *v); });
                }
                return jsi::Value::undefined();
              });
  // coefficients(ctx, node, name, a, b): IIR feedforward/feedback, or a
  // PeriodicWave's real/imag ("periodicWave", or "periodicWaveRaw" unnormalized).
  setFunction(runtime, api, "coefficients", 5,
              [live, onNode](jsi::Runtime& rt, const jsi::Value&, const jsi::Value* args,
                             size_t count) -> jsi::Value {
                auto b = live(rt);
                Ctx* c = b->find(rt, id(rt, args, count, 0, "coefficients"));
                const auto node = id(rt, args, count, 1, "coefficients");
                const std::string name = str(rt, args, count, 2);
                auto a = std::make_shared<std::vector<double>>(count > 3 ? doubles(rt, args[3]) : std::vector<double>());
                auto bs = std::make_shared<std::vector<double>>(count > 4 ? doubles(rt, args[4]) : std::vector<double>());
                onNode(c, node, [name, a, bs](audio::Node& n) { n.setDoubles(name, *a, *bs); });
                return jsi::Value::undefined();
              });

  // setBuffer(ctx, node, pcm|null, normalize)
  setFunction(runtime, api, "setBuffer", 4,
              [live, onNode](jsi::Runtime& rt, const jsi::Value&, const jsi::Value* args,
                             size_t count) -> jsi::Value {
                auto b = live(rt);
                Ctx* c = b->find(rt, id(rt, args, count, 0, "setBuffer"));
                const auto node = id(rt, args, count, 1, "setBuffer");
                std::shared_ptr<const audio::Pcm> pcm;
                if (count > 2 && args[2].isObject() && args[2].getObject(rt).hasNativeState<PcmHandle>(rt)) {
                  pcm = args[2].getObject(rt).getNativeState<PcmHandle>(rt)->pcm;
                }
                if (c->types[node] == "convolver") {
                  // Transformed here, on the JS thread, not on the audio thread.
                  const bool normalize = count > 3 && args[3].isBool() && args[3].getBool();
                  std::shared_ptr<const audio::ConvolverKernel> kernel;
                  if (pcm) kernel = audio::makeConvolverKernel(*pcm, normalize, pcm->sampleRate);
                  onNode(c, node, [kernel](audio::Node& n) { n.setKernel(kernel); });
                } else {
                  onNode(c, node, [pcm](audio::Node& n) { n.setPcm("buffer", pcm); });
                }
                return jsi::Value::undefined();
              });

  // start(ctx, node, when, offset, duration) · stop(ctx, node, when)
  setFunction(runtime, api, "start", 5,
              [live, onNode](jsi::Runtime& rt, const jsi::Value&, const jsi::Value* args,
                             size_t count) -> jsi::Value {
                auto b = live(rt);
                const auto ctx = id(rt, args, count, 0, "start");
                Ctx* c = b->find(rt, ctx);
                const auto node = id(rt, args, count, 1, "start");
                const double when = num(args, count, 2, 0);
                const double offset = num(args, count, 3, 0);
                const double duration = num(args, count, 4, std::numeric_limits<double>::infinity());
                onNode(c, node, [when, offset, duration](audio::Node& n) { n.start(when, offset, duration); });
                if (b->playing.insert({ctx, node}).second) b->hold();
                return jsi::Value::undefined();
              });
  setFunction(runtime, api, "stop", 3,
              [live, onNode](jsi::Runtime& rt, const jsi::Value&, const jsi::Value* args,
                             size_t count) -> jsi::Value {
                auto b = live(rt);
                Ctx* c = b->find(rt, id(rt, args, count, 0, "stop"));
                const auto node = id(rt, args, count, 1, "stop");
                const double when = num(args, count, 2, 0);
                onNode(c, node, [when](audio::Node& n) { n.stop(when); });
                return jsi::Value::undefined();
              });

  // readSamples(ctx, node, Float32Array): an analyser's latest input, oldest
  // first. readValue(ctx, node): a compressor's reduction, an element's position.
  setFunction(runtime, api, "readSamples", 3,
              [live](jsi::Runtime& rt, const jsi::Value&, const jsi::Value* args, size_t count) -> jsi::Value {
                auto b = live(rt);
                Ctx* c = b->find(rt, id(rt, args, count, 0, "readSamples"));
                auto it = c->readouts.find(id(rt, args, count, 1, "readSamples"));
                if (it == c->readouts.end() || count < 3 || !args[2].isObject()) return jsi::Value::undefined();
                jsi::Object array = args[2].getObject(rt);
                jsi::ArrayBuffer ab = array.getProperty(rt, "buffer").getObject(rt).getArrayBuffer(rt);
                const auto offset = static_cast<size_t>(array.getProperty(rt, "byteOffset").asNumber());
                const auto n = static_cast<size_t>(array.getProperty(rt, "length").asNumber());
                if (offset + n * sizeof(float) > ab.size(rt)) return jsi::Value::undefined();
                float* dst = reinterpret_cast<float*>(ab.data(rt) + offset);
                audio::Readout& r = *it->second;
                std::lock_guard<std::mutex> lock(c->graph->readLock());
                const size_t ring = r.ring.size();
                if (ring == 0) return jsi::Value::undefined();
                const size_t take = std::min(n, ring);
                for (size_t i = 0; i < take; ++i) dst[i] = r.ring[(r.write + ring - take + i) % ring];
                return jsi::Value::undefined();
              });
  setFunction(runtime, api, "readValue", 2,
              [live](jsi::Runtime& rt, const jsi::Value&, const jsi::Value* args, size_t count) -> jsi::Value {
                auto b = live(rt);
                Ctx* c = b->find(rt, id(rt, args, count, 0, "readValue"));
                auto it = c->readouts.find(id(rt, args, count, 1, "readValue"));
                return it == c->readouts.end() ? jsi::Value(0) : jsi::Value(it->second->value.load());
              });

  // An OfflineAudioContext: startRendering(ctx), suspendAt(ctx, frame).
  setFunction(runtime, api, "startRendering", 1,
              [live](jsi::Runtime& rt, const jsi::Value&, const jsi::Value* args, size_t count) -> jsi::Value {
                auto b = live(rt);
                Ctx* c = b->find(rt, id(rt, args, count, 0, "startRendering"));
                if (!c->offline || c->worker.joinable()) {
                  throw jsi::JSError(rt, "__screenkit.audio.startRendering: not a fresh offline context");
                }
                b->hold();
                std::weak_ptr<EventChannel> ch = b->channel;
                c->worker = std::thread([c, ch] { AudioBinding::runOffline(c, ch); });
                return jsi::Value::undefined();
              });
  setFunction(runtime, api, "suspendAt", 2,
              [live](jsi::Runtime& rt, const jsi::Value&, const jsi::Value* args, size_t count) -> jsi::Value {
                auto b = live(rt);
                Ctx* c = b->find(rt, id(rt, args, count, 0, "suspendAt"));
                std::lock_guard<std::mutex> lock(c->mutex);
                c->suspendFrames.insert(static_cast<std::uint64_t>(num(args, count, 1, 0)));
                return jsi::Value::undefined();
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
                  std::memcpy(channel->samples.data(), buffer.data(rt), std::min(frames, pcm->frames) * sizeof(float));
                  pcm->channels.push_back(std::move(channel));
                }
                jsi::Object handle(rt);
                handle.setNativeState(rt, std::make_shared<PcmHandle>(pcm));
                return handle;
              });

  setFunction(runtime, api, "decode", 1,
              [live](jsi::Runtime& rt, const jsi::Value&, const jsi::Value* args, size_t count) -> jsi::Value {
                auto b = live(rt);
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

  jsi::Object host = runtime.global().getPropertyAsObject(runtime, "__screenkit");
  host.setProperty(runtime, "audio", api);
  binding->api = std::make_unique<jsi::Object>(host.getPropertyAsObject(runtime, "audio"));
  return binding;
}

void shutdownAudio(AudioBinding& binding) { binding.shutdown(); }

}  // namespace screenkit
