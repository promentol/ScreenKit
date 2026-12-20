// Copyright (c) ScreenKit contributors. MIT.
//
// The Web Audio nodes, each following the spec's processing model. Every node
// renders one quantum at a time from its mixed input buses and its params'
// computed values (Graph.cpp has done both before process() runs).
#include <algorithm>
#include <cmath>
#include <complex>
#include <cstring>
#include <mutex>

#include "Fft.h"
#include "Graph.h"

namespace screenkit::audio {

namespace {

constexpr double kBig = 3.4028234663852886e38;
constexpr double kPi = 3.14159265358979323846;

double option(const std::unordered_map<std::string, double>& o, const char* name, double fallback) {
  auto it = o.find(name);
  return it == o.end() ? fallback : it->second;
}

void silence(Bus& bus) {
  bus.zero(bus.channels);
  bus.silent = true;
}

// ---- scheduled sources ------------------------------------------------------------

/// AudioScheduledSourceNode: start(when), stop(when), and `ended` once.
class Scheduled : public Node {
 public:
  Scheduled(Graph& g, int outputs) : Node(g, 0, outputs) {}

  void start(double when, double, double) override {
    if (started_) return;
    started_ = true;
    startFrame_ = std::max(0.0, when) * rate_;
  }
  void stop(double when) override {
    if (!started_) return;
    stopFrame_ = std::max(0.0, when) * rate_;
  }
  bool finished() const override { return ended_ || !started_; }

 protected:
  /// The frames of this quantum the source is active in: [begin, end).
  /// False when it is not active at all, and ends it once past its stop time.
  bool window(Graph& g, int& begin, int& end) {
    rate_ = g.sampleRate();
    if (!started_ || ended_) return false;
    const double first = static_cast<double>(g.frame());
    const double startAt = std::ceil(startFrame_);
    const double stopAt = std::ceil(stopFrame_);
    if (stopAt <= first) {
      finish(g);
      return false;
    }
    begin = static_cast<int>(std::clamp(startAt - first, 0.0, static_cast<double>(kQuantum)));
    end = static_cast<int>(std::clamp(stopAt - first, 0.0, static_cast<double>(kQuantum)));
    return begin < end;
  }
  void finish(Graph& g) {
    if (ended_) return;
    ended_ = true;
    if (g.listener()) g.listener()->ended(id);
  }
  bool reachedStop(Graph& g) const {
    return std::ceil(stopFrame_) <= static_cast<double>(g.frame()) + kQuantum;
  }

  bool started_ = false;
  bool ended_ = false;
  double rate_ = 48000;
  double startFrame_ = 0;
  double stopFrame_ = std::numeric_limits<double>::infinity();
};

class BufferSource final : public Scheduled {
 public:
  BufferSource(Graph& g, const std::unordered_map<std::string, double>& o) : Scheduled(g, 1) {
    // Both are k-rate on an AudioBufferSourceNode.
    addParam("playbackRate", option(o, "playbackRate", 1), -kBig, kBig, false);
    addParam("detune", option(o, "detune", 0), -kBig, kBig, false);
    loop_ = option(o, "loop", 0) != 0;
    loopStart_ = option(o, "loopStart", 0);
    loopEnd_ = option(o, "loopEnd", 0);
  }

  void setPcm(const std::string&, std::shared_ptr<const Pcm> pcm) override { pcm_ = std::move(pcm); }
  void setNumber(const std::string& name, double v) override {
    if (name == "loop") loop_ = v != 0;
    else if (name == "loopStart") loopStart_ = v;
    else if (name == "loopEnd") loopEnd_ = v;
  }
  void start(double when, double offset, double duration) override {
    Scheduled::start(when, 0, 0);
    offset_ = std::max(0.0, offset);
    duration_ = duration;
  }
  int outputChannels(int) const override {
    return pcm_ ? std::clamp(static_cast<int>(pcm_->channels.size()), 1, kMaxChannels) : 1;
  }

  void process(Graph& g) override {
    Bus& out = outputs[0];
    silence(out);
    int begin = 0, end = 0;
    if (!window(g, begin, end)) return;
    if (!pcm_ || pcm_->frames == 0) {
      // A source with no buffer plays silence until it is stopped.
      if (reachedStop(g)) finish(g);
      return;
    }
    const Pcm& pcm = *pcm_;
    const double length = static_cast<double>(pcm.frames);
    if (!playing_) {
      playing_ = true;
      pos_ = std::min(offset_ * pcm.sampleRate, length);
      remaining_ = std::isfinite(duration_) ? std::max(0.0, duration_) * pcm.sampleRate : -1;
    }
    const float* rate = param("playbackRate")->compute(g);
    const float* detune = param("detune")->compute(g);
    const double step = rate[0] * std::pow(2.0, detune[0] / 1200.0) * pcm.sampleRate / g.sampleRate();

    // The spec's actual loop: [loopStart, loopEnd) when that is a real range
    // inside the buffer, else the whole buffer.
    double ls = 0, le = length;
    if (loopStart_ >= 0 && loopEnd_ > 0 && loopStart_ < loopEnd_) {
      ls = std::min(loopStart_ * pcm.sampleRate, length);
      le = std::min(loopEnd_ * pcm.sampleRate, length);
      if (le <= ls) {
        ls = 0;
        le = length;
      }
    }
    const int channels = out.channels;
    out.silent = false;
    for (int i = begin; i < end; ++i) {
      if (remaining_ == 0) {
        finish(g);
        break;
      }
      if (loop_ && le > ls) {
        while (pos_ >= le) pos_ -= (le - ls);
        while (pos_ < ls && step < 0) pos_ += (le - ls);
      } else if (pos_ >= length || pos_ < 0) {
        finish(g);
        break;
      }
      const auto a = static_cast<std::size_t>(pos_);
      std::size_t b = a + 1;
      if (b >= pcm.frames || (loop_ && static_cast<double>(b) >= le)) b = loop_ ? static_cast<std::size_t>(ls) : a;
      const float t = static_cast<float>(pos_ - static_cast<double>(a));
      for (int c = 0; c < channels; ++c) {
        const float* src = pcm.channels[static_cast<std::size_t>(c)]->samples.data();
        out.channel(c)[i] = src[a] + (src[b] - src[a]) * t;
      }
      pos_ += step;
      if (remaining_ > 0) remaining_ = std::max(0.0, remaining_ - std::fabs(step));
    }
    if (!ended_ && reachedStop(g)) finish(g);
  }

