#pragma once
#include <NitroGlass/HybridLiquidGlassStub.hpp>

namespace margelo::nitro::glass {

/**
 Glass views draw an acrylic material on Windows (HybridNativeLiquidGlassView), so `isSupported` is true and apps take
 their glass path. With transparency effects off, the material is its solid fallback color.
 */
class HybridLiquidGlass final : public HybridLiquidGlassStub {
public:
  HybridLiquidGlass() = delete;
  static bool getIsSupported() {
    return true;
  }
};

} // namespace margelo::nitro::glass
