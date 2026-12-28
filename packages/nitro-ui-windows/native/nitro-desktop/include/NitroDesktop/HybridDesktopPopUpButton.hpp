#pragma once
#include <NitroDesktop/ControlView.hpp>
#include <NitroDesktop/HybridNativeDesktopPopUpButtonStub.hpp>

namespace margelo::nitro::desktop {

/**
 A WinUI ComboBox, or a DropDownButton with a menu for `pullsDown`.
 */
class HybridDesktopPopUpButton final : public TintedControl<HybridNativeDesktopPopUpButtonStub> {
public:
  HybridDesktopPopUpButton();

  std::vector<SelectOption> getOptions() override {
    return _options;
  }
  void setOptions(const std::vector<SelectOption>& options) override;
  std::optional<std::string> getSelectedId() override {
    return _selectedId;
  }
  void setSelectedId(const std::optional<std::string>& selectedId) override;
  std::optional<std::string> getPlaceholder() override {
    return _placeholder;
  }
  void setPlaceholder(const std::optional<std::string>& placeholder) override;
  bool getPullsDown() override {
    return _pullsDown;
  }
  void setPullsDown(bool pullsDown) override;
  void setOnSelect(const std::optional<Callback<void(const std::string&, double)>>& listener) override {
    _onSelect = listener;
  }

protected:
  void applyControlSize() override;
  void applyTint() override;
  void applyAccessibilityLabel() override;

private:
  void rebuild();
  void fill();
  void showSelection();
  void choose(size_t index);

  std::vector<SelectOption> _options;
  std::optional<std::string> _selectedId;
  std::optional<std::string> _placeholder;
  bool _pullsDown = false;
  std::optional<Callback<void(const std::string&, double)>> _onSelect;
};

} // namespace margelo::nitro::desktop
