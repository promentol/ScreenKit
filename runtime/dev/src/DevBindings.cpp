// Copyright (c) ScreenKit contributors. MIT.
#include <screenkit/dev/DevBindings.h>

#include <string>
#include <utility>

namespace screenkit {

namespace jsi = facebook::jsi;

namespace {

std::string stringArg(jsi::Runtime& rt, const jsi::Value* args, size_t count, size_t index, const char* what) {
  if (count <= index || !args[index].isString()) {
    throw jsi::JSError(rt, std::string("__screenkit.dev.") + what + " requires a string argument");
  }
  return args[index].getString(rt).utf8(rt);
}

jsi::Function hostFunction(jsi::Runtime& rt, const char* name, unsigned params, jsi::HostFunctionType fn) {
  return jsi::Function::createFromHostFunction(rt, jsi::PropNameID::forAscii(rt, name), params, std::move(fn));
}

void installDev(jsi::Runtime& runtime, const std::shared_ptr<DevSession>& session) {
  jsi::Object dev(runtime);
  // Only a runtime run against a dev server has one: the launcher is a package,
  // and its document keeps the package's own address.
  const std::string serverUrl = session->serverUrl();
  if (!serverUrl.empty()) {
    dev.setProperty(runtime, "serverUrl", jsi::String::createFromUtf8(runtime, serverUrl));
  }
  dev.setProperty(runtime, "hasLauncher", session->hasLauncher());

  jsi::Object device(runtime);
  device.setProperty(runtime, "id", jsi::String::createFromUtf8(runtime, session->device().id));
  device.setProperty(runtime, "name", jsi::String::createFromUtf8(runtime, session->device().name));
  device.setProperty(runtime, "platform", jsi::String::createFromUtf8(runtime, session->device().platform));
  dev.setProperty(runtime, "device", device);

  // The dev servers found on the LAN, now: [{ name, url, host, port, txt }].
  // A snapshot -- the launcher asks again to see changes.
  dev.setProperty(runtime, "servers",
      hostFunction(runtime, "servers", 0,
          [session](jsi::Runtime& rt, const jsi::Value&, const jsi::Value*, size_t) -> jsi::Value {
            std::vector<DevServer> found;
            if (session->directory()) found = session->directory()->list();
            jsi::Array out(rt, found.size());
            for (size_t i = 0; i < found.size(); ++i) {
              jsi::Object server(rt);
              server.setProperty(rt, "name", jsi::String::createFromUtf8(rt, found[i].name));
              server.setProperty(rt, "url", jsi::String::createFromUtf8(rt, found[i].url));
              server.setProperty(rt, "host", jsi::String::createFromUtf8(rt, found[i].host));
              server.setProperty(rt, "port", found[i].port);
              jsi::Object txt(rt);
              for (const auto& [key, value] : found[i].txt) {
                txt.setProperty(rt, key.c_str(), jsi::String::createFromUtf8(rt, value));
              }
              server.setProperty(rt, "txt", txt);
              out.setValueAtIndex(rt, i, server);
            }
            return out;
          }));

  // Re-entrant on the JS thread: the source is prepared and run now, inside the
  // caller's task, and its completion value comes back -- a function expression
  // evaluates to the function, which is what the module evaluator calls. A
  // syntax error or a throw is a JS error the caller can catch, with the module's
  // URL in it.
  dev.setProperty(runtime, "evaluate",
      hostFunction(runtime, "evaluate", 2,
          [](jsi::Runtime& rt, const jsi::Value&, const jsi::Value* args, size_t count) -> jsi::Value {
            std::string source = stringArg(rt, args, count, 0, "evaluate");
            std::string url = stringArg(rt, args, count, 1, "evaluate");
            auto buffer = std::make_shared<jsi::StringBuffer>(std::move(source));
            return rt.evaluateJavaScript(buffer, url);
          }));

  dev.setProperty(runtime, "restart",
      hostFunction(runtime, "restart", 0,
          [session](jsi::Runtime&, const jsi::Value&, const jsi::Value*, size_t) -> jsi::Value {
            session->launch()->requestRestart();
            return jsi::Value::undefined();
          }));

  // Run another dev server in place of this runtime: what the launcher does
  // when one is picked, and what a push from `screenkit dev` asks for.
  dev.setProperty(runtime, "open",
      hostFunction(runtime, "open", 1,
          [session](jsi::Runtime& rt, const jsi::Value&, const jsi::Value* args, size_t count) -> jsi::Value {
            std::string url = stringArg(rt, args, count, 0, "open");
            if (url.rfind("http://", 0) != 0 && url.rfind("https://", 0) != 0) {
              throw jsi::JSError(rt, "__screenkit.dev.open takes an http(s) dev server URL, not \"" + url + "\"");
            }
            session->launch()->requestOpen(std::move(url));
            return jsi::Value::undefined();
          }));

  // Back to ScreenKit Go's launcher.
  dev.setProperty(runtime, "home",
      hostFunction(runtime, "home", 0,
          [session](jsi::Runtime& rt, const jsi::Value&, const jsi::Value*, size_t) -> jsi::Value {
            if (!session->hasLauncher()) {
              throw jsi::JSError(rt, "__screenkit.dev.home: this host was started without a launcher");
            }
            session->launch()->requestHome();
            return jsi::Value::undefined();
          }));

  dev.setProperty(runtime, "cached",
      hostFunction(runtime, "cached", 1,
          [session](jsi::Runtime& rt, const jsi::Value&, const jsi::Value* args, size_t count) -> jsi::Value {
            auto value = session->cached(stringArg(rt, args, count, 0, "cached"));
            if (!value) return jsi::Value::undefined();
            return jsi::String::createFromUtf8(rt, *value);
          }));

  dev.setProperty(runtime, "cache",
      hostFunction(runtime, "cache", 2,
          [session](jsi::Runtime& rt, const jsi::Value&, const jsi::Value* args, size_t count) -> jsi::Value {
            std::string key = stringArg(rt, args, count, 0, "cache");
            session->cache(key, stringArg(rt, args, count, 1, "cache"));
            return jsi::Value::undefined();
          }));

  dev.setProperty(runtime, "forget",
      hostFunction(runtime, "forget", 1,
          [session](jsi::Runtime& rt, const jsi::Value&, const jsi::Value* args, size_t count) -> jsi::Value {
            session->forget(stringArg(rt, args, count, 0, "forget"));
            return jsi::Value::undefined();
          }));

  jsi::Object io = runtime.global().getPropertyAsObject(runtime, "__screenkit");
  io.setProperty(runtime, "dev", dev);
}

}  // namespace

RuntimeExtension devBindings(std::shared_ptr<DevSession> session) {
  return [session = std::move(session)](jsi::Runtime& runtime) { installDev(runtime, session); };
}

}  // namespace screenkit
