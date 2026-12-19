// Copyright (c) ScreenKit contributors. MIT.
#include "AppleDiscovery.h"

#import <Foundation/Foundation.h>
#include <TargetConditionals.h>
#if TARGET_OS_TV
#import <UIKit/UIKit.h>
#endif

#include <dns_sd.h>

#include <map>
#include <mutex>
#include <string>

#include <screenkit/Log.h>

namespace screenkit::apple {

namespace {
constexpr const char* kTag = "screenkit-go";
constexpr const char* kServiceType = "_screenkit._tcp";
}  // namespace

/// Everything the dns_sd callbacks reach. They all run on one serial queue, so
/// the resolves map needs no lock of its own; the directory locks itself.
struct BonjourBrowser::State {
  std::shared_ptr<ServerDirectory> directory;
  dispatch_queue_t queue = nullptr;
  DNSServiceRef browse = nullptr;
  std::map<std::string, DNSServiceRef> resolves;  // by instance name
};

namespace {

struct ResolveContext {
  BonjourBrowser::State* state;
  std::string name;
};

std::map<std::string, std::string> parseTxt(uint16_t length, const unsigned char* record) {
  std::map<std::string, std::string> txt;
  const uint16_t count = TXTRecordGetCount(length, record);
  for (uint16_t i = 0; i < count; ++i) {
    char key[256];
    uint8_t valueLength = 0;
    const void* value = nullptr;
    if (TXTRecordGetItemAtIndex(length, record, i, sizeof key, key, &valueLength, &value) != kDNSServiceErr_NoError) {
      continue;
    }
    txt[key] = value != nullptr ? std::string(static_cast<const char*>(value), valueLength) : std::string();
  }
  return txt;
}

void DNSSD_API onResolve(DNSServiceRef, DNSServiceFlags, uint32_t, DNSServiceErrorType error, const char*,
                         const char* hostTarget, uint16_t portNetwork, uint16_t txtLength,
                         const unsigned char* txtRecord, void* context) {
  auto* resolve = static_cast<ResolveContext*>(context);
  if (error != kDNSServiceErr_NoError) {
    log(LogLevel::Warn, kTag, "could not resolve " + resolve->name + " (dns_sd error " + std::to_string(error) + ")");
    return;
  }
  DevServer server;
  server.name = resolve->name;
  server.host = hostTarget != nullptr ? hostTarget : "";
  if (!server.host.empty() && server.host.back() == '.') server.host.pop_back();
  server.port = ntohs(portNetwork);
  server.txt = parseTxt(txtLength, txtRecord);
  // The advertiser's own LAN URL when it sent one, so nothing here depends on
  // resolving a .local name.
  auto url = server.txt.find("url");
  if (url != server.txt.end() && !url->second.empty()) {
    server.url = url->second;
  } else {
    auto path = server.txt.find("path");
    server.url = "http://" + server.host + ":" + std::to_string(server.port) +
                 (path != server.txt.end() ? path->second : std::string("/"));
  }
  log(LogLevel::Log, kTag, "found " + server.name + " at " + server.url);
  resolve->state->directory->put(std::move(server));
}

void stopResolve(BonjourBrowser::State& state, const std::string& name) {
  auto it = state.resolves.find(name);
  if (it == state.resolves.end()) return;
  DNSServiceRefDeallocate(it->second);
  state.resolves.erase(it);
}

void DNSSD_API onBrowse(DNSServiceRef, DNSServiceFlags flags, uint32_t interfaceIndex, DNSServiceErrorType error,
                        const char* serviceName, const char* regtype, const char* domain, void* context) {
  auto* state = static_cast<BonjourBrowser::State*>(context);
  if (error != kDNSServiceErr_NoError) {
    log(LogLevel::Warn, kTag, "browsing for dev servers failed (dns_sd error " + std::to_string(error) + ")");
    return;
  }
  const std::string name = serviceName;
  if ((flags & kDNSServiceFlagsAdd) == 0) {
    stopResolve(*state, name);
    state->directory->remove(name);
    log(LogLevel::Log, kTag, "lost " + name);
    return;
  }
  stopResolve(*state, name);
  DNSServiceRef resolve = nullptr;
  // Leaked deliberately per resolve: the context lives as long as the resolve,
  // which ends with the browser.
  auto* resolveContext = new ResolveContext{state, name};
  if (DNSServiceResolve(&resolve, 0, interfaceIndex, serviceName, regtype, domain, onResolve, resolveContext) !=
      kDNSServiceErr_NoError) {
    delete resolveContext;
    return;
  }
  DNSServiceSetDispatchQueue(resolve, state->queue);
  state->resolves[name] = resolve;
}

}  // namespace

BonjourBrowser::BonjourBrowser(std::shared_ptr<ServerDirectory> directory) : state_(std::make_shared<State>()) {
  state_->directory = std::move(directory);
  state_->queue = dispatch_queue_create("dev.screenkit.go.discovery", DISPATCH_QUEUE_SERIAL);
  State* state = state_.get();
  dispatch_sync(state_->queue, ^{
    const DNSServiceErrorType error =
        DNSServiceBrowse(&state->browse, 0, kDNSServiceInterfaceIndexAny, kServiceType, nullptr, onBrowse, state);
    if (error != kDNSServiceErr_NoError) {
      log(LogLevel::Warn, kTag, "cannot browse for dev servers (dns_sd error " + std::to_string(error) + ")");
      state->browse = nullptr;
      return;
    }
    DNSServiceSetDispatchQueue(state->browse, state->queue);
    log(LogLevel::Log, kTag, std::string("browsing for ") + kServiceType);
  });
}

BonjourBrowser::~BonjourBrowser() {
  State* state = state_.get();
  // On the queue, so no callback runs during or after teardown.
  dispatch_sync(state_->queue, ^{
    for (auto& entry : state->resolves) DNSServiceRefDeallocate(entry.second);
    state->resolves.clear();
    if (state->browse != nullptr) DNSServiceRefDeallocate(state->browse);
    state->browse = nullptr;
  });
}

DeviceInfo currentDevice() {
  DeviceInfo device;
#if TARGET_OS_TV
  device.platform = "tvos";
  device.name = std::string(UIDevice.currentDevice.name.UTF8String);
  NSUUID* vendor = UIDevice.currentDevice.identifierForVendor;
  device.id = vendor != nil ? std::string(vendor.UUIDString.UTF8String) : device.name;
#else
  device.platform = "macos";
  NSString* host = [[NSHost currentHost] localizedName] ?: NSProcessInfo.processInfo.hostName;
  device.name = std::string(host.UTF8String);
  device.id = std::string(NSProcessInfo.processInfo.hostName.UTF8String);
#endif
  return device;
}

}  // namespace screenkit::apple
