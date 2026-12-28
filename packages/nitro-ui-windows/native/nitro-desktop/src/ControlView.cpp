#include "Controls.hpp"
#include "SymbolGlyphs.hpp"
#include <NitroModules/WindowsUIThread.hpp>
#include <algorithm>
#include <cmath>
#include <limits>
#include <stdexcept>

namespace margelo::nitro::desktop {

ControlView::ControlView() : WinView(Kind::Control) {
  _owner->set(this);
  NLSetMeasureCallback(node(), this, &ControlView::measure);
}

ControlView::~ControlView() {
  _owner->clear();
}

void ControlView::mount(std::shared_ptr<ControlParts> parts) {
  native().surface.Children().Append(parts->content);
  // A control measured before it is in a window can want another size once its theme and fonts are known.
  parts->loaded = parts->content.Loaded(winrt::auto_revoke, handler(*this, [](ControlView& self, auto&&) {
    // Its template is there now.
    self.applyInteraction();
    self.contentSizeChanged();
  }));
  native().extension = std::move(parts);
}

void ControlView::contentReplaced() {
  auto& parts = partsOf<ControlParts>(*this);
  const auto children = native().surface.Children();
  children.Clear();
  children.Append(parts.content);
  parts.loaded = parts.content.Loaded(winrt::auto_revoke, handler(*this, [](ControlView& self, auto&&) {
    // Its template is there now.
    self.applyInteraction();
    self.contentSizeChanged();
  }));
  applyEnabled();
  applyTooltip();
  applyAccessibilityLabel();
  applyInteraction();
  contentSizeChanged();
}

void ControlView::contentSizeChanged() {
  // A constructor's changes come before the view has an owner, and before its first layout.
  if (!weak_from_this().expired()) invalidateLayout();
}

NLSize ControlView::measure(void* context, float width, NLConstraintMode widthMode, float height, NLConstraintMode heightMode) {
  auto& self = *static_cast<ControlView*>(context);
  constexpr float infinity = std::numeric_limits<float>::infinity();
  float wantedWidth = static_cast<float>(self._minWidth);
  float wantedHeight = static_cast<float>(self._minHeight);
  if (self._measuresContent && self.native().extension != nullptr) {
    const auto& content = partsOf<ControlParts>(self).content;
    content.Measure({widthMode == NLMeasureUndefined || !std::isfinite(width) ? infinity : width,
                     heightMode == NLMeasureUndefined || !std::isfinite(height) ? infinity : height});
    const auto desired = content.DesiredSize();
    wantedWidth = std::max(wantedWidth, std::ceil(desired.Width));
    wantedHeight = std::max(wantedHeight, std::ceil(desired.Height));
  }
  const auto fit = [](float wanted, float available, NLConstraintMode mode) {
    if (mode == NLMeasureExactly) return available;
    return mode == NLMeasureAtMost && std::isfinite(available) ? std::min(wanted, available) : wanted;
  };
  return NLSize{fit(wantedWidth, width, widthMode), fit(wantedHeight, height, heightMode)};
}

void ControlView::apply(const std::function<void()>& change) {
  ++_applying;
  try {
    change();
  } catch (...) {
    --_applying;
    throw;
  }
  --_applying;
}

void ControlView::propose(const std::function<void()>& send, const std::function<void()>& restore) {
  const auto expected = _generation;
  try {
    send();
  } catch (...) {
    reportError();
  }
  if (_generation == expected) restore();
}

void ControlView::proposeInEvent(const std::function<void()>& send, const std::function<void(ControlView&)>& show) {
  _reporting = true;
  propose(send, [] {});
  _reporting = false;
  windows::enqueueOnUIThread([owner = _owner, show] {
    try {
      if (const auto self = owner->lock()) show(*self);
    } catch (...) {
      reportError();
    }
  });
}

void ControlView::setIsUserInteractionEnabled(bool enabled) {
  WinView::setIsUserInteractionEnabled(enabled);
  applyInteraction();
}

namespace {

void skip(ControlParts& parts, const mux::DependencyObject& element) {
  if (const auto control = element.try_as<controls::Control>(); control && control.IsTabStop()) {
    control.IsTabStop(false);
    parts.skipped.push_back(winrt::make_weak(control));
  }
  if (const auto list = element.try_as<controls::ListView>()) {
    // Rows out of sight are not in the tree yet.
    for (const auto& item : list.Items()) {
      if (const auto row = item.try_as<mux::DependencyObject>()) skip(parts, row);
    }
    return;
  }
  const int32_t count = mux::Media::VisualTreeHelper::GetChildrenCount(element);
  for (int32_t index = 0; index < count; ++index) skip(parts, mux::Media::VisualTreeHelper::GetChild(element, index));
}

} // namespace

void ControlView::applyInteraction() {
  // Not just unclickable: the keyboard does not reach it either.
  auto& parts = partsOf<ControlParts>(*this);
  if (!getIsUserInteractionEnabled()) return skip(parts, parts.content);
  for (const auto& weak : std::exchange(parts.skipped, {})) {
    if (const auto control = weak.get()) control.IsTabStop(true);
  }
}

void ControlView::applyEnabled() {
  if (const auto control = partsOf<ControlParts>(*this).content.try_as<controls::Control>()) control.IsEnabled(!_disabled);
}

void ControlView::applyTooltip() {
  controls::ToolTipService::SetToolTip(partsOf<ControlParts>(*this).content,
                                       _tooltip && !_tooltip->empty() ? winrt::box_value(renderer::toHString(*_tooltip)) : nullptr);
}

void ControlView::applyAccessibilityLabel() {
  const auto& content = partsOf<ControlParts>(*this).content;
  if (_accessibilityLabel) mux::Automation::AutomationProperties::SetName(content, renderer::toHString(*_accessibilityLabel));
  else content.ClearValue(mux::Automation::AutomationProperties::NameProperty());
}

ControlMetrics metricsFor(ControlSize size) {
  switch (size) {
    case ControlSize::MINI: return {20, 11, 6};
    case ControlSize::SMALL: return {24, 12, 8};
    case ControlSize::REGULAR: return {32, 14, 11};
    case ControlSize::LARGE: return {40, 16, 14};
  }
  return {32, 14, 11};
}

void applyMetrics(const controls::Control& control, const ControlMetrics& metrics) {
  control.IsTextScaleFactorEnabled(false);
  control.MinHeight(metrics.height);
  control.FontSize(metrics.fontSize);
}

controls::TextBlock textBlock(const std::string& text, double fontSize) {
  controls::TextBlock block;
  // Points stay points, as in the renderer's labels.
  block.IsTextScaleFactorEnabled(false);
  block.Text(renderer::toHString(text));
  block.FontSize(fontSize);
  block.TextTrimming(mux::TextTrimming::CharacterEllipsis);
  block.VerticalAlignment(mux::VerticalAlignment::Center);
  return block;
}

controls::FontIcon symbolIcon(const std::optional<std::string>& symbolName, double size) {
  const wchar_t glyph = symbolName ? renderer::symbolGlyph(*symbolName) : 0;
  if (glyph == 0) return nullptr;
  controls::FontIcon icon;
  icon.IsTextScaleFactorEnabled(false);
  icon.Glyph(winrt::hstring(&glyph, 1));
  icon.FontSize(size);
  icon.VerticalAlignment(mux::VerticalAlignment::Center);
  return icon;
}

mux::FrameworkElement labelContent(const std::string& label, const std::optional<std::string>& symbolName, double fontSize, const std::string& fallback) {
  const auto icon = symbolIcon(symbolName, fontSize + 2);
  if (!icon) return textBlock(label.empty() ? fallback : label, fontSize);
  if (label.empty()) return icon;
  controls::StackPanel row;
  row.Orientation(controls::Orientation::Horizontal);
  row.Spacing(8);
  row.Children().Append(icon);
  row.Children().Append(textBlock(label, fontSize));
  return row;
}

void overrideBrushes(const mux::FrameworkElement& element, std::initializer_list<BrushOverride> overrides) {
  const auto resources = element.Resources();
  for (const auto& [keys, color] : overrides) {
    for (const auto* key : keys) {
      const auto boxed = winrt::box_value(winrt::hstring(key));
      if (color) resources.Insert(boxed, renderer::toBrush(*color));
      else resources.TryRemove(boxed);
    }
  }
  refreshThemeResources(element);
}

void refreshThemeResources(const mux::FrameworkElement& element) {
  const auto requested = element.RequestedTheme();
  element.RequestedTheme(element.ActualTheme() == mux::ElementTheme::Dark ? mux::ElementTheme::Light : mux::ElementTheme::Dark);
  element.RequestedTheme(requested);
}

namespace {

/** WinUI has the accent color's fills only as brushes: the user's accent color, lighter in dark mode and darker in light mode. */
std::optional<winrt::Windows::UI::Color> accentFill(const mux::ResourceDictionary& resources, std::wstring_view theme, std::wstring_view key) {
  const double opacity = key == L"AccentFillColorDefault" ? 1 : key == L"AccentFillColorSecondary" ? 0.9 : key == L"AccentFillColorTertiary" ? 0.8 : 0;
  if (opacity == 0) return std::nullopt;
  const auto name = theme == L"Light" ? L"SystemAccentColorDark1" : L"SystemAccentColorLight2";
  auto color = winrt::unbox_value<winrt::Windows::UI::Color>(resources.Lookup(winrt::box_value(name)));
  color.A = static_cast<uint8_t>(std::lround(color.A * opacity));
  return color;
}

/** One of WinUI's colors as it is in `theme`, whichever theme the app shows now. */
std::optional<winrt::Windows::UI::Color> themedColor(const mux::ResourceDictionary& resources, const winrt::hstring& theme, const winrt::hstring& key) {
  if (const auto themed = resources.ThemeDictionaries().TryLookup(winrt::box_value(theme)).try_as<mux::ResourceDictionary>()) {
    if (const auto found = themed.TryLookup(winrt::box_value(key)).try_as<winrt::Windows::UI::Color>()) return *found;
  }
  const auto merged = resources.MergedDictionaries();
  for (uint32_t index = merged.Size(); index > 0; --index) {
    if (const auto found = themedColor(merged.GetAt(index - 1), theme, key)) return found;
  }
  return std::nullopt;
}

} // namespace

namespace {

/** Resources with what `fill` puts in for dark and light mode. In high contrast the control keeps WinUI's own brushes. */
template <typename Fill>
mux::ResourceDictionary outsideHighContrast(Fill fill) {
  mux::ResourceDictionary result;
  for (const auto* theme : {L"Default", L"Light"}) {
    mux::ResourceDictionary themed;
    fill(themed, theme);
    result.ThemeDictionaries().Insert(winrt::box_value(winrt::hstring(theme)), themed);
  }
  result.ThemeDictionaries().Insert(winrt::box_value(L"HighContrast"), mux::ResourceDictionary());
  return result;
}

} // namespace

mux::ResourceDictionary themeResources(ThemeColors colors) {
  // Never look up a brush of the theme that is not on: WinUI makes it at that moment, in the colors of the theme that is
  // on, and keeps it for the whole app. StaticResource in XAML does the same. Colors are safe.
  const auto app = mux::Application::Current().Resources();
  return outsideHighContrast([&](const mux::ResourceDictionary& themed, const wchar_t* theme) {
    for (const auto& [brush, color] : colors) {
      const auto accent = accentFill(app, theme, color);
      const auto found = accent ? accent : themedColor(app, theme, color);
      if (!found) throw std::runtime_error("WinUI has no " + winrt::to_string(color));
      themed.Insert(winrt::box_value(winrt::hstring(brush)), mux::Media::SolidColorBrush(*found));
    }
  });
}

mux::ResourceDictionary colorResources(std::initializer_list<std::pair<const wchar_t*, double>> colors) {
  return outsideHighContrast([&](const mux::ResourceDictionary& themed, const wchar_t*) {
    for (const auto& [brush, color] : colors) themed.Insert(winrt::box_value(winrt::hstring(brush)), renderer::toBrush(color));
  });
}

ThemeColors subtleButton() {
  static constexpr std::pair<const wchar_t*, const wchar_t*> colors[] = {
      {L"ButtonBackground", L"SubtleFillColorTransparent"},
      {L"ButtonBackgroundPointerOver", L"SubtleFillColorSecondary"},
      {L"ButtonBackgroundPressed", L"SubtleFillColorTertiary"},
      {L"ButtonBackgroundDisabled", L"SubtleFillColorTransparent"},
      {L"ButtonBorderBrush", L"SubtleFillColorTransparent"},
      {L"ButtonBorderBrushPointerOver", L"SubtleFillColorTransparent"},
      {L"ButtonBorderBrushPressed", L"SubtleFillColorTransparent"},
      {L"ButtonBorderBrushDisabled", L"SubtleFillColorTransparent"},
      {L"ToggleButtonBackground", L"SubtleFillColorTransparent"},
      {L"ToggleButtonBackgroundPointerOver", L"SubtleFillColorSecondary"},
      {L"ToggleButtonBackgroundPressed", L"SubtleFillColorTertiary"},
      {L"ToggleButtonBackgroundDisabled", L"SubtleFillColorTransparent"},
      {L"ToggleButtonBorderBrush", L"SubtleFillColorTransparent"},
      {L"ToggleButtonBorderBrushPointerOver", L"SubtleFillColorTransparent"},
      {L"ToggleButtonBorderBrushPressed", L"SubtleFillColorTransparent"},
      {L"ToggleButtonBorderBrushDisabled", L"SubtleFillColorTransparent"},
  };
  return colors;
}

ThemeColors accentButton() {
  static constexpr std::pair<const wchar_t*, const wchar_t*> colors[] = {
      {L"ButtonBackground", L"AccentFillColorDefault"},
      {L"ButtonBackgroundPointerOver", L"AccentFillColorSecondary"},
      {L"ButtonBackgroundPressed", L"AccentFillColorTertiary"},
      {L"ButtonForeground", L"TextOnAccentFillColorPrimary"},
      {L"ButtonForegroundPointerOver", L"TextOnAccentFillColorPrimary"},
      {L"ButtonForegroundPressed", L"TextOnAccentFillColorSecondary"},
  };
  return colors;
}

std::optional<double> faded(const std::optional<double>& color, double opacity) {
  if (!color) return std::nullopt;
  const auto packed = static_cast<uint32_t>(static_cast<uint64_t>(*color));
  return static_cast<double>((packed & 0xffffff00u) | static_cast<uint32_t>((packed & 0xffu) * opacity));
}

std::optional<double> textColorOn(const std::optional<double>& color) {
  if (!color) return std::nullopt;
  const auto packed = static_cast<uint32_t>(static_cast<uint64_t>(*color));
  const double luma = 0.299 * (packed >> 24) + 0.587 * ((packed >> 16) & 0xff) + 0.114 * ((packed >> 8) & 0xff);
  return static_cast<double>(luma > 160 ? 0x000000ffu : 0xffffffffu);
}

mux::Style themeStyle(const wchar_t* targetType, std::initializer_list<std::pair<const wchar_t*, const wchar_t*>> brushes) {
  std::wstring xaml = std::wstring(L"<Style xmlns=\"http://schemas.microsoft.com/winfx/2006/xaml/presentation\" TargetType=\"") + targetType + L"\">";
  for (const auto& [property, brush] : brushes) {
    xaml += std::wstring(L"<Setter Property=\"") + property + L"\" Value=\"{ThemeResource " + brush + L"}\"/>";
  }
  return mux::Markup::XamlReader::Load(xaml + L"</Style>").as<mux::Style>();
}

mux::DependencyObject templatePart(const mux::DependencyObject& parent, std::wstring_view name) {
  const int32_t count = mux::Media::VisualTreeHelper::GetChildrenCount(parent);
  for (int32_t index = 0; index < count; ++index) {
    const auto child = mux::Media::VisualTreeHelper::GetChild(parent, index);
    if (const auto element = child.try_as<mux::FrameworkElement>(); element && element.Name() == name) return child;
    if (const auto found = templatePart(child, name)) return found;
  }
  return nullptr;
}

std::optional<size_t> indexFrom(double value, size_t count) {
  if (!(value >= 0) || value >= static_cast<double>(count)) return std::nullopt;
  return static_cast<size_t>(value);
}

namespace {

struct RangeProvider : winrt::implements<RangeProvider, mux::Automation::Provider::IRangeValueProvider> {
  explicit RangeProvider(RangeSource source) : source(std::move(source)) {}
  double Value() const {
    return source.value();
  }
  double Minimum() const {
    return source.min();
  }
  double Maximum() const {
    return source.max();
  }
  double SmallChange() const {
    return source.smallChange();
  }
  double LargeChange() const {
    return source.largeChange();
  }
  bool IsReadOnly() const {
    return !source.isEnabled();
  }
  void SetValue(double value) const {
    if (!source.isEnabled()) throw winrt::hresult_error(kElementNotEnabled);
    if (!(value >= source.min() && value <= source.max())) throw winrt::hresult_invalid_argument();
    source.set(value);
  }
  const RangeSource source;
};

struct GroupPeer : peers::FrameworkElementAutomationPeerT<GroupPeer> {
  using Base = peers::FrameworkElementAutomationPeerT<GroupPeer>;
  GroupPeer(const controls::Grid& panel, std::optional<RangeSource> range) : Base(panel), range(std::move(range)) {}
  peers::AutomationControlType GetAutomationControlTypeCore() const {
    return range ? peers::AutomationControlType::Spinner : peers::AutomationControlType::Group;
  }
  winrt::Windows::Foundation::IInspectable GetPatternCore(peers::PatternInterface const& pattern) {
    if (range && pattern == peers::PatternInterface::RangeValue) return rangeProvider(*range);
    return Base::GetPatternCore(pattern);
  }
  const std::optional<RangeSource> range;
};

struct GroupPanel : controls::GridT<GroupPanel> {
  explicit GroupPanel(std::optional<RangeSource> range) : range(std::move(range)) {}
  peers::AutomationPeer OnCreateAutomationPeer() {
    return winrt::make<GroupPeer>(*this, range);
  }
  const std::optional<RangeSource> range;
};

} // namespace

mux::Automation::Provider::IRangeValueProvider rangeProvider(RangeSource source) {
  return winrt::make<RangeProvider>(std::move(source));
}

controls::Grid groupPanel(std::optional<RangeSource> range) {
  return winrt::make<GroupPanel>(std::move(range));
}

} // namespace margelo::nitro::desktop
