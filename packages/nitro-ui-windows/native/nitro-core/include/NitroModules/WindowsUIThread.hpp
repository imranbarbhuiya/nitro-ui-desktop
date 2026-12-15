#pragma once

#include <cstdint>
#include <functional>

namespace margelo::nitro::windows {

/**
 Posts a task to the UI thread's queue. Returns false when the queue is shutting down.
 The host registers one: `Windows::System::DispatcherQueue` for console hosts,
 `Microsoft::UI::Dispatching::DispatcherQueue` for WinUI 3 apps.
 */
using UIThreadEnqueue = std::function<bool(std::function<void()>&&)>;

/** Called once on the UI thread, before any runtime is created. */
void registerUIThread(UIThreadEnqueue enqueue);

/** The thread that called `registerUIThread`, or 0 before that. */
uint32_t uiThreadId() noexcept;

/** Posts `task` to the UI thread. Returns false if no UI thread is registered or its queue is shutting down. */
bool enqueueOnUIThread(std::function<void()>&& task);

/**
 Registers `hook` to run on the UI thread each time the host is about to destroy a JS runtime (a reload or the exit),
 while that runtime still exists: native work started for it (requests, sockets) is cancelled and its callbacks settled
 there. Hooks run in registration order and stay registered. Any thread.
 */
void addRuntimeTeardownHook(std::function<void()> hook);

/** The host: runs every hook from `addRuntimeTeardownHook`. Reports and swallows their exceptions. UI thread. */
void runRuntimeTeardownHooks();

} // namespace margelo::nitro::windows