 private:
  std::shared_ptr<const Pcm> pcm_;
  bool loop_ = false;
  double loopStart_ = 0, loopEnd_ = 0;
  double offset_ = 0, duration_ = std::numeric_limits<double>::infinity();
  bool playing_ = false;
  double pos_ = 0;
  double remaining_ = -1;  // buffer frames left of `duration`; -1 is unbounded
};

class ConstantSource final : public Scheduled {
 public:
  ConstantSource(Graph& g, const std::unordered_map<std::string, double>& o) : Scheduled(g, 1) {
    addParam("offset", option(o, "offset", 1), -kBig, kBig, true);
  }
  int outputChannels(int) const override { return 1; }
  void process(Graph& g) override {
    Bus& out = outputs[0];
    silence(out);
    int begin = 0, end = 0;
    if (!window(g, begin, end)) return;
    const float* v = param("offset")->compute(g);
    for (int i = begin; i < end; ++i) out.channel(0)[i] = v[i];
    out.silent = false;
    if (reachedStop(g)) finish(g);
  }
};

// ---- the oscillator's band-limited wavetables ----------------------------------------

constexpr int kTableSize = 4096;
constexpr int kTables = 12;  // harmonic limits 1, 2, 4, ... 2048

struct WaveTables {
  std::vector<std::vector<float>> tables;  // tables[k] holds harmonics 1..2^k
};

std::shared_ptr<const WaveTables> buildTables(const std::vector<double>& real, const std::vector<double>& imag,
                                              bool normalize) {
  auto out = std::make_shared<WaveTables>();
  Fft fft(kTableSize);
  std::vector<std::complex<float>> data(kTableSize);
  const std::size_t n = std::max(real.size(), imag.size());
  for (int k = 0; k < kTables; ++k) {
    const std::size_t limit = std::size_t{1} << k;
    std::fill(data.begin(), data.end(), std::complex<float>(0, 0));
    for (std::size_t h = 1; h < n && h <= limit && h < kTableSize / 2; ++h) {
      const double a = h < real.size() ? real[h] : 0;
      const double b = h < imag.size() ? imag[h] : 0;
      // x(t) = sum a cos + b sin: X[h] = (a - ib) N/2, X[N-h] its conjugate.
      const std::complex<float> c(static_cast<float>(a * kTableSize / 2), static_cast<float>(-b * kTableSize / 2));
      data[h] = c;
      data[kTableSize - h] = std::conj(c);
    }
    fft.transform(data.data(), true);
    std::vector<float> table(kTableSize);
    for (int i = 0; i < kTableSize; ++i) table[static_cast<std::size_t>(i)] = data[static_cast<std::size_t>(i)].real();
    out->tables.push_back(std::move(table));
  }
  if (normalize) {
    float peak = 0;
    for (float v : out->tables.back()) peak = std::max(peak, std::fabs(v));
    if (peak > 0) {
      for (auto& table : out->tables) {
        for (float& v : table) v /= peak;
      }
    }
  }
  return out;
}

std::shared_ptr<const WaveTables> builtinTables(const std::string& type) {
  auto make = [](const std::string& kind) {
    std::vector<double> imag(kTableSize / 2, 0.0);
    for (int n = 1; n < kTableSize / 2; ++n) {
      const double nd = n;
      if (kind == "sine") {
        imag[n] = n == 1 ? 1 : 0;
      } else if (kind == "square") {
        imag[n] = 2.0 / (nd * kPi) * (1 - std::pow(-1.0, nd));
      } else if (kind == "sawtooth") {
        imag[n] = std::pow(-1.0, nd + 1) * 2.0 / (nd * kPi);
      } else {  // triangle
        imag[n] = 8.0 * std::sin(nd * kPi / 2) / ((kPi * nd) * (kPi * nd));
      }
    }
    return buildTables({}, imag, kind != "sine");
  };
  static const std::shared_ptr<const WaveTables> sine = make("sine");
  static const std::shared_ptr<const WaveTables> square = make("square");
  static const std::shared_ptr<const WaveTables> saw = make("sawtooth");
  static const std::shared_ptr<const WaveTables> tri = make("triangle");
  if (type == "square") return square;
  if (type == "sawtooth") return saw;
  if (type == "triangle") return tri;
  return sine;
}

class Oscillator final : public Scheduled {
 public:
  Oscillator(Graph& g, const std::unordered_map<std::string, double>& o) : Scheduled(g, 1) {
    const double nyquist = g.sampleRate() / 2;
    addParam("frequency", option(o, "frequency", 440), -nyquist, nyquist, true);
    addParam("detune", option(o, "detune", 0), -153600, 153600, true);
    tables_ = builtinTables("sine");
  }
  int outputChannels(int) const override { return 1; }
  void setString(const std::string& name, const std::string& v) override {
    if (name == "type" && v != "custom") tables_ = builtinTables(v);
  }
  void setDoubles(const std::string& name, std::vector<double> real, std::vector<double> imag) override {
    // "periodicWave" (normalized) or "periodicWaveRaw" (disableNormalization).
    if (name == "periodicWave" || name == "periodicWaveRaw") {
      tables_ = buildTables(real, imag, name == "periodicWave");
    }
  }
  void process(Graph& g) override {
    Bus& out = outputs[0];
    silence(out);
    int begin = 0, end = 0;
    if (!window(g, begin, end)) return;
    const float* freq = param("frequency")->compute(g);
    const float* detune = param("detune")->compute(g);
    const double sr = g.sampleRate();
    // The table for this quantum: the most harmonics that stay below Nyquist.
    const double f0 = std::fabs(freq[begin] * std::pow(2.0, detune[begin] / 1200.0));
    int k = kTables - 1;
    if (f0 > 0) {
      const double harmonics = sr / 2 / f0;
      k = 0;
      while (k + 1 < kTables && static_cast<double>(std::size_t{1} << (k + 1)) <= harmonics) ++k;
    }
    const std::vector<float>& table = tables_->tables[static_cast<std::size_t>(k)];
    float* dst = out.channel(0);
    for (int i = begin; i < end; ++i) {
      const double f = freq[i] * std::pow(2.0, detune[i] / 1200.0);
      const double x = phase_ * kTableSize;
      const auto a = static_cast<int>(x) & (kTableSize - 1);
      const int b = (a + 1) & (kTableSize - 1);
      const float t = static_cast<float>(x - std::floor(x));
      dst[i] = table[static_cast<std::size_t>(a)] + (table[static_cast<std::size_t>(b)] - table[static_cast<std::size_t>(a)]) * t;
      phase_ += f / sr;
      phase_ -= std::floor(phase_);
    }
    out.silent = false;
    if (reachedStop(g)) finish(g);
  }

