#pragma once

#include <NitroModules/Dispatcher.hpp>

namespace margelo::nitro::detail {

/** Windows counterpart of `native/apple/include/NitroModules/detail/UIThreadDispatcher.hpp`. */
class UIThreadDispatcher : public Dispatcher {
public:
  UIThreadDispatcher() = default;

  void runSync(std::function<void()>&& function) override;
  void runAsync(std::function<void()>&& function) override;
  bool isOnDispatcher() override;
};

} // namespace margelo::nitro::detail
