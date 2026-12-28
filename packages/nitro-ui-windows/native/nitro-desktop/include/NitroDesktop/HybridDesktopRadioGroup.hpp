#pragma once
#include <NitroDesktop/ControlView.hpp>
#include <NitroDesktop/HybridNativeDesktopRadioGroupStub.hpp>

namespace margelo::nitro::desktop {

/**
 WinUI RadioButtons in a row or a column.
 */
class HybridDesktopRadioGroup final : public TintedControl<HybridNativeDesktopRadioGroupStub> {
public:
  HybridDesktopRadioGroup();

  std::vector<RadioOption> getOptions() override {
    return _options;
  }
  void setOptions(const std::vector<RadioOption>& options) override;
  std::optional<std::string> getSelectedId() override {
    return _selectedId;
  }
  void setSelectedId(const std::optional<std::string>& selectedId) override;
  RadioOrientation getOrientation() override {
    return _orientation;
  }
  void setOrientation(RadioOrientation orientation) override;
  double getSpacing() override {
    return _spacing;
  }
  void setSpacing(double spacing) override;
  void setOnSelect(const std::optional<Callback<void(const std::string&)>>& listener) override {
    _onSelect = listener;
  }

protected:
  void applyEnabled() override;
  void applyControlSize() override;
  void applyTint() override;

private:
  void rebuild();
  void showSelection();
  void select(size_t index);

  std::vector<RadioOption> _options;
  std::optional<std::string> _selectedId;
  RadioOrientation _orientation = RadioOrientation::VERTICAL;
  double _spacing = 6;
  std::optional<Callback<void(const std::string&)>> _onSelect;
};

} // namespace margelo::nitro::desktop
