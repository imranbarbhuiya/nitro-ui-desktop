#include "Controls.hpp"
#include <NitroDesktop/HybridDesktopCheckbox.hpp>
#include <NitroDesktop/HybridDesktopRadioGroup.hpp>
#include <NitroDesktop/HybridDesktopSwitch.hpp>
#include <algorithm>

namespace margelo::nitro::desktop {

// ------------------------------------------------------------------------------------------- Switch
namespace {
struct SwitchParts : ControlParts {
  controls::ToggleSwitch toggle;
  controls::ToggleSwitch::Toggled_revoker toggled;
};
} // namespace

HybridDesktopSwitch::HybridDesktopSwitch() {
  auto parts = std::make_shared<SwitchParts>();
  const auto toggle = parts->toggle;
  toggle.OnContent(nullptr);
  toggle.OffContent(nullptr);
  // The track alone: the style leaves room for the labels.
  toggle.MinWidth(0);
  toggle.Width(40);
  toggle.HorizontalAlignment(mux::HorizontalAlignment::Left);
  parts->toggled = toggle.Toggled(winrt::auto_revoke, userHandler(*this, [](HybridDesktopSwitch& self, auto&&) {
    const bool on = partsOf<SwitchParts>(self).toggle.IsOn();
    self.propose([&] { if (const auto listener = self._onValueChange) listener->callSync(on); }, [&] { self.showValue(); });
  }));
  parts->content = toggle;
  mount(parts);
}

void HybridDesktopSwitch::setValue(bool value) {
  valueSet();
  _value = value;
  showValue();
}

void HybridDesktopSwitch::showValue() {
  apply([&] { partsOf<SwitchParts>(*this).toggle.IsOn(_value); });
}

// ------------------------------------------------------------------------------------------- Checkbox
namespace {
struct CheckboxParts : ControlParts {
  controls::CheckBox box;
  primitives::ToggleButton::Checked_revoker checked;
  primitives::ToggleButton::Unchecked_revoker unchecked;
  primitives::ToggleButton::Indeterminate_revoker indeterminate;
};
} // namespace

HybridDesktopCheckbox::HybridDesktopCheckbox() {
  auto parts = std::make_shared<CheckboxParts>();
  const auto changed = userHandler(*this, [](HybridDesktopCheckbox& self, auto&&) {
    const bool next = self._mixed || !self._checked;
    self.propose([&] { if (const auto listener = self._onChange) listener->callSync(next); }, [&] { self.showValue(); });
  });
  parts->box.MinWidth(0);
  parts->checked = parts->box.Checked(winrt::auto_revoke, changed);
  parts->unchecked = parts->box.Unchecked(winrt::auto_revoke, changed);
  parts->indeterminate = parts->box.Indeterminate(winrt::auto_revoke, changed);
  parts->content = parts->box;
  mount(parts);
  applyContent();
}

void HybridDesktopCheckbox::applyContent() {
  const auto box = partsOf<CheckboxParts>(*this).box;
  const auto metrics = metricsFor(_controlSize);
  applyMetrics(box, metrics);
  // The style puts the mark at a fixed height from the top, for one 32 points high.
  box.Padding({_label.empty() ? 0.0 : 8.0, std::max(0.0, (metrics.height - metrics.fontSize * 1.36) / 2), 0, 0});
  box.VerticalAlignment(mux::VerticalAlignment::Center);
  box.Content(_label.empty() ? nullptr : winrt::box_value(renderer::toHString(_label)));
}

void HybridDesktopCheckbox::applyControlSize() {
  applyContent();
}

void HybridDesktopCheckbox::applyTint() {
  overrideBrushes(partsOf<CheckboxParts>(*this).box, {
      {{L"CheckBoxCheckBackgroundFillChecked", L"CheckBoxCheckBackgroundFillIndeterminate", L"CheckBoxCheckBackgroundStrokeChecked", L"CheckBoxCheckBackgroundStrokeIndeterminate"}, _tintColor},
      {{L"CheckBoxCheckBackgroundFillCheckedPointerOver", L"CheckBoxCheckBackgroundFillIndeterminatePointerOver", L"CheckBoxCheckBackgroundStrokeCheckedPointerOver", L"CheckBoxCheckBackgroundStrokeIndeterminatePointerOver"}, faded(_tintColor, 0.9)},
      {{L"CheckBoxCheckBackgroundFillCheckedPressed", L"CheckBoxCheckBackgroundFillIndeterminatePressed", L"CheckBoxCheckBackgroundStrokeCheckedPressed", L"CheckBoxCheckBackgroundStrokeIndeterminatePressed"}, faded(_tintColor, 0.8)},
      {{L"CheckBoxCheckGlyphForegroundChecked", L"CheckBoxCheckGlyphForegroundCheckedPointerOver", L"CheckBoxCheckGlyphForegroundCheckedPressed",
        L"CheckBoxCheckGlyphForegroundIndeterminate", L"CheckBoxCheckGlyphForegroundIndeterminatePointerOver", L"CheckBoxCheckGlyphForegroundIndeterminatePressed"}, textColorOn(_tintColor)},
  });
}

void HybridDesktopCheckbox::setLabel(const std::string& label) {
  if (label == _label) return;
  _label = label;
  applyContent();
  contentSizeChanged();
}

void HybridDesktopCheckbox::setChecked(bool checked) {
  valueSet();
  _checked = checked;
  showValue();
}

void HybridDesktopCheckbox::setMixed(bool mixed) {
  valueSet();
  _mixed = mixed;
  showValue();
}

void HybridDesktopCheckbox::showValue() {
  apply([&] {
    const auto box = partsOf<CheckboxParts>(*this).box;
    box.IsThreeState(_mixed);
    if (_mixed) box.IsChecked(nullptr);
    else box.IsChecked(_checked);
  });
}

// ------------------------------------------------------------------------------------------- RadioGroup
namespace {
struct RadioParts : ControlParts {
  controls::StackPanel panel;
  std::vector<controls::RadioButton> buttons;
  std::vector<primitives::ToggleButton::Checked_revoker> checked;
};
} // namespace

HybridDesktopRadioGroup::HybridDesktopRadioGroup() {
  auto parts = std::make_shared<RadioParts>();
  const auto group = groupPanel();
  group.Children().Append(parts->panel);
  group.TabFocusNavigation(mux::Input::KeyboardNavigationMode::Once);
  parts->panel.Spacing(_spacing);
  parts->content = group;
  _minWidth = _minHeight = 20;
  mount(parts);
}

void HybridDesktopRadioGroup::rebuild() {
  auto& parts = partsOf<RadioParts>(*this);
  parts.checked.clear();
  parts.buttons.clear();
  parts.panel.Children().Clear();
  for (size_t index = 0; index < _options.size(); ++index) {
    controls::RadioButton button;
    button.MinWidth(0);
    button.Content(winrt::box_value(renderer::toHString(_options[index].label)));
    parts.checked.push_back(button.Checked(winrt::auto_revoke, userHandler(*this, [index](HybridDesktopRadioGroup& self, auto&&) { self.select(index); })));
    parts.buttons.push_back(button);
    parts.panel.Children().Append(button);
  }
  applyControlSize();
  applyEnabled();
  applyTint();
  showSelection();
  applyInteraction();
  contentSizeChanged();
}

void HybridDesktopRadioGroup::applyControlSize() {
  const auto metrics = metricsFor(_controlSize);
  for (const auto& button : partsOf<RadioParts>(*this).buttons) {
    applyMetrics(button, metrics);
    button.Padding({8, std::max(0.0, (metrics.height - metrics.fontSize * 1.36) / 2), 0, 0});
  }
}

void HybridDesktopRadioGroup::applyEnabled() {
  const auto& buttons = partsOf<RadioParts>(*this).buttons;
  for (size_t index = 0; index < buttons.size(); ++index) buttons[index].IsEnabled(!_disabled && !_options[index].disabled.value_or(false));
}

void HybridDesktopRadioGroup::applyTint() {
  for (const auto& button : partsOf<RadioParts>(*this).buttons) {
    overrideBrushes(button, {
        {{L"RadioButtonOuterEllipseCheckedFill", L"RadioButtonOuterEllipseCheckedStroke"}, _tintColor},
        {{L"RadioButtonOuterEllipseCheckedFillPointerOver", L"RadioButtonOuterEllipseCheckedStrokePointerOver"}, faded(_tintColor, 0.9)},
        {{L"RadioButtonOuterEllipseCheckedFillPressed", L"RadioButtonOuterEllipseCheckedStrokePressed"}, faded(_tintColor, 0.8)},
    });
  }
}

void HybridDesktopRadioGroup::setOptions(const std::vector<RadioOption>& options) {
  if (options == _options) return;
  _options = options;
  rebuild();
}

void HybridDesktopRadioGroup::setSelectedId(const std::optional<std::string>& selectedId) {
  valueSet();
  _selectedId = selectedId;
  showSelection();
}

void HybridDesktopRadioGroup::setOrientation(RadioOrientation orientation) {
  if (orientation == _orientation) return;
  _orientation = orientation;
  partsOf<RadioParts>(*this).panel.Orientation(orientation == RadioOrientation::HORIZONTAL ? controls::Orientation::Horizontal : controls::Orientation::Vertical);
  contentSizeChanged();
}

void HybridDesktopRadioGroup::setSpacing(double spacing) {
  if (spacing == _spacing) return;
  _spacing = spacing;
  partsOf<RadioParts>(*this).panel.Spacing(std::max(0.0, spacing));
  contentSizeChanged();
}

void HybridDesktopRadioGroup::showSelection() {
  apply([&] {
    const auto& buttons = partsOf<RadioParts>(*this).buttons;
    for (size_t index = 0; index < buttons.size(); ++index) buttons[index].IsChecked(_selectedId == _options[index].id);
  });
}

void HybridDesktopRadioGroup::select(size_t index) {
  if (index >= _options.size()) return;
  const auto id = _options[index].id;
  propose([&] { if (const auto listener = _onSelect) listener->callSync(id); }, [&] { showSelection(); });
}

} // namespace margelo::nitro::desktop
