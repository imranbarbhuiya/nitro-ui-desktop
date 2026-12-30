// The JS listeners a renderer or navigation object keeps by id.
#pragma once

#include "WinUI.hpp"
#include <NitroUIRenderer/ListenerSubscription.hpp>
#include <map>
#include <memory>

namespace margelo::nitro::renderer {

/**
 Adds `listener`; removing the subscription takes it out again, unless its owner is gone. Each module's bindings have a
 `ListenerSubscription` of their own: another module names it as `Subscription`.
 */
template <typename Subscription = ListenerSubscription, typename Listener>
Subscription subscribe(const std::shared_ptr<std::map<int, Listener>>& listeners, int id, const Listener& listener) {
  listeners->insert_or_assign(id, listener);
  std::weak_ptr<std::map<int, Listener>> weak = listeners;
  return Subscription(Callback<void()>::make([weak, id] {
    if (auto alive = weak.lock()) {
      alive->erase(id);
    }
  }));
}

/**
 Calls the listeners there are now, reporting what each throws. They may add or remove listeners, or drop the owner; one
 removed meanwhile is still called.
 */
template <typename Listener, typename... Args>
void notify(const std::shared_ptr<std::map<int, Listener>>& listeners, Args... args) {
  auto copy = *listeners;
  for (auto& [id, listener] : copy) {
    try {
      listener.callSync(args...);
    } catch (...) {
      report();
    }
  }
}

} // namespace margelo::nitro::renderer
