// Copyright (c) ScreenKit contributors. MIT.
//
// One AudioContext's node graph, rendered the way the Web Audio spec and every
// browser render it: in quanta of 128 frames, pulled from the destination, each
// node at most once per quantum. Owned and touched only by the thread that
// renders it (SDL's audio thread, or an OfflineAudioContext's worker); the JS
// thread reaches it through commands, applied at the next quantum boundary.
#pragma once

#include <array>
#include <atomic>
#include <cstdint>
#include <functional>
#include <limits>
#include <memory>
#include <mutex>
#include <string>
#include <unordered_map>
#include <vector>

#include "AudioDecode.h"

namespace screenkit::audio {

constexpr int kQuantum = 128;
constexpr int kMaxChannels = 32;

enum class CountMode { Max, ClampedMax, Explicit };
enum class Interpretation { Speakers, Discrete };

/// N channels of one quantum.
struct Bus {
  int channels = 1;
  bool silent = true;
  std::vector<float> samples;  // kMaxChannels * kQuantum, allocated once
  Bus() : samples(static_cast<std::size_t>(kMaxChannels) * kQuantum, 0.0f) {}
  float* channel(int c) { return samples.data() + static_cast<std::size_t>(c) * kQuantum; }
  const float* channel(int c) const { return samples.data() + static_cast<std::size_t>(c) * kQuantum; }
  void zero(int count);
};

/// Mix `from` into `into` (which has `into.channels`), up- or down-mixing by
/// the spec's rules for `interp`.
void mixInto(Bus& into, const Bus& from, Interpretation interp);

class Graph;
class Node;

/// What JS reads back from a node synchronously: an analyser's recent input,
/// a compressor's reduction, a media element's position. Shared between the
/// node (rendering thread) and the binding (JS thread).
struct Readout {
  std::mutex lock;
  std::vector<float> ring;  // analyser: the last samples, mono
  std::size_t write = 0;
  std::atomic<double> value{0};
};

/// A convolver's impulse response, transformed ahead of time on the JS thread.
struct ConvolverKernel;
std::shared_ptr<const ConvolverKernel> makeConvolverKernel(const Pcm& pcm, bool normalize, double sampleRate);

/// An AudioParam: its automation timeline, evaluated per frame (a-rate) or per
/// quantum (k-rate), plus the audio of any nodes connected to it.
class Param {
 public:
  enum class EventType { Set, Linear, Exponential, Target, Curve };
  struct Event {
    Event(EventType type, double time, double value = 0, double timeConstant = 0, double duration = 0,
          std::vector<float> curve = {})
        : type(type), time(time), value(value), timeConstant(timeConstant), duration(duration),
          curve(std::move(curve)) {}
    EventType type;
    double time;
    double value;
    double timeConstant;  // Target
    double duration;      // Curve
    std::vector<float> curve;
  };

  Param(Node* owner, double value, double min, double max, bool aRate)
      : owner(owner), value_(value), min_(min), max_(max), aRate_(aRate) {}

  void setAutomationRate(bool aRate) { aRate_ = aRate; }
  void insert(Event event);
  /// cancelScheduledValues(time), or cancelAndHoldAtTime when `hold`.
  void cancel(double time, bool hold);
  /// This quantum's values, `kQuantum` of them (all equal when k-rate).
  const float* compute(Graph& graph);
  /// The timeline's value at `time`, before modulation.
  double valueAt(double time);

  Node* owner;
  std::vector<std::pair<Node*, int>> inputs;  // modulating outputs

 private:
  double value_;
  double min_, max_;
  bool aRate_;
  std::vector<Event> events_;
  // The value the timeline had where the event before the current one ended:
  // a ramp starts from here.
  std::array<float, kQuantum> values_{};
  std::uint64_t computed_ = std::numeric_limits<std::uint64_t>::max();
};

/// What a node tells JS: each runs on the rendering thread.
class GraphListener {
 public:
  virtual ~GraphListener() = default;
  virtual void ended(std::uint64_t node) = 0;
  virtual void elementEnded(std::uint64_t node) = 0;
};

class Node {
 public:
  Node(Graph& graph, int inputs, int outputs);
  virtual ~Node() = default;

