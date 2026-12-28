#pragma once
#include <NitroDesktop/ControlView.hpp>
#include <NitroDesktop/HybridNativeDesktopButtonStub.hpp>

namespace margelo::nitro::desktop {

/**
 A WinUI Button, or a ToggleButton for the `toggle` role. The `default` variant is the accent button that Enter presses, and
 `glass` is an ordinary button.
 */
class HybridDesktopButton final : public TintedControl<HybridNativeDesktopButtonStub> {
public:
  HybridDesktopButton();

  std::string getTitle() override {
    return _title;
  }
  void setTitle(const std::string& title) override;
  std::optional<std::string> getSymbolName() override {
    return _symbolName;
  }
  void setSymbolName(const std::optional<std::string>& symbolName) override;
  DesktopButtonVariant getVariant() override {
    return _variant;
  }
  void setVariant(DesktopButtonVariant variant) override;
  DesktopButtonRole getRole() override {
    return _role;
  }
  void setRole(DesktopButtonRole role) override;
  bool getPressed() override {
    return _pressed;
  }
  void setPressed(bool pressed) override;
  void setOnPress(const std::optional<Callback<void()>>& listener) override {
    _onPress = listener;
  }
  void setOnPressedChange(const std::optional<Callback<void(bool)>>& listener) override {
    _onPressedChange = listener;
  }

protected:
  void applyControlSize() override;
  void applyTint() override;
  void applyAccessibilityLabel() override;

private:
  void rebuild();
  void applyContent();
  void showPressed();
  void toggled();
  void press();
  /** Enter was pressed in the window `other` is in. False when this is not its default button, or cannot be pressed. */
  bool pressAsDefault(HybridDesktopButton& other);

  std::string _title;
  std::optional<std::string> _symbolName;
  DesktopButtonVariant _variant = DesktopButtonVariant::PUSH;
  DesktopButtonRole _role = DesktopButtonRole::NORMAL;
  bool _pressed = false;
  std::optional<Callback<void()>> _onPress;
  std::optional<Callback<void(bool)>> _onPressedChange;
};

} // namespace margelo::nitro::desktop
