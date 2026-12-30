#include "OptionMenu.hpp"
#include "SymbolGlyphs.hpp"
#include <NitroDesktop/HybridDesktopPopUpButton.hpp>
#include <algorithm>
#include <cmath>
#include <limits>
#include <string>

namespace margelo::nitro::desktop {

void fillOptionMenu(const controls::MenuFlyout& menu, const std::vector<SelectOption>& options, const std::optional<std::string>& selectedId,
                    const std::function<void(size_t)>& choose) {
  const auto items = menu.Items();
  items.Clear();
  for (size_t index = 0; index < options.size(); ++index) {
    const auto& option = options[index];
    if (option.isSeparator.value_or(false)) {
      items.Append(controls::MenuFlyoutSeparator());
      continue;
    }
    controls::MenuFlyoutItem item;
    const bool selected = selectedId == option.id;
    item.Text(renderer::toHString(option.label));
    item.IsEnabled(!option.disabled.value_or(false));
    if (selected) item.Icon(controls::SymbolIcon(controls::Symbol::Accept));
    else if (const auto icon = symbolIcon(option.symbolName, 16)) item.Icon(icon);
    // JS owns the selection: a ToggleMenuFlyoutItem would change its own check mark.
    mux::Automation::AutomationProperties::SetItemStatus(item, selected ? L"Checked" : L"");
    item.Click([choose, index](auto&&, auto&&) {
      try {
        choose(index);
      } catch (...) {
        reportError();
      }
    });
    items.Append(item);
  }
}

namespace {
struct PopUpParts : ControlParts {
  /** Without `pullsDown`. */
  controls::ComboBox combo{nullptr};
  controls::MenuFlyout menu{nullptr};
  primitives::Selector::SelectionChanged_revoker changed;
};

/**
 Draws a list item whose content is its label. The content is never an element: WinUI moves the selected item's element
 into the closed ComboBox, and loses it when it measures the ComboBox before that is in the window, as in a scroll view.
 */
mux::DataTemplate optionTemplate(const std::optional<std::string>& symbolName, double fontSize) {
  // Points stay points, as in `textBlock`.
  const auto look = [](double size) {
    return L" FontSize=\"" + std::to_wstring(std::lround(size)) + L"\" IsTextScaleFactorEnabled=\"False\" VerticalAlignment=\"Center\"/>";
  };
  const wchar_t glyph = symbolName ? renderer::symbolGlyph(*symbolName) : 0;
  const auto icon = glyph == 0 ? std::wstring() : std::wstring(L"<FontIcon Margin=\"0,0,8,0\" Glyph=\"") + glyph + L"\"" + look(fontSize + 2);
  // A Grid: unlike a StackPanel it bounds the label's width, so a label too long for the ComboBox ends in "…".
  const auto xaml = L"<DataTemplate xmlns=\"http://schemas.microsoft.com/winfx/2006/xaml/presentation\"><Grid>"
                    L"<Grid.ColumnDefinitions><ColumnDefinition Width=\"Auto\"/><ColumnDefinition/></Grid.ColumnDefinitions>" + icon +
                    L"<TextBlock Grid.Column=\"1\" Text=\"{Binding}\" TextTrimming=\"CharacterEllipsis\"" + look(fontSize) + L"</Grid></DataTemplate>";
  return mux::Markup::XamlReader::Load(xaml).as<mux::DataTemplate>();
}
} // namespace

HybridDesktopPopUpButton::HybridDesktopPopUpButton() {
  auto parts = std::make_shared<PopUpParts>();
  parts->content = controls::ComboBox();
  mount(parts);
  rebuild();
}

void HybridDesktopPopUpButton::rebuild() {
  auto& parts = partsOf<PopUpParts>(*this);
  parts.changed.revoke();
  if (_pullsDown) {
    controls::DropDownButton button;
    parts.combo = nullptr;
    parts.menu = controls::MenuFlyout();
    button.Flyout(parts.menu);
    parts.content = button;
  } else {
    parts.menu = nullptr;
    parts.combo = controls::ComboBox();
    parts.combo.MinWidth(0);
    parts.changed = parts.combo.SelectionChanged(winrt::auto_revoke, userHandler(*this, [](HybridDesktopPopUpButton& self, auto&&) {
      if (const auto index = indexFrom(partsOf<PopUpParts>(self).combo.SelectedIndex(), self._options.size())) self.choose(*index);
      else self.showSelection();
    }));
    parts.content = parts.combo;
  }
  parts.content.HorizontalAlignment(mux::HorizontalAlignment::Stretch);
  parts.content.VerticalAlignment(mux::VerticalAlignment::Center);
  fill();
  applyTint();
  contentReplaced();
}

void HybridDesktopPopUpButton::fill() {
  auto& parts = partsOf<PopUpParts>(*this);
  const auto metrics = metricsFor(_controlSize);
  applyMetrics(parts.content.as<controls::Control>(), metrics);
  _minWidth = 0;
  if (_pullsDown) {
    const auto button = parts.content.as<controls::DropDownButton>();
    button.Padding({metrics.padding, 0, metrics.padding, 0});
    button.Content(textBlock(_placeholder.value_or("Actions"), metrics.fontSize));
    showSelection();
    return;
  }
  parts.combo.Padding({metrics.padding + 1, 0, 0, 0});
  parts.combo.PlaceholderText(renderer::toHString(_placeholder.value_or("")));
  // Wide enough for every option, so that choosing one moves nothing around it.
  double widest = 0;
  const auto measured = [&](const mux::FrameworkElement& content) {
    content.Measure({std::numeric_limits<float>::infinity(), std::numeric_limits<float>::infinity()});
    widest = std::max(widest, static_cast<double>(content.DesiredSize().Width));
  };
  measured(textBlock(_placeholder.value_or(""), metrics.fontSize));
  apply([&] {
    const auto items = parts.combo.Items();
    items.Clear();
    for (const auto& option : _options) {
      controls::ComboBoxItem item;
      item.IsTextScaleFactorEnabled(false);
      if (option.isSeparator.value_or(false)) {
        controls::Border line;
        line.Height(1);
        line.HorizontalAlignment(mux::HorizontalAlignment::Stretch);
        line.Style(themeStyle(L"Border", {{L"Background", L"DividerStrokeColorDefaultBrush"}}));
        item.Content(line);
        item.IsEnabled(false);
        item.MinHeight(0);
        item.Padding({0, 0, 0, 0});
        item.Margin({0, 2, 0, 2});
        item.HorizontalContentAlignment(mux::HorizontalAlignment::Stretch);
        mux::Automation::AutomationProperties::SetAccessibilityView(item, mux::Automation::Peers::AccessibilityView::Raw);
      } else {
        measured(labelContent(option.label, option.symbolName, metrics.fontSize));
        item.Content(winrt::box_value(renderer::toHString(option.label)));
        item.ContentTemplate(optionTemplate(option.symbolName, metrics.fontSize));
        item.IsEnabled(!option.disabled.value_or(false));
        mux::Automation::AutomationProperties::SetName(item, renderer::toHString(option.label));
      }
      items.Append(item);
    }
  });
  // The arrow's column is 38 points wide.
  _minWidth = std::ceil(widest + metrics.padding + 1 + 38 + 2);
  showSelection();
}

void HybridDesktopPopUpButton::showSelection() {
  auto& parts = partsOf<PopUpParts>(*this);
  if (_pullsDown) {
    fillOptionMenu(parts.menu, _options, _selectedId, [owner = handlerOwner()](size_t index) {
      if (const auto self = owner->lock()) static_cast<HybridDesktopPopUpButton&>(*self).choose(index);
    });
    return;
  }
  const auto selected = std::find_if(_options.begin(), _options.end(), [&](const auto& option) { return !option.isSeparator.value_or(false) && _selectedId == option.id; });
  apply([&] { parts.combo.SelectedIndex(selected == _options.end() ? -1 : static_cast<int32_t>(selected - _options.begin())); });
}

void HybridDesktopPopUpButton::choose(size_t index) {
  if (index >= _options.size()) return;
  const auto id = _options[index].id;
  propose([&] { if (const auto listener = _onSelect) listener->callSync(id, static_cast<double>(index)); }, [&] { showSelection(); });
}

void HybridDesktopPopUpButton::applyControlSize() {
  fill();
}

void HybridDesktopPopUpButton::applyTint() {
  const auto text = textColorOn(_tintColor);
  overrideBrushes(partsOf<PopUpParts>(*this).content, {
      {{L"ComboBoxBackground", L"ButtonBackground"}, _tintColor},
      {{L"ComboBoxBackgroundPointerOver", L"ButtonBackgroundPointerOver"}, faded(_tintColor, 0.9)},
      {{L"ComboBoxBackgroundPressed", L"ButtonBackgroundPressed"}, faded(_tintColor, 0.8)},
      {{L"ComboBoxForeground", L"ComboBoxForegroundPointerOver", L"ComboBoxForegroundPressed", L"ComboBoxDropDownGlyphForeground",
        L"ButtonForeground", L"ButtonForegroundPointerOver", L"ButtonForegroundPressed"}, text},
  });
}

void HybridDesktopPopUpButton::applyAccessibilityLabel() {
  const auto& content = partsOf<PopUpParts>(*this).content;
  const auto name = _accessibilityLabel ? _accessibilityLabel : _pullsDown ? std::optional(_placeholder.value_or("Actions")) : std::nullopt;
  if (name) mux::Automation::AutomationProperties::SetName(content, renderer::toHString(*name));
  else content.ClearValue(mux::Automation::AutomationProperties::NameProperty());
}

void HybridDesktopPopUpButton::setOptions(const std::vector<SelectOption>& options) {
  // A render passes a new array with the same options. Filling the list again would close it.
  if (options == _options) return;
  _options = options;
  fill();
  contentSizeChanged();
}

void HybridDesktopPopUpButton::setSelectedId(const std::optional<std::string>& selectedId) {
  valueSet();
  _selectedId = selectedId;
  showSelection();
}

void HybridDesktopPopUpButton::setPlaceholder(const std::optional<std::string>& placeholder) {
  if (placeholder == _placeholder) return;
  _placeholder = placeholder;
  fill();
  applyAccessibilityLabel();
  contentSizeChanged();
}

void HybridDesktopPopUpButton::setPullsDown(bool pullsDown) {
  if (pullsDown == _pullsDown) return;
  _pullsDown = pullsDown;
  rebuild();
}

} // namespace margelo::nitro::desktop
