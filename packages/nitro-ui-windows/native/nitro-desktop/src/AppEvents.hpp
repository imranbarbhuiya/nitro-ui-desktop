#pragma once

#include <NitroDesktop/HybridDesktopApp.hpp>
#include <NitroModules/GlobalErrorHandler.hpp>
#include <NitroModules/WindowsUIThread.hpp>
#include <cstdint>
#include <exception>
#include <map>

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
        GlobalErrorHandler::reportError(ErrorSource::UICallback, std::current_exception());
      }
    }
  }
};

} // namespace margelo::nitro::desktop::app