  /// Render this quantum: read `inputBus(i)` (already mixed) and the params,
  /// write `outputs`.
  virtual void process(Graph& graph) = 0;
  /// The channel count of output `o`, given the computed input counts.
  virtual int outputChannels(int o) const;
  /// A source that is not playing yet, or has finished, renders silence and
  /// may be collected once JS lets go of it.
  virtual bool finished() const { return false; }
  /// Nodes whose output must not wait on their input (DelayNode in a cycle).
  virtual bool isDelay() const { return false; }
  virtual void setNumber(const std::string&, double) {}
  virtual void setString(const std::string&, const std::string&) {}
  virtual void setFloats(const std::string&, std::vector<float>) {}
  virtual void setDoubles(const std::string&, std::vector<double>, std::vector<double>) {}
  virtual void setPcm(const std::string&, std::shared_ptr<const Pcm>) {}
  virtual void start(double, double, double) {}
  virtual void stop(double) {}
  virtual void setKernel(std::shared_ptr<const ConvolverKernel>) {}

  Param* param(const std::string& name);
  Param& addParam(const std::string& name, double value, double min, double max, bool aRate);

  std::uint64_t id = 0;
  int channelCount = 2;
  CountMode countMode = CountMode::Max;
  Interpretation interpretation = Interpretation::Speakers;
  bool released = false;  // JS no longer holds it
  std::shared_ptr<Readout> readout;  // set by nodes JS reads from

  // inputs[i]: the (node, output) pairs connected to input i.
  std::vector<std::vector<std::pair<Node*, int>>> inputs;
  std::vector<Bus> inputBuses;
  std::vector<Bus> outputs;
  std::vector<std::pair<std::string, std::unique_ptr<Param>>> params;

  // Rendering state.
  std::uint64_t rendered = std::numeric_limits<std::uint64_t>::max();
  bool rendering = false;

 protected:
  /// The channel count input `i` mixes to, by channelCount and countMode.
  int computedInputChannels(int i) const;
  friend class Graph;
};

class Graph {
 public:
  Graph(double sampleRate, std::shared_ptr<GraphListener> listener);
  ~Graph();

  double sampleRate() const { return sampleRate_; }
  /// The first frame of the quantum being rendered, on the context's clock.
  std::uint64_t frame() const { return frame_.load(std::memory_order_relaxed); }
  std::uint64_t quantum() const { return quantum_; }
  double time() const { return static_cast<double>(frame()) / sampleRate_; }
  GraphListener* listener() const { return listener_.get(); }

  /// Any thread: queue work for the next quantum boundary.
  void command(std::function<void(Graph&)> work);
  /// Rendering thread: apply the queue, render one quantum, write its first
  /// `channels` destination channels interleaved into `out` (kQuantum frames).
  void renderQuantum(float* out, int channels);

  // Called by commands, on the rendering thread.
  void add(std::unique_ptr<Node> node);
  Node* find(std::uint64_t id);
  void connect(Node* from, int output, Node* to, int input);
  void connectParam(Node* from, int output, Param* to);
  /// Disconnect `from`'s output (all when < 0) from `to` (all when null),
  /// input `input` (all when < 0); and from params when `toParam` (or all).
  void disconnect(Node* from, int output, Node* to, int input);
  void disconnectParam(Node* from, int output, Param* to);
  void release(Node* node);

  Node* destination() const { return destination_; }
  /// The context's AudioListener params live on this node.
  Node* listenerNode() const { return listenerNode_; }

  /// Pull `node` for this quantum. False when it sits on a cycle with no delay
  /// in it, which renders as silence.
  bool pull(Node* node);
  /// Mix input `i` of `node` into its input bus.
  void gatherInput(Node* node, int i);

  /// A lock for the few things JS reads synchronously (analysers).
  std::mutex& readLock() { return readLock_; }

 private:
  void collect();

  double sampleRate_;
  std::shared_ptr<GraphListener> listener_;
  std::atomic<std::uint64_t> frame_{0};
  std::uint64_t quantum_ = 0;
  std::unordered_map<std::uint64_t, std::unique_ptr<Node>> nodes_;
  std::vector<Node*> order_;
  Node* destination_ = nullptr;
  Node* listenerNode_ = nullptr;
  std::mutex commandsMutex_;
  std::vector<std::function<void(Graph&)>> commands_;
  std::vector<std::function<void(Graph&)>> applying_;
  std::mutex readLock_;
};

/// Make a node of a Web Audio type ("gain", "oscillator", ...) with its
/// construction options. Null for an unknown type. Any thread: the node is not
/// in a graph yet.
std::unique_ptr<Node> makeNode(Graph& graph, const std::string& type,
                               const std::unordered_map<std::string, double>& options);

}  // namespace screenkit::audio