 private:
  std::shared_ptr<const WaveTables> tables_;
  double phase_ = 0;
};

// ---- processing nodes -------------------------------------------------------------------

class Gain final : public Node {
 public:
  Gain(Graph& g, const std::unordered_map<std::string, double>& o) : Node(g, 1, 1) {
    addParam("gain", option(o, "gain", 1), -kBig, kBig, true);
  }
  void process(Graph& g) override {
    const Bus& in = inputBuses[0];
    Bus& out = outputs[0];
    const float* gain = param("gain")->compute(g);
    out.silent = in.silent;
    for (int c = 0; c < out.channels; ++c) {
      const float* s = in.channel(c);
      float* d = out.channel(c);
      for (int i = 0; i < kQuantum; ++i) d[i] = s[i] * gain[i];
    }
  }
};

/// Equal-power panning of mono or stereo, shared by StereoPanner and Panner.
void equalPower(const Bus& in, Bus& out, const float* pan, bool perSample) {
  out.channels = 2;
  out.silent = in.silent;
  float* l = out.channel(0);
  float* r = out.channel(1);
  const float* il = in.channel(0);
  const float* ir = in.channels > 1 ? in.channel(1) : il;
  for (int i = 0; i < kQuantum; ++i) {
    const double p = std::clamp(static_cast<double>(perSample ? pan[i] : pan[0]), -1.0, 1.0);
    if (in.channels == 1) {
      const double x = (p + 1) / 2;
      l[i] = static_cast<float>(il[i] * std::cos(x * kPi / 2));
      r[i] = static_cast<float>(il[i] * std::sin(x * kPi / 2));
    } else {
      const double x = p <= 0 ? p + 1 : p;
      const double gl = std::cos(x * kPi / 2), gr = std::sin(x * kPi / 2);
      if (p <= 0) {
        l[i] = static_cast<float>(il[i] + ir[i] * gl);
        r[i] = static_cast<float>(ir[i] * gr);
      } else {
        l[i] = static_cast<float>(il[i] * gl);
        r[i] = static_cast<float>(ir[i] + il[i] * gr);
      }
    }
  }
}

class StereoPanner final : public Node {
 public:
  StereoPanner(Graph& g, const std::unordered_map<std::string, double>& o) : Node(g, 1, 1) {
    channelCount = 2;
    countMode = CountMode::ClampedMax;
    addParam("pan", option(o, "pan", 0), -1, 1, true);
  }
  int outputChannels(int) const override { return 2; }
  void process(Graph& g) override { equalPower(inputBuses[0], outputs[0], param("pan")->compute(g), true); }
};

class Biquad final : public Node {
 public:
  Biquad(Graph& g, const std::unordered_map<std::string, double>& o) : Node(g, 1, 1) {
    const double nyquist = g.sampleRate() / 2;
    addParam("frequency", option(o, "frequency", 350), 0, nyquist, true);
    addParam("detune", option(o, "detune", 0), -153600, 153600, true);
    addParam("Q", option(o, "Q", 1), -kBig, kBig, true);
    addParam("gain", option(o, "gain", 0), -kBig, 1541, true);
  }
  void setString(const std::string& name, const std::string& v) override {
    if (name == "type") type_ = v;
  }
  void process(Graph& g) override {
    const Bus& in = inputBuses[0];
    Bus& out = outputs[0];
    const float* f = param("frequency")->compute(g);
    const float* d = param("detune")->compute(g);
    const float* q = param("Q")->compute(g);
    const float* gain = param("gain")->compute(g);
    const bool constant = f[0] == f[kQuantum - 1] && d[0] == d[kQuantum - 1] && q[0] == q[kQuantum - 1] &&
                          gain[0] == gain[kQuantum - 1];
    if (static_cast<int>(state_.size()) < out.channels) state_.resize(static_cast<std::size_t>(out.channels));
    Coefficients k = coefficients(type_, f[0], d[0], q[0], gain[0], g.sampleRate());
    out.silent = false;
    for (int i = 0; i < kQuantum; ++i) {
      if (!constant && i > 0) k = coefficients(type_, f[i], d[i], q[i], gain[i], g.sampleRate());
      for (int c = 0; c < out.channels; ++c) {
        History& h = state_[static_cast<std::size_t>(c)];
        const double x = in.channel(c)[i];
        const double y = k.b0 * x + k.b1 * h.x1 + k.b2 * h.x2 - k.a1 * h.y1 - k.a2 * h.y2;
        h.x2 = h.x1;
        h.x1 = x;
        h.y2 = h.y1;
        h.y1 = std::fabs(y) < 1e-30 ? 0 : y;  // no denormals
        out.channel(c)[i] = static_cast<float>(y);
      }
    }
  }

