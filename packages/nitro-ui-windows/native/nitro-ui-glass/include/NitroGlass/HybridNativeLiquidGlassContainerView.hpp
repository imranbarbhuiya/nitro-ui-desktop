#pragma once
#include <NitroGlass/HybridNativeLiquidGlassContainerViewStub.hpp>
#include <NitroUIRenderer/WinView.hpp>

namespace margelo::nitro::glass {

/** A plain container on Windows: there is no glass to merge. */
class HybridNativeLiquidGlassContainerView final : public HybridNativeLiquidGlassContainerViewStub, public renderer::WinView {
public:
  HybridNativeLiquidGlassContainerView() : WinView(Kind::Container) {}

  double getSpacing() override {
    return _spacing;
  }
  void setSpacing(double spacing) override {
    _spacing = spacing;
  }
  const char* typeName() const override {
    return "LiquidGlassContainerView";
  }

private:
  double _spacing = 0;
};

} // namespace margelo::nitro::glass
