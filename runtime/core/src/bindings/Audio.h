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

/// Install `__screenkit.audio`: the narrow handle API Web Audio is built on
/// (runtime/js/README.md, "Audio"), over audio::Engine.
///
///   capabilities() -> {available, problem, sampleRate, formats}
///   onevent = function (type, payload) {...}                 set by the shim
///   createContext() -> ctx        throws when there is no audio device
///   suspend(ctx) · resume(ctx) · close(ctx) · currentTime(ctx) -> seconds
///   createBuffer([ArrayBuffer of float32 per channel], sampleRate) -> pcm
///   decode(ArrayBuffer) -> serial            on a worker thread; then one of
///     decoded {serial, pcm, channels: [ArrayBuffer...], sampleRate, length}
///     decodeError {serial, message}
///   start(ctx, pcm, when, offset, duration, {rate, ll, rl, lr, rr, loop,
///         loopStart, loopEnd}) -> voice
///   update(voice, {...the same...}) · stop(voice, when)
///     ended {voice}                  once, when it plays out or reaches stop()
///
/// `pcm` is an opaque object carrying the samples natively; a decoded buffer's
/// `channels` are the very memory the mixer reads, so getChannelData() needs no
/// copy. Events arrive as event-loop tasks, in order, behind the freeze gate;
/// the loop is held non-idle while a decode is pending or a voice is live.
/// `__screenkit` must already exist (installHostIO). JS thread only.
std::shared_ptr<AudioBinding> installAudio(facebook::jsi::Runtime& runtime, std::shared_ptr<JsExecutor> executor,
                                           std::shared_ptr<EventLoop> loop,
                                           std::shared_ptr<audio::AudioOwner> owner,
                                           const RuntimeConfig& config);

/// Close every context and join the decoder, synchronously: nothing is
/// delivered afterwards. JS thread only; idempotent.
void shutdownAudio(AudioBinding& binding);

}  // namespace screenkit
