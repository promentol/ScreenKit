// Copyright (c) ScreenKit contributors. MIT.
#pragma once

#include <memory>

#include <jsi/jsi.h>

#include <screenkit/Runtime.h>

namespace screenkit {

class EventLoop;
class AudioBinding;
namespace audio {
struct AudioOwner;
}

/// One runtime's sound as the lifecycle sees it, made with the host before its
/// JS thread exists, like MediaRegistry.
std::shared_ptr<audio::AudioOwner> makeAudioOwner();

/// `Architecture.md` 5.1: a `Paused` runtime is silent, and its AudioContexts'
/// clocks stand still until it resumes. Any thread; idempotent.
void setAudioRuntimePaused(audio::AudioOwner& owner, bool paused);

/// Install `__screenkit.audio`: the handle API Web Audio is built on
/// (runtime/js/README.md, "Audio"), over the native graph (core/src/audio/).
///
///   capabilities() -> {available, problem, sampleRate, formats}
///   onevent = function (type, payload) {...}                 set by the shim
///   createContext() -> ctx          a realtime context; throws with no device
///   createOffline(channels, length, sampleRate) -> ctx
///   suspend(ctx) · resume(ctx) · close(ctx) · currentTime(ctx) -> seconds
///   createNode(ctx, type, {numeric options}) -> {id}   collected with its JS object
///     (the destination is node 1, the AudioListener's params are on node 2)
///   connect(ctx, from, output, to, input) · connectParam(ctx, from, output, to, param)
///   disconnect(ctx, from, output|-1, to|0, input|-1) · disconnectParam(...)
///   param(ctx, node, name, op, value, time, extra, curve)
///   set(ctx, node, name, number|string|Float32Array) · coefficients(ctx, node, name, a, b)
///   setBuffer(ctx, node, pcm|null, normalize) · start(ctx, node, when, offset, duration)
///   stop(ctx, node, when) · readSamples(ctx, node, Float32Array) · readValue(ctx, node)
///   startRendering(ctx) · suspendAt(ctx, frame)
///   createBuffer([ArrayBuffer of float32 per channel], sampleRate) -> pcm
///   decode(ArrayBuffer) -> serial            on a worker thread
///
///   events: ended {context, node} · elementEnded {context, node} ·
///     decoded {serial, pcm, channels, sampleRate, length} · decodeError {serial, message} ·
///     offlineSuspended {context, frame} · offlineComplete {context, pcm, channels, ...}
///
/// Commands reach the graph at its next quantum boundary. Events arrive as
/// event-loop tasks, in order, behind the freeze gate; the loop is held
/// non-idle while a decode, an offline render or a started source is pending.
/// `__screenkit` must already exist (installHostIO). JS thread only.
std::shared_ptr<AudioBinding> installAudio(facebook::jsi::Runtime& runtime, std::shared_ptr<JsExecutor> executor,
                                           std::shared_ptr<EventLoop> loop,
                                           std::shared_ptr<audio::AudioOwner> owner,
                                           const RuntimeConfig& config);

/// Close every context and join the decoder, synchronously: nothing is
/// delivered afterwards. JS thread only; idempotent.
void shutdownAudio(AudioBinding& binding);

}  // namespace screenkit
