// Copyright (c) ScreenKit contributors. MIT.
#include "Fft.h"

#include <cmath>
#include <utility>

namespace screenkit::audio {

Fft::Fft(std::size_t size) : size_(size), reversed_(size), twiddles_(size / 2) {
  std::size_t bits = 0;
  while ((std::size_t{1} << bits) < size) ++bits;
  for (std::size_t i = 0; i < size; ++i) {
    std::size_t r = 0;
    for (std::size_t b = 0; b < bits; ++b) {
      if (i & (std::size_t{1} << b)) r |= std::size_t{1} << (bits - 1 - b);
    }
    reversed_[i] = r;
  }
  for (std::size_t i = 0; i < size / 2; ++i) {
    const double angle = -2.0 * M_PI * static_cast<double>(i) / static_cast<double>(size);
    twiddles_[i] = std::complex<float>(static_cast<float>(std::cos(angle)), static_cast<float>(std::sin(angle)));
  }
}

void Fft::transform(std::complex<float>* data, bool inverse) const {
  for (std::size_t i = 0; i < size_; ++i) {
    if (i < reversed_[i]) std::swap(data[i], data[reversed_[i]]);
  }
  for (std::size_t len = 2; len <= size_; len <<= 1) {
    const std::size_t half = len / 2;
    const std::size_t step = size_ / len;
    for (std::size_t start = 0; start < size_; start += len) {
      for (std::size_t k = 0; k < half; ++k) {
        std::complex<float> w = twiddles_[k * step];
        if (inverse) w = std::conj(w);
        const std::complex<float> t = w * data[start + k + half];
        data[start + k + half] = data[start + k] - t;
        data[start + k] += t;
      }
    }
  }
  if (inverse) {
    const float scale = 1.0f / static_cast<float>(size_);
    for (std::size_t i = 0; i < size_; ++i) data[i] *= scale;
  }
}

}  // namespace screenkit::audio
