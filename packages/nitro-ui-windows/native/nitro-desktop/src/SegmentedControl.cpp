#include "Segments.hpp"
#include <NitroDesktop/HybridDesktopSegmentedControl.hpp>
#include <algorithm>

namespace margelo::nitro::desktop {
namespace {

/** The chosen segment stands out from the strip, which the others show through. */
constexpr std::pair<const wchar_t*, const wchar_t*> kStripColors[] = {
  {L"ToggleButtonBackground", L"SubtleFillColorTransparent"},
  {L"ToggleButtonBackgroundPointerOver", L"SubtleFillColorSecondary"},
  {L"ToggleButtonBackgroundPressed", L"SubtleFillColorTertiary"},
  {L"ToggleButtonBackgroundDisabled", L"SubtleFillColorTransparent"},
  {L"ToggleButtonBackgroundChecked", L"ControlFillColorDefault"},
  {L"ToggleButtonBackgroundCheckedPointerOver", L"ControlFillColorSecondary"},
  {L"ToggleButtonBackgroundCheckedPressed", L"ControlFillColorTertiary"},
  {L"ToggleButtonBackgroundCheckedDisabled", L"ControlFillColorDisabled"},
  {L"ToggleButtonForegroundChecked", L"TextFillColorPrimary"},
  {L"ToggleButtonForegroundCheckedPointerOver", L"TextFillColorPrimary"},
  {L"ToggleButtonForegroundCheckedPressed", L"TextFillColorSecondary"},
  {L"ToggleButtonForegroundCheckedDisabled", L"TextFillColorDisabled"},
  {L"ToggleButtonBorderBrush", L"SubtleFillColorTransparent"},
  {L"ToggleButtonBorderBrushPointerOver", L"SubtleFillColorTransparent"},
  {L"ToggleButtonBorderBrushPressed", L"SubtleFillColorTransparent"},
  {L"ToggleButtonBorderBrushDisabled", L"SubtleFillColorTransparent"},
  {L"ToggleButtonBorderBrushChecked", L"ControlStrokeColorDefault"},
  {L"ToggleButtonBorderBrushCheckedPointerOver", L"ControlStrokeColorDefault"},
  {L"ToggleButtonBorderBrushCheckedPressed", L"ControlStrokeColorDefault"},
  {L"ToggleButtonBorderBrushCheckedDisabled", L"ControlStrokeColorDefault"},
};

constexpr auto kStripStyle = LR"(<Style xmlns="http://schemas.microsoft.com/winfx/2006/xaml/presentation" TargetType="Grid">
  <Setter Property="Background" Value="{ThemeResource ControlAltFillColorSecondaryBrush}"/>
  <Setter Property="BorderBrush" Value="{ThemeResource ControlStrokeColorDefaultBrush}"/>
  <Setter Property="BorderThickness" Value="1"/>
  <Setter Property="CornerRadius" Value="4"/>
</Style>)";

} // namespace

SegmentStrip::SegmentStrip(std::function<void(size_t)> onPress) : group(groupPanel()), _onPress(std::move(onPress)) {
  group.Style(mux::Markup::XamlReader::Load(kStripStyle).as<mux::Style>());
  group.Resources(themeResources(kStripColors));
  group.VerticalAlignment(mux::VerticalAlignment::Center);
  group.HorizontalAlignment(mux::HorizontalAlignment::Left);
  // One tab stop. The arrow keys move between the segments.
  group.TabFocusNavigation(mux::Input::KeyboardNavigationMode::Once);
  group.XYFocusKeyboardNavigation(mux::Input::XYFocusKeyboardNavigationMode::Enabled);
  _row.Orientation(controls::Orientation::Horizontal);
  group.Children().Append(_row);
}

void SegmentStrip::setSegments(const std::vector<SegmentedSegment>& segments, ControlSize size) {
  _segments = segments;
  _checked.clear();
  _unchecked.clear();
  buttons.clear();
  _row.Children().Clear();
  const auto metrics = metricsFor(size);
  for (size_t index = 0; index < segments.size(); ++index) {
    const auto& segment = segments[index];
    primitives::ToggleButton button;
    applyMetrics(button, metrics);
    // The strip's border is around the buttons.
    button.MinHeight(metrics.height - 2);
    button.Padding({metrics.padding, 0, metrics.padding, 0});
    button.CornerRadius({3, 3, 3, 3});
    if (segment.width && *segment.width > 0) button.Width(*segment.width);
    const auto label = segment.label.value_or("");
    button.Content(labelContent(label, segment.symbolName, metrics.fontSize, segment.tooltip.value_or(segment.id)));
    mux::Automation::AutomationProperties::SetName(button, renderer::toHString(label.empty() ? segment.tooltip.value_or(segment.id) : label));
    if (segment.tooltip) controls::ToolTipService::SetToolTip(button, winrt::box_value(renderer::toHString(*segment.tooltip)));
    const auto pressed = [this, index, selecting = _selecting](auto&&, auto&&) {
      if (!*selecting) _onPress(index);
    };
    _checked.push_back(button.Checked(winrt::auto_revoke, pressed));
    _unchecked.push_back(button.Unchecked(winrt::auto_revoke, pressed));
    buttons.push_back(button);
    _row.Children().Append(button);
  }
  setEnabled(_enabled);
}

