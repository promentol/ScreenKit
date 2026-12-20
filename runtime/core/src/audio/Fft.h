// Copyright (c) ScreenKit contributors. MIT.
//
// A small in-place radix-2 complex FFT: the oscillator's band-limited
// wavetables, the convolver's partitioned convolution and getFrequencyResponse
// need nothing more. Sizes are powers of two.
#pragma once

#include <complex>
#include <cstddef>
#include <vector>

namespace screenkit::audio {

class Fft {
 public:
  explicit Fft(std::size_t size);
  std::size_t size() const { return size_; }
  /// In place. `inverse` scales by 1/N.
  void transform(std::complex<float>* data, bool inverse) const;

 private:
  std::size_t size_;
  std::vector<std::size_t> reversed_;
  std::vector<std::complex<float>> twiddles_;
};

}  // namespace screenkit::audio
