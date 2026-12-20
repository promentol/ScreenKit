// Copyright (c) ScreenKit contributors. MIT.
#include "Graph.h"

#include <algorithm>
#include <cmath>
#include <cstring>

namespace screenkit::audio {

// ---- buses and the mixing rules ----------------------------------------------

void Bus::zero(int count) {
  std::fill(samples.begin(), samples.begin() + static_cast<std::ptrdiff_t>(count) * kQuantum, 0.0f);
}

namespace {

void addScaled(float* dst, const float* src, float k) {
  for (int i = 0; i < kQuantum; ++i) dst[i] += src[i] * k;
}

void discrete(Bus& into, const Bus& from) {
  const int n = std::min(into.channels, from.channels);
  for (int c = 0; c < n; ++c) addScaled(into.channel(c), from.channel(c), 1.0f);
}

}  // namespace

// The spec's "Channel up-mixing and down-mixing": the speaker layouts are
// mono, stereo (L R), quad (L R SL SR) and 5.1 (L R C LFE SL SR). Anything
// else, and `discrete`, copies channel for channel and drops or zero-fills.
void mixInto(Bus& into, const Bus& from, Interpretation interp) {
  const int in = from.channels;
  const int out = into.channels;
  if (in == out || interp == Interpretation::Discrete) {
    discrete(into, from);
    return;
  }
  const auto layout = [](int n) { return n == 1 || n == 2 || n == 4 || n == 6; };
  if (!layout(in) || !layout(out)) {
    discrete(into, from);
    return;
  }
  constexpr float h = 0.7071067811865476f;
  auto o = [&](int c) { return into.channel(c); };
  auto i = [&](int c) { return from.channel(c); };
  if (in == 1) {
    if (out == 2 || out == 4) {
      addScaled(o(0), i(0), 1);
      addScaled(o(1), i(0), 1);
    } else {  // 6
      addScaled(o(2), i(0), 1);
    }
  } else if (in == 2) {
    if (out == 1) {
      addScaled(o(0), i(0), 0.5f);
      addScaled(o(0), i(1), 0.5f);
    } else {  // 4, 6
      addScaled(o(0), i(0), 1);
      addScaled(o(1), i(1), 1);
    }
  } else if (in == 4) {
    if (out == 1) {
      for (int c = 0; c < 4; ++c) addScaled(o(0), i(c), 0.25f);
    } else if (out == 2) {
      addScaled(o(0), i(0), 0.5f);
      addScaled(o(0), i(2), 0.5f);
      addScaled(o(1), i(1), 0.5f);
      addScaled(o(1), i(3), 0.5f);
    } else {  // 6
      addScaled(o(0), i(0), 1);
      addScaled(o(1), i(1), 1);
      addScaled(o(4), i(2), 1);
      addScaled(o(5), i(3), 1);
    }
  } else {  // 6
    if (out == 1) {
      addScaled(o(0), i(0), h);
      addScaled(o(0), i(1), h);
      addScaled(o(0), i(2), 1);
      addScaled(o(0), i(4), 0.5f);
      addScaled(o(0), i(5), 0.5f);
    } else if (out == 2) {
      addScaled(o(0), i(0), 1);
      addScaled(o(0), i(2), h);
      addScaled(o(0), i(4), h);
      addScaled(o(1), i(1), 1);
      addScaled(o(1), i(2), h);
      addScaled(o(1), i(5), h);
    } else {  // 4
      addScaled(o(0), i(0), 1);
      addScaled(o(0), i(2), h);
      addScaled(o(1), i(1), 1);
      addScaled(o(1), i(2), h);
      addScaled(o(2), i(4), 1);
      addScaled(o(3), i(5), 1);
    }
  }
}

// ---- AudioParam --------------------------------------------------------------

void Param::insert(Event event) {
  // After any event already at the same time, as the spec orders them.
  auto at = std::upper_bound(events_.begin(), events_.end(), event.time,
                             [](double t, const Event& e) { return t < e.time; });
  events_.insert(at, std::move(event));
}

void Param::cancel(double time, bool hold) {
  double held = 0;
  if (hold) held = valueAt(time);
  events_.erase(std::remove_if(events_.begin(), events_.end(),
                               [time](const Event& e) { return e.time >= time; }),
                events_.end());
  if (hold) insert(Event{EventType::Set, time, held});
}

namespace {

double targetAt(double start, double from, double target, double timeConstant, double t) {
  if (timeConstant <= 0) return target;
  return target + (from - target) * std::exp(-(t - start) / timeConstant);
}

double curveAt(const Param::Event& e, double t) {
  const auto n = e.curve.size();
  if (n == 0) return e.value;
  if (t >= e.time + e.duration || e.duration <= 0) return e.curve.back();
  const double pos = (t - e.time) / e.duration * static_cast<double>(n - 1);
  const auto k = static_cast<std::size_t>(pos);
  if (k + 1 >= n) return e.curve.back();
  const double f = pos - static_cast<double>(k);
  return e.curve[k] + (e.curve[k + 1] - e.curve[k]) * f;
}

}  // namespace

double Param::valueAt(double t) {
  // The state the events before `i` leave behind: a ramp starts from here.
  double prevTime = 0;
  double prevValue = value_;
  const Event* target = nullptr;  // a setTarget still running
  for (std::size_t i = 0; i < events_.size(); ++i) {
    const Event& e = events_[i];
    if (target != nullptr) {
      // A setTarget runs until the next event begins; that event starts from
      // the value the curve has reached.
      const double end = std::min(t, e.time);
      prevValue = targetAt(target->time, prevValue, target->value, target->timeConstant, end);
      prevTime = end;
      target = nullptr;
      if (e.time > t && e.type != EventType::Linear && e.type != EventType::Exponential) return prevValue;
    }
    if (e.time > t) {
      if (e.type == EventType::Linear) {
        if (e.time <= prevTime) return e.value;
        return prevValue + (e.value - prevValue) * (t - prevTime) / (e.time - prevTime);
      }
      if (e.type == EventType::Exponential) {
        if (e.time <= prevTime || prevValue * e.value <= 0) return prevValue;
        return prevValue * std::pow(e.value / prevValue, (t - prevTime) / (e.time - prevTime));
      }
      return prevValue;
    }
    switch (e.type) {
      case EventType::Set:
      case EventType::Linear:
      case EventType::Exponential:
        prevValue = e.value;
        prevTime = e.time;
        break;
      case EventType::Target:
        target = &e;
        prevTime = e.time;
        break;
      case EventType::Curve:
        if (t < e.time + e.duration) return curveAt(e, t);
        prevValue = e.curve.empty() ? prevValue : e.curve.back();
        prevTime = e.time + e.duration;
        break;
    }
  }
  if (target != nullptr) return targetAt(target->time, prevValue, target->value, target->timeConstant, t);
  return prevValue;
}

const float* Param::compute(Graph& graph) {
  if (computed_ == graph.quantum()) return values_.data();
  computed_ = graph.quantum();
  const double rate = graph.sampleRate();
  const double t0 = static_cast<double>(graph.frame()) / rate;

  // Events wholly in the past fold into the intrinsic value, so evaluation
  // stays cheap for a page that schedules thousands of them.
  while (events_.size() >= 2 && events_[1].time <= t0 &&
         (events_[0].type == EventType::Set || events_[0].type == EventType::Linear ||
          events_[0].type == EventType::Exponential) &&
         events_[1].type == EventType::Set) {
    value_ = events_[0].value;
    events_.erase(events_.begin());
  }

  if (events_.empty()) {
    values_.fill(static_cast<float>(value_));
  } else if (!aRate_) {
    values_.fill(static_cast<float>(valueAt(t0)));
  } else {
    for (int i = 0; i < kQuantum; ++i) values_[i] = static_cast<float>(valueAt(t0 + i / rate));
  }

  // Modulation: the connected outputs, down-mixed to mono and summed.
  if (!inputs.empty()) {
    static thread_local Bus mono;
    mono.channels = 1;
    mono.zero(1);
    for (auto& input : inputs) {
      if (!graph.pull(input.first)) continue;
      const Bus& from = input.first->outputs[static_cast<std::size_t>(input.second)];
      if (!from.silent) mixInto(mono, from, Interpretation::Speakers);
    }
    const float* m = mono.channel(0);
    if (aRate_) {
      for (int i = 0; i < kQuantum; ++i) values_[i] += m[i];
    } else {
      values_.fill(values_[0] + m[0]);
    }
  }
  const float lo = static_cast<float>(min_);
  const float hi = static_cast<float>(max_);
  for (float& v : values_) v = std::isnan(v) ? lo : std::clamp(v, lo, hi);
  return values_.data();
}

// ---- nodes -----------------------------------------------------------------------

Node::Node(Graph&, int inputCount, int outputCount)
    : inputs(static_cast<std::size_t>(inputCount)),
      inputBuses(static_cast<std::size_t>(inputCount)),
      outputs(static_cast<std::size_t>(outputCount)) {}

int Node::outputChannels(int) const {
  return inputBuses.empty() ? 1 : inputBuses[0].channels;
}

Param* Node::param(const std::string& name) {
  for (auto& p : params) {
    if (p.first == name) return p.second.get();
  }
  return nullptr;
}

Param& Node::addParam(const std::string& name, double value, double min, double max, bool aRate) {
  params.emplace_back(name, std::make_unique<Param>(this, value, min, max, aRate));
  return *params.back().second;
}

int Node::computedInputChannels(int i) const {
  int widest = 0;
  for (const auto& input : inputs[static_cast<std::size_t>(i)]) {
    const Bus& from = input.first->outputs[static_cast<std::size_t>(input.second)];
    if (!from.silent || widest == 0) widest = std::max(widest, from.channels);
  }
  if (widest == 0) widest = 1;
  switch (countMode) {
    case CountMode::Max: return widest;
    case CountMode::ClampedMax: return std::min(widest, channelCount);
    case CountMode::Explicit: return channelCount;
  }
  return widest;
}

// ---- the graph ------------------------------------------------------------------

namespace {

class Destination final : public Node {
 public:
  explicit Destination(Graph& g) : Node(g, 1, 1) {
    channelCount = 2;
    countMode = CountMode::Explicit;
  }
  void process(Graph&) override {
    Bus& out = outputs[0];
    const Bus& in = inputBuses[0];
    out.channels = in.channels;
    out.silent = in.silent;
    std::memcpy(out.samples.data(), in.samples.data(), sizeof(float) * kQuantum * in.channels);
  }
};

/// Holds the AudioListener's params; never pulled itself.
class ListenerNode final : public Node {
 public:
  explicit ListenerNode(Graph& g) : Node(g, 0, 0) {
    const double big = 3.4028234663852886e38;
    addParam("positionX", 0, -big, big, true);
    addParam("positionY", 0, -big, big, true);
    addParam("positionZ", 0, -big, big, true);
    addParam("forwardX", 0, -big, big, true);
    addParam("forwardY", 0, -big, big, true);
    addParam("forwardZ", -1, -big, big, true);
    addParam("upX", 0, -big, big, true);
    addParam("upY", 1, -big, big, true);
    addParam("upZ", 0, -big, big, true);
  }
  void process(Graph&) override {}
};

}  // namespace

Graph::Graph(double sampleRate, std::shared_ptr<GraphListener> listener)
    : sampleRate_(sampleRate), listener_(std::move(listener)) {
  auto dest = std::make_unique<Destination>(*this);
  dest->id = 1;
  destination_ = dest.get();
  add(std::move(dest));
  auto lis = std::make_unique<ListenerNode>(*this);
  lis->id = 2;
  listenerNode_ = lis.get();
  add(std::move(lis));
  commands_.reserve(256);
  applying_.reserve(256);
}

Graph::~Graph() = default;

void Graph::command(std::function<void(Graph&)> work) {
  std::lock_guard<std::mutex> lock(commandsMutex_);
  commands_.push_back(std::move(work));
}

void Graph::add(std::unique_ptr<Node> node) {
  Node* raw = node.get();
  nodes_[node->id] = std::move(node);
  order_.push_back(raw);
}

Node* Graph::find(std::uint64_t id) {
  auto it = nodes_.find(id);
  return it == nodes_.end() ? nullptr : it->second.get();
}

void Graph::connect(Node* from, int output, Node* to, int input) {
  if (!from || !to || output < 0 || input < 0 || output >= static_cast<int>(from->outputs.size()) ||
      input >= static_cast<int>(to->inputs.size())) {
    return;
  }
  auto& list = to->inputs[static_cast<std::size_t>(input)];
  const auto edge = std::make_pair(from, output);
  if (std::find(list.begin(), list.end(), edge) == list.end()) list.push_back(edge);
}

void Graph::connectParam(Node* from, int output, Param* to) {
  if (!from || !to || output < 0 || output >= static_cast<int>(from->outputs.size())) return;
  const auto edge = std::make_pair(from, output);
  if (std::find(to->inputs.begin(), to->inputs.end(), edge) == to->inputs.end()) to->inputs.push_back(edge);
}

void Graph::disconnect(Node* from, int output, Node* to, int input) {
  if (!from) return;
  for (Node* node : order_) {
    if (to && node != to) continue;
    for (std::size_t i = 0; i < node->inputs.size(); ++i) {
      if (input >= 0 && static_cast<int>(i) != input) continue;
      auto& list = node->inputs[i];
      list.erase(std::remove_if(list.begin(), list.end(),
                                [&](const std::pair<Node*, int>& e) {
                                  return e.first == from && (output < 0 || e.second == output);
                                }),
                 list.end());
    }
    if (!to) {
      for (auto& p : node->params) disconnectParam(from, output, p.second.get());
    }
  }
}

void Graph::disconnectParam(Node* from, int output, Param* to) {
  if (!from || !to) return;
  to->inputs.erase(std::remove_if(to->inputs.begin(), to->inputs.end(),
                                  [&](const std::pair<Node*, int>& e) {
                                    return e.first == from && (output < 0 || e.second == output);
                                  }),
                   to->inputs.end());
}

void Graph::release(Node* node) {
  if (node && node != destination_ && node != listenerNode_) node->released = true;
}

bool Graph::pull(Node* node) {
  if (node->rendered == quantum_) return true;
  if (node->rendering) {
    // A cycle. Only a DelayNode may close one: its output for this quantum
    // comes from what it was given before, so it can be produced first.
    if (!node->isDelay()) return false;
    node->process(*this);  // the delay sees `rendering` and renders from history
    node->rendered = quantum_;
    return true;
  }
  node->rendering = true;
  // A node that reaches itself without a DelayNode on the way is in a cycle,
  // and the spec mutes every node in one.
  bool cyclic = false;
  for (auto& list : node->inputs) {
    for (auto& edge : list) cyclic = !pull(edge.first) || cyclic;
  }
  for (auto& p : node->params) {
    for (auto& edge : p.second->inputs) cyclic = !pull(edge.first) || cyclic;
    p.second->compute(*this);
  }
  for (std::size_t i = 0; i < node->inputs.size(); ++i) gatherInput(node, static_cast<int>(i));
  for (std::size_t o = 0; o < node->outputs.size(); ++o) {
    node->outputs[o].channels = std::clamp(node->outputChannels(static_cast<int>(o)), 1, kMaxChannels);
  }
  node->rendering = false;
  node->process(*this);
  if (cyclic) {
    for (auto& out : node->outputs) {
      out.zero(out.channels);
      out.silent = true;
    }
  }
  node->rendered = quantum_;
  return true;
}

void Graph::gatherInput(Node* node, int i) {
  Bus& bus = node->inputBuses[static_cast<std::size_t>(i)];
  bus.channels = std::clamp(node->computedInputChannels(i), 1, kMaxChannels);
  bus.zero(bus.channels);
  bus.silent = true;
  for (auto& edge : node->inputs[static_cast<std::size_t>(i)]) {
    if (edge.first->rendered != quantum_ && edge.first->rendering) continue;  // a delay-less cycle
    const Bus& from = edge.first->outputs[static_cast<std::size_t>(edge.second)];
    if (from.silent) continue;
    mixInto(bus, from, node->interpretation);
    bus.silent = false;
  }
}

void Graph::renderQuantum(float* out, int channels) {
  {
    std::lock_guard<std::mutex> lock(commandsMutex_);
    applying_.swap(commands_);
  }
  for (auto& work : applying_) work(*this);
  applying_.clear();

  pull(destination_);
  // Everything else too: a source nobody listens to still plays out its time
  // and fires `ended`, and an analyser still sees its input.
  for (std::size_t i = 0; i < order_.size(); ++i) {
    if (order_[i]->rendered != quantum_ && order_[i] != listenerNode_) pull(order_[i]);
  }

  const Bus& result = destination_->outputs[0];
  if (out != nullptr) {
    static thread_local Bus mixed;
    mixed.channels = channels;
    mixed.zero(channels);
    if (!result.silent) mixInto(mixed, result, Interpretation::Speakers);
    for (int f = 0; f < kQuantum; ++f) {
      for (int c = 0; c < channels; ++c) out[f * channels + c] = mixed.channel(c)[f];
    }
  }
  frame_ += kQuantum;
  ++quantum_;
  if ((quantum_ & 31) == 0) collect();
}

// A node JS has let go of goes once nothing can make it sound again: a source
// that has finished, or any other node with nothing connected to it.
void Graph::collect() {
  bool removed = true;
  while (removed) {
    removed = false;
    for (std::size_t i = 0; i < order_.size(); ++i) {
      Node* node = order_[i];
      if (!node->released) continue;
      bool fed = false;
      for (auto& list : node->inputs) fed = fed || !list.empty();
      for (auto& p : node->params) fed = fed || !p.second->inputs.empty();
      const bool isSource = node->inputs.empty();
      if (isSource ? !node->finished() : fed) continue;
      disconnect(node, -1, nullptr, -1);
      order_.erase(order_.begin() + static_cast<std::ptrdiff_t>(i));
      nodes_.erase(node->id);
      removed = true;
      break;
    }
  }
}

}  // namespace screenkit::audio
