// Copyright (c) ScreenKit contributors. MIT.
//
// What a host runs next, in the same window: the one primitive the core gives
// for replacing the running app without leaving the process.
//
// A host runs one top-level runtime at a time. Something asks for another --
// the development client (runtime/dev: a reload, another dev server, back to
// ScreenKit Go's launcher), and later an over-the-air update (a verified
// package that has finished downloading) -- and the host's loop takes the
// request between frames, tears the session down and starts the next one.
//
// The core knows nothing about what a target means. A host resolves it: a
// package path through the package gate, or, in a build with runtime/dev, an
// http(s) URL run through the development client. Nothing here evaluates
// source, and nothing here is reachable from JS unless a host installs it.
#pragma once

#include <mutex>
#include <optional>
#include <string>
#include <utility>

namespace screenkit {

struct LaunchRequest {
  enum class Kind {
    Restart,  // the current target again, in a fresh runtime
    Open,     // `target` in place of the current one
    Home,     // the host's own first target: its bundled app, or Go's launcher
  };
  Kind kind = Kind::Restart;
  std::string target;
};

/// Thread-safe: anything may ask, from any thread; the host's loop takes the
/// latest request once, between frames. A later request replaces an earlier
/// one not yet taken.
class LaunchController {
 public:
  void request(LaunchRequest next) {
    std::lock_guard<std::mutex> lock(mutex_);
    request_ = std::move(next);
  }
  void requestRestart() { request({LaunchRequest::Kind::Restart, {}}); }
  void requestOpen(std::string target) { request({LaunchRequest::Kind::Open, std::move(target)}); }
  void requestHome() { request({LaunchRequest::Kind::Home, {}}); }

  std::optional<LaunchRequest> takeRequest() {
    std::lock_guard<std::mutex> lock(mutex_);
    std::optional<LaunchRequest> taken = std::move(request_);
    request_.reset();
    return taken;
  }

 private:
  std::mutex mutex_;
  std::optional<LaunchRequest> request_;
};

}  // namespace screenkit
