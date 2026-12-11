#pragma once
#include <NitroGlass/HybridLiquidGlassStub.hpp>

namespace margelo::nitro::glass {

/** Windows has no liquid glass material: `isSupported` is false, so apps take their non-glass path. */
class HybridLiquidGlass final : public HybridLiquidGlassStub {
public:
  HybridLiquidGlass() = delete;
  static bool getIsSupported() {
    return false;
  }
};

} // namespace margelo::nitro::glass