  struct Coefficients {
    double b0 = 1, b1 = 0, b2 = 0, a1 = 0, a2 = 0;
  };
  // The spec's formulas (Audio EQ Cookbook), normalized by a0.
  static Coefficients coefficients(const std::string& type, double freq, double detune, double Q, double G,
                                   double sr) {
    const double nyquist = sr / 2;
    const double f0 = std::clamp(freq * std::pow(2.0, detune / 1200.0), 0.0, nyquist);
    const double w0 = 2 * kPi * f0 / sr;
    const double A = std::pow(10.0, G / 40);
    const double cw = std::cos(w0), sw = std::sin(w0);
    double b0 = 1, b1 = 0, b2 = 0, a0 = 1, a1 = 0, a2 = 0;
    if (type == "lowpass" || type == "highpass") {
      const double alpha = sw / (2 * std::pow(10.0, Q / 20));
      if (type == "lowpass") {
        b0 = (1 - cw) / 2; b1 = 1 - cw; b2 = (1 - cw) / 2;
      } else {
        b0 = (1 + cw) / 2; b1 = -(1 + cw); b2 = (1 + cw) / 2;
      }
      a0 = 1 + alpha; a1 = -2 * cw; a2 = 1 - alpha;
    } else if (type == "bandpass" || type == "notch" || type == "allpass" || type == "peaking") {
      const double alpha = sw / (2 * (Q == 0 ? 1e-4 : Q));
      if (type == "bandpass") {
        b0 = alpha; b1 = 0; b2 = -alpha; a0 = 1 + alpha; a1 = -2 * cw; a2 = 1 - alpha;
      } else if (type == "notch") {
        b0 = 1; b1 = -2 * cw; b2 = 1; a0 = 1 + alpha; a1 = -2 * cw; a2 = 1 - alpha;
      } else if (type == "allpass") {
        b0 = 1 - alpha; b1 = -2 * cw; b2 = 1 + alpha; a0 = 1 + alpha; a1 = -2 * cw; a2 = 1 - alpha;
      } else {
        b0 = 1 + alpha * A; b1 = -2 * cw; b2 = 1 - alpha * A;
        a0 = 1 + alpha / A; a1 = -2 * cw; a2 = 1 - alpha / A;
      }
    } else if (type == "lowshelf" || type == "highshelf") {
      const double alpha = sw / 2 * std::sqrt(2.0);
      const double s = 2 * std::sqrt(A) * alpha;
      if (type == "lowshelf") {
        b0 = A * ((A + 1) - (A - 1) * cw + s);
        b1 = 2 * A * ((A - 1) - (A + 1) * cw);
        b2 = A * ((A + 1) - (A - 1) * cw - s);
        a0 = (A + 1) + (A - 1) * cw + s;
        a1 = -2 * ((A - 1) + (A + 1) * cw);
        a2 = (A + 1) + (A - 1) * cw - s;
      } else {
        b0 = A * ((A + 1) + (A - 1) * cw + s);
        b1 = -2 * A * ((A - 1) + (A + 1) * cw);
        b2 = A * ((A + 1) + (A - 1) * cw - s);
        a0 = (A + 1) - (A - 1) * cw + s;
        a1 = 2 * ((A - 1) - (A + 1) * cw);
        a2 = (A + 1) - (A - 1) * cw - s;
      }
    }
    Coefficients k;
    k.b0 = b0 / a0; k.b1 = b1 / a0; k.b2 = b2 / a0; k.a1 = a1 / a0; k.a2 = a2 / a0;
    return k;
  }

 private:
  struct History {
    double x1 = 0, x2 = 0, y1 = 0, y2 = 0;
  };
  std::string type_ = "lowpass";
  std::vector<History> state_;
};

class Iir final : public Node {
 public:
  Iir(Graph& g, const std::unordered_map<std::string, double>&) : Node(g, 1, 1) {}
  void setDoubles(const std::string&, std::vector<double> feedforward, std::vector<double> feedback) override {
    const double a0 = feedback.empty() || feedback[0] == 0 ? 1 : feedback[0];
    b_.clear();
    a_.clear();
    for (double v : feedforward) b_.push_back(v / a0);
    for (double v : feedback) a_.push_back(v / a0);
    order_ = std::max(b_.size(), a_.size());
    x_.assign(static_cast<std::size_t>(kMaxChannels) * order_, 0.0);
    y_.assign(static_cast<std::size_t>(kMaxChannels) * order_, 0.0);
  }
  void process(Graph&) override {
    const Bus& in = inputBuses[0];
    Bus& out = outputs[0];
    out.silent = false;
    if (order_ == 0) {
      silence(out);
      return;
    }
    for (int c = 0; c < out.channels; ++c) {
      double* xs = x_.data() + static_cast<std::size_t>(c) * order_;
      double* ys = y_.data() + static_cast<std::size_t>(c) * order_;
      for (int i = 0; i < kQuantum; ++i) {
        // Shift the histories; [0] is the newest.
        for (std::size_t k = order_ - 1; k > 0; --k) {
          xs[k] = xs[k - 1];
          ys[k] = ys[k - 1];
        }
        xs[0] = in.channel(c)[i];
        double y = 0;
        for (std::size_t k = 0; k < b_.size(); ++k) y += b_[k] * xs[k];
        for (std::size_t k = 1; k < a_.size(); ++k) y -= a_[k] * ys[k];
        ys[0] = std::fabs(y) < 1e-30 ? 0 : y;
        // ys[0] is y[n]; ys[k] is y[n-k] after the next shift.
        out.channel(c)[i] = static_cast<float>(y);
      }
    }
  }

 private:
  std::vector<double> b_, a_;
  std::size_t order_ = 0;
  std::vector<double> x_, y_;
};

class Delay final : public Node {
 public:
  Delay(Graph& g, const std::unordered_map<std::string, double>& o) : Node(g, 1, 1) {
    const double max = std::clamp(option(o, "maxDelayTime", 1), 1.0 / g.sampleRate(), 180.0);
    addParam("delayTime", option(o, "delayTime", 0), 0, max, true);
    length_ = static_cast<std::size_t>(std::ceil(max * g.sampleRate())) + 2 * kQuantum + 2;
    ring_.assign(static_cast<std::size_t>(2) * length_, 0.0f);
    ringChannels_ = 2;
  }
  bool isDelay() const override { return true; }
  int outputChannels(int) const override { return std::max(ringChannels_, inputBuses[0].channels); }

  void process(Graph& g) override {
    const float* delay = param("delayTime")->compute(g);
    const bool fromHistory = rendering;          // re-entered through a cycle
    const bool afterCycle = rendered == g.quantum();  // output already produced
    if (afterCycle) {
      write();
      return;
    }
    Bus& out = outputs[0];
    if (fromHistory) {
      out.channels = ringChannels_;
      read(g, delay, kQuantum);  // in a cycle the delay is at least one quantum
      return;
    }
    write();
    read(g, delay, 0);
    written_ = true;
  }

