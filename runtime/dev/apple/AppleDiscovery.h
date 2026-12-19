// Copyright (c) ScreenKit contributors. MIT.
//
// ScreenKit Go's LAN browser on Apple platforms: `_screenkit._tcp` services
// (advertised by @screenkit/vite-plugin's discovery.js) found with dns_sd --
// DNSServiceBrowse, then DNSServiceResolve for the port and TXT record -- and
// kept current in a ServerDirectory the launcher reads.
#pragma once

#include <memory>

#include <screenkit/dev/Discovery.h>

namespace screenkit::apple {

class BonjourBrowser {
 public:
  /// Starts browsing at once; stops when destroyed.
  explicit BonjourBrowser(std::shared_ptr<ServerDirectory> directory);
  ~BonjourBrowser();
  BonjourBrowser(const BonjourBrowser&) = delete;
  BonjourBrowser& operator=(const BonjourBrowser&) = delete;

  struct State;

 private:
  std::shared_ptr<State> state_;
};

/// This device as the launcher and a dev server's lobby show it.
DeviceInfo currentDevice();

}  // namespace screenkit::apple