void SegmentStrip::setEnabled(bool enabled) {
  _enabled = enabled;
  for (size_t index = 0; index < buttons.size(); ++index) buttons[index].IsEnabled(enabled && !_segments[index].disabled.value_or(false));
}

void SegmentStrip::setTint(const std::optional<double>& color) {
  overrideBrushes(group, {
      {{L"ToggleButtonBackgroundChecked"}, color},
      {{L"ToggleButtonBackgroundCheckedPointerOver"}, faded(color, 0.9)},
      {{L"ToggleButtonBackgroundCheckedPressed"}, faded(color, 0.8)},
      {{L"ToggleButtonForegroundChecked", L"ToggleButtonForegroundCheckedPointerOver", L"ToggleButtonForegroundCheckedPressed"}, textColorOn(color)},
  });
}

void SegmentStrip::select(const std::function<bool(size_t)>& selected) {
  *_selecting = true;
  for (size_t index = 0; index < buttons.size(); ++index) buttons[index].IsChecked(selected(index));
  *_selecting = false;
}

std::vector<double> SegmentStrip::selection() const {
  std::vector<double> indices;
  for (size_t index = 0; index < buttons.size(); ++index) {
    if (const auto checked = buttons[index].IsChecked(); checked && checked.Value()) indices.push_back(static_cast<double>(index));
  }
  return indices;
}

// ------------------------------------------------------------------------------------------- SegmentedControl
namespace {
struct SegmentedParts : ControlParts {
  explicit SegmentedParts(std::function<void(size_t)> onPress) : strip(std::move(onPress)) {
    content = strip.group;
  }
  SegmentStrip strip;
};
} // namespace

HybridDesktopSegmentedControl::HybridDesktopSegmentedControl() {
  _minWidth = 32;
  mount(std::make_shared<SegmentedParts>([owner = handlerOwner()](size_t index) {
    try {
      if (const auto self = owner->lock()) static_cast<HybridDesktopSegmentedControl&>(*self).press(index);
    } catch (...) {
      reportError();
    }
  }));
}

void HybridDesktopSegmentedControl::rebuild() {
  partsOf<SegmentedParts>(*this).strip.setSegments(_segments, _controlSize);
  showSelection();
  applyInteraction();
}

void HybridDesktopSegmentedControl::applyEnabled() {
  partsOf<SegmentedParts>(*this).strip.setEnabled(!_disabled);
}

void HybridDesktopSegmentedControl::applyControlSize() {
  rebuild();
}

void HybridDesktopSegmentedControl::applyTint() {
  partsOf<SegmentedParts>(*this).strip.setTint(_tintColor);
}

void HybridDesktopSegmentedControl::showSelection() {
  const auto one = indexFrom(_selectedIndex, _segments.size());
  partsOf<SegmentedParts>(*this).strip.select([&](size_t index) {
    switch (_trackingMode) {
      case SegmentedTrackingMode::SELECTONE: return one == index;
      case SegmentedTrackingMode::SELECTANY: return std::find(_selectedIndices.begin(), _selectedIndices.end(), static_cast<double>(index)) != _selectedIndices.end();
      case SegmentedTrackingMode::MOMENTARY: return false;
    }
    return false;
  });
}

void HybridDesktopSegmentedControl::press(size_t index) {
  if (index >= _segments.size()) return;
  const auto id = _segments[index].id;
  const auto selection = partsOf<SegmentedParts>(*this).strip.selection();
  propose(
      [&] {
        try {
          if (const auto listener = _onSelect) listener->callSync(static_cast<double>(index), id);
        } catch (...) {
          reportError();
        }
        if (_trackingMode != SegmentedTrackingMode::SELECTANY) return;
        if (const auto listener = _onSelectedIndicesChange) listener->callSync(selection);
      },
      [&] { showSelection(); });
}

void HybridDesktopSegmentedControl::setSegments(const std::vector<SegmentedSegment>& segments) {
  if (segments == _segments) return;
  _segments = segments;
  rebuild();
  contentSizeChanged();
}

void HybridDesktopSegmentedControl::setSelectedIndex(double selectedIndex) {
  valueSet();
  _selectedIndex = selectedIndex;
  showSelection();
}

void HybridDesktopSegmentedControl::setSelectedIndices(const std::vector<double>& selectedIndices) {
  valueSet();
  _selectedIndices = selectedIndices;
  showSelection();
}

void HybridDesktopSegmentedControl::setTrackingMode(SegmentedTrackingMode trackingMode) {
  _trackingMode = trackingMode;
  showSelection();
}

} // namespace margelo::nitro::desktop
