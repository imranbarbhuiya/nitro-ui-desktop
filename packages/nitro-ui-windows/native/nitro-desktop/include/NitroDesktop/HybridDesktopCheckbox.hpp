#pragma once
#include <NitroDesktop/ControlView.hpp>
#include <NitroDesktop/HybridNativeDesktopCheckboxStub.hpp>

namespace margelo::nitro::desktop {

/**
 A WinUI CheckBox. A click on a mixed one asks for `true`, as on macOS.
 */
class HybridDesktopCheckbox final : public TintedControl<HybridNativeDesktopCheckboxStub> {
public:
  HybridDesktopCheckbox();

  std::string getLabel() override {
    return _label;
  }
  void setLabel(const std::string& label) override;
  bool getChecked() override {
    return _checked;
  }
  void setChecked(bool checked) override;
  bool getMixed() override {
    return _mixed;
  }
  void setMixed(bool mixed) override;
  void setOnChange(const std::optional<Callback<void(bool)>>& listener) override {
    _onChange = listener;
  }

protected:
  void applyControlSize() override;
  void applyTint() override;

private:
  void applyContent();
  void showValue();

  std::string _label;
  bool _checked = false;
  bool _mixed = false;
  std::optional<Callback<void(bool)>> _onChange;
};

} // namespace margelo::nitro::desktop