 private:
  void write() {
    const Bus& in = inputBuses[0];
    if (in.channels > ringChannels_) {
      ring_.resize(static_cast<std::size_t>(in.channels) * length_, 0.0f);
      ringChannels_ = in.channels;
    }
    for (int c = 0; c < ringChannels_; ++c) {
      float* r = ring_.data() + static_cast<std::size_t>(c) * length_;
      for (int i = 0; i < kQuantum; ++i) {
        r[(write_ + static_cast<std::size_t>(i)) % length_] = (c < in.channels && !in.silent) ? in.channel(c)[i] : 0.0f;
      }
    }
    base_ = write_;
    write_ = (write_ + kQuantum) % length_;
  }
  void read(Graph& g, const float* delay, int minimum) {
    Bus& out = outputs[0];
    out.channels = std::min(ringChannels_, kMaxChannels);
    out.silent = false;
    // `base_` is where this quantum's input went (or would go).
    const std::size_t base = minimum > 0 ? write_ : base_;
    for (int i = 0; i < kQuantum; ++i) {
      double frames = std::max(static_cast<double>(minimum), delay[i] * g.sampleRate());
      // delayTime is a float32: 0.01 s at 48 kHz is 479.99999 frames, which
      // would smear an impulse a sample early. Within 1e-3 of a whole frame,
      // it is that frame.
      if (std::fabs(frames - std::round(frames)) < 1e-3) frames = std::round(frames);
      double pos = static_cast<double>(base) + i - frames;
      while (pos < 0) pos += static_cast<double>(length_);
      const auto a = static_cast<std::size_t>(pos) % length_;
      const std::size_t b = (a + 1) % length_;
      const float t = static_cast<float>(pos - std::floor(pos));
      for (int c = 0; c < out.channels; ++c) {
        const float* r = ring_.data() + static_cast<std::size_t>(c) * length_;
        out.channel(c)[i] = r[a] + (r[b] - r[a]) * t;
      }
    }
  }

  std::size_t length_ = 0;
  std::vector<float> ring_;
  int ringChannels_ = 1;
  std::size_t write_ = 0;
  std::size_t base_ = 0;
  bool written_ = false;
};

class Compressor final : public Node {
 public:
  Compressor(Graph& g, const std::unordered_map<std::string, double>& o) : Node(g, 1, 1) {
    channelCount = 2;
    countMode = CountMode::ClampedMax;
    addParam("threshold", option(o, "threshold", -24), -100, 0, false);
    addParam("knee", option(o, "knee", 30), 0, 40, false);
    addParam("ratio", option(o, "ratio", 12), 1, 20, false);
    addParam("attack", option(o, "attack", 0.003), 0, 1, false);
    addParam("release", option(o, "release", 0.25), 0, 1, false);
    readout = std::make_shared<Readout>();
  }
  void process(Graph& g) override {
    const Bus& in = inputBuses[0];
    Bus& out = outputs[0];
    const double T = param("threshold")->compute(g)[0];
    const double K = param("knee")->compute(g)[0];
    const double R = param("ratio")->compute(g)[0];
    const double attack = param("attack")->compute(g)[0];
    const double release = param("release")->compute(g)[0];
    const double sr = g.sampleRate();
    const auto curve = [&](double x) {  // dB in -> dB out, with a soft knee
      if (2 * (x - T) < -K) return x;
      if (2 * std::fabs(x - T) <= K && K > 0) return x + (1 / R - 1) * (x - T + K / 2) * (x - T + K / 2) / (2 * K);
      return T + (x - T) / R;
    };
    // The spec's makeup gain: (1 / full-range gain) ^ 0.6.
    const double makeup = std::pow(1 / std::pow(10.0, (curve(0) - 0) / 20), 0.6);
    const double att = attack > 0 ? std::exp(-1 / (attack * sr)) : 0;
    const double rel = release > 0 ? std::exp(-1 / (release * sr)) : 0;
    out.silent = in.silent;
    for (int i = 0; i < kQuantum; ++i) {
      double peak = 0;
      for (int c = 0; c < in.channels; ++c) peak = std::max(peak, static_cast<double>(std::fabs(in.channel(c)[i])));
      const double x = peak > 1e-6 ? 20 * std::log10(peak) : -120;
      const double target = curve(x) - x;  // <= 0
      const double k = target < env_ ? att : rel;
      env_ = target + (env_ - target) * k;
      const double gain = std::pow(10.0, env_ / 20) * makeup;
      for (int c = 0; c < out.channels; ++c) out.channel(c)[i] = static_cast<float>(in.channel(c)[i] * gain);
    }
    readout->value.store(env_);
  }

 private:
  double env_ = 0;  // dB of gain reduction, <= 0
};

class WaveShaper final : public Node {
 public:
  WaveShaper(Graph& g, const std::unordered_map<std::string, double>&) : Node(g, 1, 1) {}
  void setFloats(const std::string&, std::vector<float> curve) override { curve_ = std::move(curve); }
  void setString(const std::string& name, const std::string& v) override {
    if (name == "oversample") factor_ = v == "4x" ? 4 : v == "2x" ? 2 : 1;
  }
  void process(Graph&) override {
    const Bus& in = inputBuses[0];
    Bus& out = outputs[0];
    out.silent = in.silent && curve_.empty();
    if (static_cast<int>(last_.size()) < out.channels) last_.resize(static_cast<std::size_t>(out.channels), 0.0f);
    for (int c = 0; c < out.channels; ++c) {
      for (int i = 0; i < kQuantum; ++i) {
        const float x = in.channel(c)[i];
        if (factor_ == 1) {
          out.channel(c)[i] = shape(x);
        } else {
          // Upsample linearly from the previous sample, shape, average back.
          float sum = 0;
          const float prev = last_[static_cast<std::size_t>(c)];
          for (int k = 1; k <= factor_; ++k) sum += shape(prev + (x - prev) * static_cast<float>(k) / factor_);
          out.channel(c)[i] = sum / static_cast<float>(factor_);
        }
        last_[static_cast<std::size_t>(c)] = x;
      }
    }
  }

