#pragma once
#include <NitroUIDev/HybridDevErrorsStub.hpp>
#include <optional>
#include <string>

namespace margelo::nitro::dev {

/** The error sheet: console errors and warnings, load errors and build errors, symbolicated by the dev server. */
class HybridDevErrors final : public HybridDevErrorsStub {
public:
  HybridDevErrors() = delete;

  static void setOnReload(const std::optional<Callback<void()>>& onReload);
  static void configure(const std::string& serverURL);
  static void show(const std::string& message, const std::string& title);
  static void hide();
  static void showBuildError(const std::string& title, const std::string& message);
  static void hideBuildError();
};

} // namespace margelo::nitro::dev
