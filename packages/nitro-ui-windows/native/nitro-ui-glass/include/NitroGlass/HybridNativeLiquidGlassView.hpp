#pragma once
#include <NitroGlass/HybridNativeLiquidGlassViewStub.hpp>
#include <NitroUIRenderer/WinView.hpp>

namespace margelo::nitro::glass {

/** A plain container on Windows, as on iOS before 26 and Android: the glass options are stored and not drawn. */
class HybridNativeLiquidGlassView final : public HybridNativeLiquidGlassViewStub, public renderer::WinView {
public:
  HybridNativeLiquidGlassView() : WinView(Kind::Container) {}

  LiquidGlassEffect getEffect() override {
    return _effect;
  }
  void setEffect(LiquidGlassEffect effect) override {
    _effect = effect;
  }
  bool getInteractive() override {
    return _interactive;
  }
  void setInteractive(bool interactive) override {
    _interactive = interactive;
  }
  std::optional<double> getTintColor() override {
    return _tintColor;
  }
  void setTintColor(const std::optional<double>& tintColor) override {
    _tintColor = tintColor;
  }
  LiquidGlassColorScheme getColorScheme() override {
    return _colorScheme;
  }
  void setColorScheme(LiquidGlassColorScheme colorScheme) override {
    _colorScheme = colorScheme;
  }
  bool getAnimated() override {
    return _animated;
  }
  void setAnimated(bool animated) override {
    _animated = animated;
  }
  std::optional<double> getAnimationDuration() override {
    return _animationDuration;
  }
  void setAnimationDuration(const std::optional<double>& duration) override {
    _animationDuration = duration;
  }
  const char* typeName() const override {
    return "LiquidGlassView";
  }

private:
  LiquidGlassEffect _effect = LiquidGlassEffect::REGULAR;
  bool _interactive = false;
  std::optional<double> _tintColor;
  LiquidGlassColorScheme _colorScheme = LiquidGlassColorScheme::SYSTEM;
  bool _animated = true;
  std::optional<double> _animationDuration;
};

} // namespace margelo::nitro::glass