 private:
  float shape(float x) const {
    if (curve_.empty()) return x;
    const auto n = curve_.size();
    const double v = (static_cast<double>(n) - 1) / 2 * (static_cast<double>(x) + 1);
    if (v <= 0) return curve_.front();
    if (v >= static_cast<double>(n - 1)) return curve_.back();
    const auto k = static_cast<std::size_t>(v);
    const float t = static_cast<float>(v - static_cast<double>(k));
    return curve_[k] + (curve_[k + 1] - curve_[k]) * t;
  }
  std::vector<float> curve_;
  int factor_ = 1;
  std::vector<float> last_;
};

}  // namespace

// ---- the convolver ----------------------------------------------------------------------

/// The impulse response cut into quantum-sized partitions, each transformed.
struct ConvolverKernel {
  int channels = 0;
  std::size_t partitions = 0;
  // spectra[channel][partition]: 2*kQuantum complex bins.
  std::vector<std::vector<std::vector<std::complex<float>>>> spectra;
};

std::shared_ptr<const ConvolverKernel> makeConvolverKernel(const Pcm& pcm, bool normalize, double) {
  const double sampleRate = pcm.sampleRate;
  auto k = std::make_shared<ConvolverKernel>();
  const int channels = static_cast<int>(pcm.channels.size());
  if (channels == 0 || pcm.frames == 0) return k;
  k->channels = channels;
  // The spec's normalization: equal power, calibrated for 44.1 kHz.
  double scale = 1;
  if (normalize) {
    double power = 0;
    for (const auto& ch : pcm.channels) {
      for (float v : ch->samples) power += static_cast<double>(v) * v;
    }
    power = std::sqrt(power / (static_cast<double>(channels) * static_cast<double>(pcm.frames)));
    if (!std::isfinite(power) || power < 0.000125) power = 0.000125;
    scale = 0.00125 / power;
    // Calibrated at 44.1 kHz: the spec scales by GainCalibrationSampleRate / rate.
    if (sampleRate > 0) scale *= 44100.0 / sampleRate;
    if (channels == 4) scale *= 0.5;
  }
  Fft fft(2 * kQuantum);
  k->partitions = (pcm.frames + kQuantum - 1) / kQuantum;
  k->spectra.resize(static_cast<std::size_t>(channels));
  for (int c = 0; c < channels; ++c) {
    const float* ir = pcm.channels[static_cast<std::size_t>(c)]->samples.data();
    for (std::size_t p = 0; p < k->partitions; ++p) {
      std::vector<std::complex<float>> bins(2 * kQuantum);
      for (int i = 0; i < kQuantum; ++i) {
        const std::size_t at = p * kQuantum + static_cast<std::size_t>(i);
        if (at < pcm.frames) bins[static_cast<std::size_t>(i)] = static_cast<float>(ir[at] * scale);
      }
      fft.transform(bins.data(), false);
      k->spectra[static_cast<std::size_t>(c)].push_back(std::move(bins));
    }
  }
  return k;
}

namespace {

class Convolver final : public Node {
 public:
  Convolver(Graph& g, const std::unordered_map<std::string, double>&) : Node(g, 1, 1), fft_(2 * kQuantum) {
    channelCount = 2;
    countMode = CountMode::ClampedMax;
  }
  void setKernel(std::shared_ptr<const ConvolverKernel> kernel) override {
    kernel_ = std::move(kernel);
    history_.clear();
    prev_.assign(2, std::vector<float>(kQuantum, 0.0f));
    cursor_ = 0;
  }
  int outputChannels(int) const override {
    if (!kernel_ || kernel_->channels == 0) return inputBuses[0].channels;
    return (kernel_->channels == 1 && inputBuses[0].channels == 1) ? 1 : 2;
  }
  void process(Graph&) override {
    Bus& out = outputs[0];
    silence(out);
    if (!kernel_ || kernel_->partitions == 0) return;
    const Bus& in = inputBuses[0];
    const int inputs = std::min(in.channels, 2);
    const std::size_t P = kernel_->partitions;
    if (history_.empty()) {
      history_.assign(2, std::vector<std::vector<std::complex<float>>>(P, std::vector<std::complex<float>>(2 * kQuantum)));
    }
    // This quantum's input spectrum per input channel, overlap-save.
    for (int c = 0; c < inputs; ++c) {
      auto& slot = history_[static_cast<std::size_t>(c)][cursor_];
      for (int i = 0; i < kQuantum; ++i) {
        slot[static_cast<std::size_t>(i)] = prev_[static_cast<std::size_t>(c)][static_cast<std::size_t>(i)];
        slot[static_cast<std::size_t>(i + kQuantum)] = in.channel(c)[i];
        prev_[static_cast<std::size_t>(c)][static_cast<std::size_t>(i)] = in.channel(c)[i];
      }
      fft_.transform(slot.data(), false);
    }
    // (input channel, IR channel, output channel) taps, by the spec's matrix.
    struct Tap { int in, ir, out; };
    std::vector<Tap> taps;
    const int irs = kernel_->channels;
    if (irs == 1) {
      for (int c = 0; c < out.channels; ++c) taps.push_back({std::min(c, inputs - 1), 0, c});
    } else if (irs == 2) {
      taps.push_back({0, 0, 0});
      taps.push_back({inputs > 1 ? 1 : 0, 1, 1});
    } else {
      taps.push_back({0, 0, 0});
      taps.push_back({0, 1, 1});
      if (inputs > 1) {
        taps.push_back({1, 2, 0});
        taps.push_back({1, 3, 1});
      } else {
        taps.push_back({0, 2, 0});
        taps.push_back({0, 3, 1});
      }
    }
    std::vector<std::complex<float>> acc(2 * kQuantum);
    out.silent = false;
    for (int o = 0; o < out.channels; ++o) {
      std::fill(acc.begin(), acc.end(), std::complex<float>(0, 0));
      for (const Tap& tap : taps) {
        if (tap.out != o || tap.ir >= irs) continue;
        for (std::size_t p = 0; p < P; ++p) {
          const auto& x = history_[static_cast<std::size_t>(tap.in)][(cursor_ + P - p) % P];
          const auto& h = kernel_->spectra[static_cast<std::size_t>(tap.ir)][p];
          for (int b = 0; b < 2 * kQuantum; ++b) acc[static_cast<std::size_t>(b)] += x[static_cast<std::size_t>(b)] * h[static_cast<std::size_t>(b)];
        }
      }
      fft_.transform(acc.data(), true);
      for (int i = 0; i < kQuantum; ++i) out.channel(o)[i] = acc[static_cast<std::size_t>(i + kQuantum)].real();
    }
    cursor_ = (cursor_ + 1) % P;
  }

