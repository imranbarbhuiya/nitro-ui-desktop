#pragma once
#include <NitroDesktop/ControlView.hpp>
#include <NitroDesktop/HybridNativeDesktopSwitchStub.hpp>

namespace margelo::nitro::desktop {

/**
 A WinUI ToggleSwitch without its On and Off labels. Windows has one size of it.
 */
class HybridDesktopSwitch final : public InputControl<HybridNativeDesktopSwitchStub> {
public:
  HybridDesktopSwitch();

  bool getValue() override {
    return _value;
  }
  void setValue(bool value) override;
  void setOnValueChange(const std::optional<Callback<void(bool)>>& listener) override {
    _onValueChange = listener;
  }

private:
  void showValue();

  bool _value = false;
  std::optional<Callback<void(bool)>> _onValueChange;
};

} // namespace margelo::nitro::desktop
