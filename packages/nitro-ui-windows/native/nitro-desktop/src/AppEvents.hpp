#pragma once

#include <NitroDesktop/HybridDesktopApp.hpp>
#include <NitroUIErrors/UncaughtErrorReporter.hpp>
#include <NitroModules/WindowsUIThread.hpp>
#include <cstdint>
#include <deque>
#include <exception>
#include <map>
#include <memory>
#include <utility>

namespace margelo::nitro::desktop::app {

void observeLifecycle();
void observeActivations();

// UI-thread only. The lists of the app outlive individual runtimes, their callbacks do not. A window's list can go before
// a subscription to it does.
template <class... Args>
class Listeners {
  using Listener = Callback<void(Args...)>;
  using Entries = std::map<uint64_t, Listener>;
  std::shared_ptr<Entries> callbacks = std::make_shared<Entries>();
  uint64_t nextId = 0;

public:
  DesktopSubscription add(const Listener& callback) {
    const auto id = ++nextId;
    callbacks->emplace(id, callback);
    return DesktopSubscription(Callback<void()>::make([weak = std::weak_ptr(callbacks), id] {
      if (const auto listeners = weak.lock()) listeners->erase(id);
    }));
  }

  void clear() { callbacks->clear(); }
  bool empty() const { return callbacks->empty(); }

  void emit(Args... args) const {
    // Snapshot in registration order. A callback can remove itself, add another one or destroy the window.
    const auto snapshot = *callbacks;
    for (const auto& [id, callback] : snapshot) {
      try {
        callback.callSync(args...);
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