 private:
  Fft fft_;
  std::shared_ptr<const ConvolverKernel> kernel_;
  std::vector<std::vector<std::vector<std::complex<float>>>> history_;
  std::vector<std::vector<float>> prev_;
  std::size_t cursor_ = 0;
};

class Analyser final : public Node {
 public:
  static constexpr std::size_t kRing = 32768;
  Analyser(Graph& g, const std::unordered_map<std::string, double>&) : Node(g, 1, 1) {
    readout = std::make_shared<Readout>();
    readout->ring.assign(kRing, 0.0f);
  }
  void process(Graph& g) override {
    const Bus& in = inputBuses[0];
    Bus& out = outputs[0];
    out.silent = in.silent;
    std::memcpy(out.samples.data(), in.samples.data(), sizeof(float) * kQuantum * in.channels);
    static thread_local Bus mono;
    mono.channels = 1;
    mono.zero(1);
    if (!in.silent) mixInto(mono, in, Interpretation::Speakers);
    std::lock_guard<std::mutex> lock(g.readLock());
    for (int i = 0; i < kQuantum; ++i) {
      readout->ring[readout->write] = mono.channel(0)[i];
      readout->write = (readout->write + 1) % kRing;
    }
  }
};

class Splitter final : public Node {
 public:
  Splitter(Graph& g, int outputs) : Node(g, 1, outputs) {
    channelCount = outputs;
    countMode = CountMode::Explicit;
    interpretation = Interpretation::Discrete;
  }
  int outputChannels(int) const override { return 1; }
  void process(Graph&) override {
    const Bus& in = inputBuses[0];
    for (std::size_t o = 0; o < outputs.size(); ++o) {
      Bus& out = outputs[o];
      out.silent = in.silent || static_cast<int>(o) >= in.channels;
      if (out.silent) {
        out.zero(1);
      } else {
        std::memcpy(out.channel(0), in.channel(static_cast<int>(o)), sizeof(float) * kQuantum);
      }
    }
  }
};

class Merger final : public Node {
 public:
  Merger(Graph& g, int inputs) : Node(g, inputs, 1) {
    channelCount = 1;
    countMode = CountMode::Explicit;
  }
  int outputChannels(int) const override { return static_cast<int>(inputs.size()); }
  void process(Graph&) override {
    Bus& out = outputs[0];
    out.silent = true;
    for (std::size_t c = 0; c < inputBuses.size(); ++c) {
      const Bus& in = inputBuses[c];
      std::memcpy(out.channel(static_cast<int>(c)), in.channel(0), sizeof(float) * kQuantum);
      out.silent = out.silent && in.silent;
    }
  }
};

struct Vec {
  double x = 0, y = 0, z = 0;
};
Vec sub(Vec a, Vec b) { return {a.x - b.x, a.y - b.y, a.z - b.z}; }
double dot(Vec a, Vec b) { return a.x * b.x + a.y * b.y + a.z * b.z; }
Vec cross(Vec a, Vec b) { return {a.y * b.z - a.z * b.y, a.z * b.x - a.x * b.z, a.x * b.y - a.y * b.x}; }
double length(Vec a) { return std::sqrt(dot(a, a)); }
Vec normal(Vec a) {
  const double l = length(a);
  return l > 0 ? Vec{a.x / l, a.y / l, a.z / l} : a;
}

class Panner final : public Node {
 public:
  Panner(Graph& g, const std::unordered_map<std::string, double>& o) : Node(g, 1, 1) {
    channelCount = 2;
    countMode = CountMode::ClampedMax;
    addParam("positionX", option(o, "positionX", 0), -kBig, kBig, true);
    addParam("positionY", option(o, "positionY", 0), -kBig, kBig, true);
    addParam("positionZ", option(o, "positionZ", 0), -kBig, kBig, true);
    addParam("orientationX", option(o, "orientationX", 1), -kBig, kBig, true);
    addParam("orientationY", option(o, "orientationY", 0), -kBig, kBig, true);
    addParam("orientationZ", option(o, "orientationZ", 0), -kBig, kBig, true);
    refDistance_ = option(o, "refDistance", 1);
    maxDistance_ = option(o, "maxDistance", 10000);
    rolloff_ = option(o, "rolloffFactor", 1);
    coneInner_ = option(o, "coneInnerAngle", 360);
    coneOuter_ = option(o, "coneOuterAngle", 360);
    coneOuterGain_ = option(o, "coneOuterGain", 0);
  }
  int outputChannels(int) const override { return 2; }
  void setNumber(const std::string& name, double v) override {
    if (name == "refDistance") refDistance_ = v;
    else if (name == "maxDistance") maxDistance_ = v;
    else if (name == "rolloffFactor") rolloff_ = v;
    else if (name == "coneInnerAngle") coneInner_ = v;
    else if (name == "coneOuterAngle") coneOuter_ = v;
    else if (name == "coneOuterGain") coneOuterGain_ = v;
  }
  void setString(const std::string& name, const std::string& v) override {
    if (name == "distanceModel") distanceModel_ = v;
    // panningModel: HRTF renders as equal-power (runtime/js/README.md, "Audio").
  }
  void process(Graph& g) override {
    Node* l = g.listenerNode();
    const auto first = [&](Node* n, const char* name) { return static_cast<double>(n->param(name)->compute(g)[0]); };
    const Vec source{first(this, "positionX"), first(this, "positionY"), first(this, "positionZ")};
    const Vec orientation{first(this, "orientationX"), first(this, "orientationY"), first(this, "orientationZ")};
    const Vec listener{first(l, "positionX"), first(l, "positionY"), first(l, "positionZ")};
    const Vec forward{first(l, "forwardX"), first(l, "forwardY"), first(l, "forwardZ")};
    const Vec up{first(l, "upX"), first(l, "upY"), first(l, "upZ")};

    // Azimuth, by the spec's algorithm.
    double azimuth = 0;
    const Vec toSource = sub(source, listener);
    if (length(toSource) > 0) {
      const Vec s = normal(toSource);
      const Vec right = normal(cross(forward, up));
      const Vec front = normal(forward);
      const Vec realUp = cross(right, front);
      const double upProjection = dot(s, realUp);
      const Vec projected = normal(sub(s, Vec{realUp.x * upProjection, realUp.y * upProjection, realUp.z * upProjection}));
      azimuth = 180 / kPi * std::acos(std::clamp(dot(projected, right), -1.0, 1.0));
      if (dot(projected, front) < 0) azimuth = 360 - azimuth;
      azimuth = (azimuth >= 0 && azimuth <= 270) ? 90 - azimuth : 450 - azimuth;
    }
    if (azimuth > 90) azimuth = 180 - azimuth;
    else if (azimuth < -90) azimuth = -180 - azimuth;

    // Distance.
    const double d = length(toSource);
    double distanceGain = 1;
    if (distanceModel_ == "linear") {
      const double clamped = std::clamp(d, refDistance_, maxDistance_);
      distanceGain = maxDistance_ > refDistance_
                         ? 1 - std::min(rolloff_, 1.0) * (clamped - refDistance_) / (maxDistance_ - refDistance_)
                         : 1;
    } else if (distanceModel_ == "exponential") {
      distanceGain = refDistance_ > 0 ? std::pow(std::max(d, refDistance_) / refDistance_, -rolloff_) : 1;
    } else {
      distanceGain = refDistance_ / (refDistance_ + rolloff_ * (std::max(d, refDistance_) - refDistance_));
    }

    // Cone.
    double coneGain = 1;
    if (!(coneInner_ >= 360 && coneOuter_ >= 360) && length(orientation) > 0) {
      const Vec toListener = normal(sub(listener, source));
      const double angle = std::fabs(180 / kPi * std::acos(std::clamp(dot(toListener, normal(orientation)), -1.0, 1.0)));
      const double inner = coneInner_ / 2, outer = coneOuter_ / 2;
      if (angle <= inner) coneGain = 1;
      else if (angle >= outer) coneGain = coneOuterGain_;
      else coneGain = (1 - (angle - inner) / (outer - inner)) + coneOuterGain_ * (angle - inner) / (outer - inner);
    }

    // Equal-power panning from the azimuth, then the gains.
    const Bus& in = inputBuses[0];
    float pan[1];
    pan[0] = static_cast<float>(azimuth / 90);  // -1..1
    // equalPower's mono and stereo laws are the spec's, with pan = azimuth/90.
    equalPower(in, outputs[0], pan, false);
    const float gain = static_cast<float>(distanceGain * coneGain);
    Bus& out = outputs[0];
    for (int c = 0; c < 2; ++c) {
      for (int i = 0; i < kQuantum; ++i) out.channel(c)[i] *= gain;
    }
  }

