#pragma once
#include <NitroDesktop/ControlView.hpp>
#include <NitroDesktop/HybridNativeDesktopColorWellStub.hpp>

namespace margelo::nitro::desktop {

/**
 A button that shows the color and opens a WinUI ColorPicker.
 */
class HybridDesktopColorWell final : public InputControl<HybridNativeDesktopColorWellStub> {
public:
  HybridDesktopColorWell();

  double getColor() override {
    return _color;
  }
  void setColor(double color) override;
  bool getSupportsAlpha() override {
    return _supportsAlpha;
  }
  void setSupportsAlpha(bool supportsAlpha) override;
  ColorWellStyle getWellStyle() override {
    return _wellStyle;
  }
  void setWellStyle(ColorWellStyle wellStyle) override;
  void setOnColorChange(const std::optional<Callback<void(double)>>& listener) override {
    _onColorChange = listener;
  }

protected:
  void applyControlSize() override;

private:
  void rebuild();
  void showColor();
  void picked(double color);

  double _color = 0x007affff;
  bool _supportsAlpha = true;
  ColorWellStyle _wellStyle = ColorWellStyle::MINIMAL;
  std::optional<Callback<void(double)>> _onColorChange;
};

} // namespace margelo::nitro::desktop
