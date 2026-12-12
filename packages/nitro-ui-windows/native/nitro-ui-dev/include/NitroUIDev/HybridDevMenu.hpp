#pragma once
#include <NitroUIDev/HybridDevMenuStub.hpp>
#include <optional>

namespace margelo::nitro::dev {

/** The dev menu Ctrl+D (or `m` in the dev server's terminal) toggles. */
class HybridDevMenu final : public HybridDevMenuStub {
public:
  HybridDevMenu() = delete;

  static void setOnSwitchServer(const std::optional<Callback<void()>>& onSwitchServer);
  static void setConnected(bool isConnected);
  static void toggle();
  static void hide();
};

} // namespace margelo::nitro::dev
