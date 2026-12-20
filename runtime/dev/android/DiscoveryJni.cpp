// Copyright (c) ScreenKit contributors. MIT.
#include "AndroidDiscovery.h"

#include <jni.h>

#include <string>
#include <utility>

#include <screenkit/Log.h>

namespace screenkit::android {

namespace {

constexpr const char* kTag = "screenkit-go";

std::string javaString(JNIEnv* env, jstring value) {
  if (value == nullptr) return std::string();
  const char* chars = env->GetStringUTFChars(value, nullptr);
  std::string out = chars != nullptr ? chars : "";
  if (chars != nullptr) env->ReleaseStringUTFChars(value, chars);
  return out;
}

}  // namespace

std::shared_ptr<ServerDirectory> serverDirectory() {
  static const std::shared_ptr<ServerDirectory> directory = std::make_shared<ServerDirectory>();
  return directory;
}

}  // namespace screenkit::android

extern "C" {

JNIEXPORT void JNICALL Java_dev_screenkit_host_GoDiscovery_nativeFound(JNIEnv* env, jclass, jstring name,
                                                                        jstring host, jint port,
                                                                        jobjectArray keys,
                                                                        jobjectArray values) {
  using screenkit::android::javaString;
  screenkit::DevServer server;
  server.name = javaString(env, name);
  server.host = javaString(env, host);
  server.port = port;
  const jsize count = keys != nullptr ? env->GetArrayLength(keys) : 0;
  for (jsize i = 0; i < count; ++i) {
    auto key = static_cast<jstring>(env->GetObjectArrayElement(keys, i));
    auto value = static_cast<jstring>(env->GetObjectArrayElement(values, i));
    server.txt[javaString(env, key)] = javaString(env, value);
    env->DeleteLocalRef(key);
    env->DeleteLocalRef(value);
  }
  // The advertiser's own LAN URL when it sent one; otherwise the resolved
  // address, which on Android is already an IP.
  auto url = server.txt.find("url");
  if (url != server.txt.end() && !url->second.empty()) {
    server.url = url->second;
  } else {
    auto path = server.txt.find("path");
    server.url = "http://" + server.host + ":" + std::to_string(server.port) +
                 (path != server.txt.end() ? path->second : std::string("/"));
  }
  screenkit::log(screenkit::LogLevel::Log, screenkit::android::kTag, "found " + server.name + " at " + server.url);
  screenkit::android::serverDirectory()->put(std::move(server));
}

JNIEXPORT void JNICALL Java_dev_screenkit_host_GoDiscovery_nativeLost(JNIEnv* env, jclass, jstring name) {
  const std::string lost = screenkit::android::javaString(env, name);
  screenkit::android::serverDirectory()->remove(lost);
  screenkit::log(screenkit::LogLevel::Log, screenkit::android::kTag, "lost " + lost);
}

}  // extern "C"
