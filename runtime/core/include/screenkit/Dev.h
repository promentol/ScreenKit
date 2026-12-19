// Copyright (c) ScreenKit contributors. MIT.
//
// The development session: what a host shares with a runtime it runs against a
// dev server (`screenkit-host --window --dev <url>`, which `screenkit dev`
// starts). Architecture.md 6.2-6.4.
//
// A runtime given one gets `__screenkit.dev` (core/src/bindings/Dev.h): evaluate
// source the dev server transformed, ask the host for a restart, and a module
// cache that outlives the runtime. Without one -- every release host, every
// package run -- none of that exists, and nothing reachable from JS can add it.
//
// The session outlives each runtime: a full reload is a fresh runtime in the
// same window, and the cache it keeps is what lets that runtime ask the server
// for changed modules only.
#pragma once

#include <atomic>
#include <mutex>
#include <optional>
#include <string>
#include <unordered_map>

namespace screenkit {

class DevSession {
 public:
  explicit DevSession(std::string serverUrl) : serverUrl_(std::move(serverUrl)) {}

  /// The dev server's origin and base, e.g. "http://localhost:5173/". The
  /// document's location in a dev runtime.
  const std::string& serverUrl() const { return serverUrl_; }

  /// JS asks for a fresh runtime; the host's loop takes the request once.
  void requestRestart() { restart_.store(true, std::memory_order_release); }
  bool takeRestartRequest() { return restart_.exchange(false, std::memory_order_acq_rel); }

  /// What the dev server delivered for a module, kept across restarts. Opaque to
  /// native code: the dev client stores and reads back its own JSON.
  std::optional<std::string> cached(const std::string& key) const {
    std::lock_guard<std::mutex> lock(mutex_);
    auto it = cache_.find(key);
    if (it == cache_.end()) return std::nullopt;
    return it->second;
  }
  void cache(const std::string& key, std::string value) {
    std::lock_guard<std::mutex> lock(mutex_);
    cache_[key] = std::move(value);
  }
  void forget(const std::string& key) {
    std::lock_guard<std::mutex> lock(mutex_);
    cache_.erase(key);
  }

 private:
  const std::string serverUrl_;
  std::atomic<bool> restart_{false};
  mutable std::mutex mutex_;
  std::unordered_map<std::string, std::string> cache_;
};

}  // namespace screenkit
