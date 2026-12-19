// Copyright (c) ScreenKit contributors. MIT.
//
// ScreenKit Go's LAN browser on Android: dev.screenkit.host.GoDiscovery
// (android/java) browses `_screenkit._tcp` with NsdManager and reports each
// service it resolves and loses over JNI (DiscoveryJni.cpp) into one
// process-wide directory, which outlives every session.
#pragma once

#include <memory>

#include <screenkit/dev/Discovery.h>

namespace screenkit::android {

std::shared_ptr<ServerDirectory> serverDirectory();

}  // namespace screenkit::android
