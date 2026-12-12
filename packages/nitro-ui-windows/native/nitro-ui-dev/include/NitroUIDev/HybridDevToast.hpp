#pragma once
#include <NitroUIDev/HybridDevToastStub.hpp>
#include <optional>
#include <string>

namespace margelo::nitro::dev {

/** The status pill at the top of the window (such as when the dev server disconnects). */
class HybridDevToast final : public HybridDevToastStub {
public:
  HybridDevToast() = delete;

  static void show(const std::string& message, const std::string& symbol, const std::optional<Callback<void()>>& onPress);
  static void hide();
};

} // namespace margelo::nitro::dev