 private:
  std::string distanceModel_ = "inverse";
  double refDistance_, maxDistance_, rolloff_, coneInner_, coneOuter_, coneOuterGain_;
};

/// An <audio> element captured by createMediaElementSource: its decoded file,
/// played and positioned by the element's own state (play, pause, seek, rate,
/// loop, volume), which JS sends as numbers.
class MediaElementSource final : public Node {
 public:
  MediaElementSource(Graph& g, const std::unordered_map<std::string, double>&) : Node(g, 0, 1) {
    readout = std::make_shared<Readout>();
  }
  void setPcm(const std::string&, std::shared_ptr<const Pcm> pcm) override {
    pcm_ = std::move(pcm);
    pos_ = 0;
  }
  void setNumber(const std::string& name, double v) override {
    if (name == "playing") playing_ = v != 0;
    else if (name == "position") pos_ = pcm_ ? std::max(0.0, v) * pcm_->sampleRate : 0;
    else if (name == "rate") rate_ = v;
    else if (name == "loop") loop_ = v != 0;
    else if (name == "volume") volume_ = static_cast<float>(v);
  }
  int outputChannels(int) const override {
    return pcm_ ? std::clamp(static_cast<int>(pcm_->channels.size()), 1, kMaxChannels) : 1;
  }
  bool finished() const override { return !playing_; }
  void process(Graph& g) override {
    Bus& out = outputs[0];
    silence(out);
    if (!pcm_ || !playing_ || pcm_->frames == 0) return;
    const Pcm& pcm = *pcm_;
    const double length = static_cast<double>(pcm.frames);
    const double step = rate_ * pcm.sampleRate / g.sampleRate();
    out.silent = false;
    for (int i = 0; i < kQuantum; ++i) {
      if (pos_ >= length) {
        if (loop_) {
          pos_ = std::fmod(pos_, length);
        } else {
          playing_ = false;
          pos_ = length;
          if (g.listener()) g.listener()->elementEnded(id);
          break;
        }
      }
      const auto a = static_cast<std::size_t>(pos_);
      const std::size_t b = a + 1 < pcm.frames ? a + 1 : a;
      const float t = static_cast<float>(pos_ - static_cast<double>(a));
      for (int c = 0; c < out.channels; ++c) {
        const float* s = pcm.channels[static_cast<std::size_t>(c)]->samples.data();
        out.channel(c)[i] = (s[a] + (s[b] - s[a]) * t) * volume_;
      }
      pos_ += step;
    }
    readout->value.store(pos_ / pcm.sampleRate);
  }

 private:
  std::shared_ptr<const Pcm> pcm_;
  bool playing_ = false;
  bool loop_ = false;
  double pos_ = 0;
  double rate_ = 1;
  float volume_ = 1;
};

}  // namespace

std::unique_ptr<Node> makeNode(Graph& graph, const std::string& type,
                               const std::unordered_map<std::string, double>& o) {
  std::unique_ptr<Node> node;
  if (type == "gain") node = std::make_unique<Gain>(graph, o);
  else if (type == "stereoPanner") node = std::make_unique<StereoPanner>(graph, o);
  else if (type == "bufferSource") node = std::make_unique<BufferSource>(graph, o);
  else if (type == "constantSource") node = std::make_unique<ConstantSource>(graph, o);
  else if (type == "oscillator") node = std::make_unique<Oscillator>(graph, o);
  else if (type == "biquad") node = std::make_unique<Biquad>(graph, o);
  else if (type == "iir") node = std::make_unique<Iir>(graph, o);
  else if (type == "delay") node = std::make_unique<Delay>(graph, o);
  else if (type == "compressor") node = std::make_unique<Compressor>(graph, o);
  else if (type == "waveShaper") node = std::make_unique<WaveShaper>(graph, o);
  else if (type == "convolver") node = std::make_unique<Convolver>(graph, o);
  else if (type == "analyser") node = std::make_unique<Analyser>(graph, o);
  else if (type == "splitter") node = std::make_unique<Splitter>(graph, static_cast<int>(option(o, "numberOfOutputs", 6)));
  else if (type == "merger") node = std::make_unique<Merger>(graph, static_cast<int>(option(o, "numberOfInputs", 6)));
  else if (type == "panner") node = std::make_unique<Panner>(graph, o);
  else if (type == "mediaElement") node = std::make_unique<MediaElementSource>(graph, o);
  if (!node) return node;
  // The AudioNodeOptions every node takes.
  auto count = o.find("channelCount");
  if (count != o.end()) node->channelCount = std::clamp(static_cast<int>(count->second), 1, kMaxChannels);
  auto mode = o.find("channelCountMode");  // 0 max, 1 clamped-max, 2 explicit
  if (mode != o.end()) node->countMode = static_cast<CountMode>(static_cast<int>(mode->second));
  auto interp = o.find("channelInterpretation");  // 0 speakers, 1 discrete
  if (interp != o.end()) node->interpretation = static_cast<Interpretation>(static_cast<int>(interp->second));
  return node;
}

}  // namespace screenkit::audio
