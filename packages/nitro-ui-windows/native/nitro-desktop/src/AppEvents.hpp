#pragma once

#include <NitroDesktop/HybridDesktopApp.hpp>
#include <NitroUIErrors/UncaughtErrorReporter.hpp>
#include <NitroModules/WindowsUIThread.hpp>
#include <cstdint>
#include <deque>
#include <exception>
#include <map>
#include <utility>

namespace margelo::nitro::desktop::app {

void observeLifecycle();
void observeActivations();

// UI-thread only. Listener lists outlive individual runtimes, their callbacks do not.
template <class Argument>
class Listeners {
  using Listener = Callback<void(Argument)>;
  std::map<uint64_t, Listener> callbacks;
  uint64_t nextId = 0;

public:
  DesktopSubscription add(const Listener& callback) {
    const auto id = ++nextId;
    callbacks.emplace(id, callback);
    return DesktopSubscription(Callback<void()>::make([this, id] { callbacks.erase(id); }));
  }

  void clear() { callbacks.clear(); }
  bool empty() const { return callbacks.empty(); }

  void emit(Argument value) const {
    // A listener may remove itself or add another listener.
    const auto snapshot = callbacks;
    for (const auto& [id, callback] : snapshot) {
      try {
        callback.callSync(value);
      } catch (...) {
        nitroui::UncaughtErrorReporter::report(ErrorSource::UICallback, std::current_exception());
      }
    }
  }
};

// First-launch events can arrive before JS has registered handlers. Drain on the next UI turn so that
// registering (or removing) a listener during a callback cannot re-enter the callback.
template <class T>
struct OpenEvents {
  Listeners<const T&> listeners;
  std::deque<T> waiting;
  uint64_t generation = 0;
  bool scheduled = false;

  void schedule() {
    if (scheduled || listeners.empty() || waiting.empty()) return;
    scheduled = windows::enqueueOnUIThread([this, runtime = generation] {
      if (runtime != generation) return;
      while (!waiting.empty() && !listeners.empty()) {
        auto next = std::move(waiting.front());
        waiting.pop_front();
        listeners.emit(next);
      }
      scheduled = false;
    });
  }

  DesktopSubscription add(const Callback<void(const T&)>& listener) {
    auto subscription = listeners.add(listener);
    schedule();
    return subscription;
  }

  void push(T event) {
    if (waiting.size() == 64) waiting.pop_front();
    waiting.push_back(std::move(event));
    schedule();
  }

  void reset() {
    ++generation;
    scheduled = false;
    listeners.clear();
    waiting.clear();
  }
};

} // namespace margelo::nitro::desktop::app
