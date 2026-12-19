// Copyright (c) ScreenKit contributors. MIT.
#include "bindings/Dev.h"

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

}  // namespace

void installDev(jsi::Runtime& runtime, std::shared_ptr<DevSession> session) {
  jsi::Object dev(runtime);
  dev.setProperty(runtime, "serverUrl", jsi::String::createFromUtf8(runtime, session->serverUrl()));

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
            session->requestRestart();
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

}  // namespace screenkit
