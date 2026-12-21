#pragma once
#include <NitroGlass/HybridNativeLiquidGlassViewStub.hpp>
#include <NitroUIRenderer/WinView.hpp>
#include <cstdint>

namespace margelo::nitro::glass {

/**
 A container over an acrylic material (WinUI's in-app `AcrylicBrush`: what is behind the view, blurred and tinted), the
 glass of Windows. The material is a layer under the children, inset by the border and rounded with the view's corners.
 `effect` picks the regular or a thinner material, or none; `tintColor` tints it; `colorScheme` picks its light or dark
 look; `interactive` makes it swell and brighten while pressed. Changes to and from `none` fade, and changes of the
 material (its tint and luminosity) move, over `animationDuration` when `animated` (and Windows' animation effects are on);
 otherwise they apply at once. LiquidGlass.cpp.
 */
class HybridNativeLiquidGlassView final : public HybridNativeLiquidGlassViewStub, public renderer::WinView {
public:
  HybridNativeLiquidGlassView();

  LiquidGlassEffect getEffect() override {
    return _effect;
  }
  void setEffect(LiquidGlassEffect effect) override;
  bool getInteractive() override {
    return _interactive;
  }
  void setInteractive(bool interactive) override;
  std::optional<double> getTintColor() override {
    return _tintColor;
  }
  void setTintColor(const std::optional<double>& tintColor) override;
  LiquidGlassColorScheme getColorScheme() override {
    return _colorScheme;
  }
  void setColorScheme(LiquidGlassColorScheme colorScheme) override;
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
  void setCornerRadius(double cornerRadius) override;
  void setMaskedCorners(const std::vector<renderer::Corner>& maskedCorners) override;
  void setBorderWidth(const std::optional<double>& borderWidth) override;
  void themeChanged() override;
  const char* typeName() const override {
    return "LiquidGlassView";
  }

  // For the self-test. UI thread only.
  struct MaterialForTesting {
    /** The layer's target opacity: 1 with a material, 0 for `none`. */
    double opacity;
    /** The layer is the panel's first child, under the view's children. */
    bool underChildren;
    bool hitTestable;
    /** The brush's tint color, `0xRRGGBBAA`. */
    uint32_t tint;
    double tintOpacity;
    /** The brush's luminosity opacity, or -1 when the brush works it out from the tint. */
    double luminosityOpacity;
    /** The fade to the current opacity animates (a ScalarTransition is set). */
    bool fades;
    /** The layer's scale and the highlight's opacity: 1.04 and 1 while an interactive view is pressed. */
    double scale;
    double highlight;
    double cornerRadius;
    /** How long the acrylic takes to change its tint and luminosity, in seconds: 0 when not animated. */
    double tintSeconds;
    /** The solid color the acrylic draws when it cannot draw acrylic, `0xRRGGBB`, and whether it is set to always draw it. */
    uint32_t fallback;
    bool alwaysFallback;
    /** Presses and releases the view has seen, and the event that ended the last press (PointerReleased, ...). */
    size_t presses;
    size_t releases;
    const char* lastRelease;
  };
  MaterialForTesting materialForTesting();

protected:
  void frameChanged() override;
  void insertChildElement(uint32_t index, WinView& child) override;
  void removeChildElement(uint32_t index, WinView& child) override;

private:
  /** Applies the props to the brush and the layer, fading the layer when `animate` allows it. */
  void updateMaterial(bool animate);
  /** Matches the layer's insets and corners to the view's border and corner radius. */
  void updateShape();

  LiquidGlassEffect _effect = LiquidGlassEffect::REGULAR;
  bool _interactive = false;
  std::optional<double> _tintColor;
  LiquidGlassColorScheme _colorScheme = LiquidGlassColorScheme::SYSTEM;
  bool _animated = true;
  std::optional<double> _animationDuration;
};

} // namespace margelo::nitro::glass
