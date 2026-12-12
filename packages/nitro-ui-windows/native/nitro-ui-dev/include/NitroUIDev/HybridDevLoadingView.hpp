#pragma once
#include <NitroUIDev/HybridDevLoadingViewStub.hpp>

namespace margelo::nitro::dev {

/** The indicator shown while a bundle loads or a Fast Refresh update applies. */
class HybridDevLoadingView final : public HybridDevLoadingViewStub {
public:
  HybridDevLoadingView() = delete;

  static void showReload();
  static void showRefresh();
  static void hide();
};

} // namespace margelo::nitro::dev
