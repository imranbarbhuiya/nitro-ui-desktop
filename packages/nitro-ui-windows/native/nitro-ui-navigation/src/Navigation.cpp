#include "ImagePixels.hpp"
#include "NativeElement.hpp"
#include "SheetHost.hpp"
#include <NitroUIErrors/UncaughtErrorReporter.hpp>
#include <NitroModules/WindowsUIThread.hpp>
#include <NitroUINavigation/HybridNavigationScreen.hpp>
#include <NitroUINavigation/HybridNavigationSplit.hpp>
#include <NitroUINavigation/HybridNavigationStack.hpp>
#include <NitroUINavigation/HybridNavigationTabs.hpp>
#include <NitroUIRenderer/HybridImageLoaderSpec.hpp>
#include <NitroUIRenderer/HybridImageView.hpp>
#include <NitroUIRenderer/HandlerOwner.hpp>
#include <algorithm>
#include <array>
#include <cmath>
#include <cstring>
#include <optional>

namespace margelo::nitro::navigation {

namespace mux = winrt::Microsoft::UI::Xaml;
namespace controls = mux::Controls;
using renderer::SheetHost;
using renderer::WinView;

// ------------------------------------------------------------------------------------------- Screen
std::vector<std::shared_ptr<HybridNavigationScreen>> screensIn(const WinView& navigator) {
  std::vector<std::shared_ptr<HybridNavigationScreen>> result;
  for (const auto& child : navigator.children()) {
    if (auto screen = std::dynamic_pointer_cast<HybridNavigationScreen>(child)) {
      result.push_back(screen);
    }
  }
  return result;
}

HybridNavigationScreen::HybridNavigationScreen() : WinView(Kind::Container), _viewController(std::make_shared<renderer::HybridViewController>()) {
  // Like a UIKit screen's systemBackground: the content behind a screen follows the light or dark theme.
  setUsesSystemBackground(true);
}

const std::shared_ptr<renderer::HybridViewController>& HybridNavigationScreen::controller() {
  // Not in the constructor: the screen has no shared owner yet there.
  if (!_controllerLinked) {
    _controllerLinked = true;
    _viewController->setShownAs(sharedView());
  }
  return _viewController;
}

void HybridNavigationScreen::setShown(bool shown) {
  const auto element = _native->element;
  const bool appears = shown && element.Visibility() == mux::Visibility::Collapsed;
  element.Visibility(shown ? mux::Visibility::Visible : mux::Visibility::Collapsed);
  if (appears) {
    renderer::HybridImageView::retryFailed(*this);
  }
}

void HybridNavigationScreen::setTitle(const std::optional<std::string>& title) {
  if (_title == title) {
    return;
  }
  _title = title;
  metadataChanged();
}

void HybridNavigationScreen::setTabBarImage(const std::optional<TabBarImage>& image) {
  _tabBarImage = image;
  const auto request = ++_tabIconRequest;
  if (!image.has_value()) {
    if (_tabIcon.has_value()) {
      _tabIcon.reset();
      metadataChanged();
    }
    return;
  }
  if (const auto* decoded = std::get_if<std::shared_ptr<renderer::HybridImageSpec>>(&*image)) {
    const auto windowsImage = renderer::HybridImage::from(*decoded);
    _tabIcon = TabIcon{windowsImage->pixels(), windowsImage->scale()};
    metadataChanged();
    return;
  }
  // A loader: the icon it had stays until its image has loaded, as on iOS.
  const auto& loader = std::get<std::shared_ptr<renderer::HybridImageLoaderSpec>>(*image);
  std::weak_ptr<WinView> weak = sharedView();
  auto loaded = loader->loadImage();
  loaded.addOnResolvedListener([weak, request](const std::shared_ptr<renderer::HybridImageSpec>& result) {
    windows::enqueueOnUIThread([weak, request, result] {
      try {
        auto screen = std::dynamic_pointer_cast<HybridNavigationScreen>(weak.lock());
        if (screen == nullptr || screen->_tabIconRequest != request) {
          return;
        }
        const auto windowsImage = renderer::HybridImage::from(result);
        screen->_tabIcon = TabIcon{windowsImage->pixels(), windowsImage->scale()};
        screen->metadataChanged();
      } catch (...) {
        nitroui::UncaughtErrorReporter::report(ErrorSource::UICallback, std::current_exception());
      }
    });
  });
  loaded.addOnRejectedListener([](const std::exception_ptr& error) {
    windows::enqueueOnUIThread([error] { nitroui::UncaughtErrorReporter::report(ErrorSource::UICallback, error); });
  });
}

void HybridNavigationScreen::setTabBarBadge(const std::optional<std::string>& badge) {
  if (_tabBarBadge == badge) {
    return;
  }
  _tabBarBadge = badge;
  metadataChanged();
}

std::string HybridNavigationScreen::tabLabel() const {
  const std::string title = _title.value_or("");
  if (!_tabBarBadge.has_value() || _tabBarBadge->empty()) {
    return title;
  }
  return title.empty() ? *_tabBarBadge : title + " (" + *_tabBarBadge + ")";
}

void HybridNavigationScreen::setHeaderShown(bool headerShown) {
  if (_headerShown != headerShown) {
    _headerShown = headerShown;
    metadataChanged();
  }
}

void HybridNavigationScreen::setPresentation(ScreenPresentation presentation) {
  if (_presentation != presentation) {
    _presentation = presentation;
    metadataChanged();
  }
}

void HybridNavigationScreen::setHeaderTintColor(const std::optional<double>& color) {
  if (_headerTintColor != color) {
    _headerTintColor = color;
    metadataChanged();
  }
}

void HybridNavigationScreen::setSheetAllowedDetents(const std::optional<std::vector<double>>& detents) {
  _sheetAllowedDetents = detents;
  metadataChanged();
}

void HybridNavigationScreen::setSheetInitialDetentIndex(const std::optional<double>& index) {
  _sheetInitialDetentIndex = index;
  metadataChanged();
}

void HybridNavigationScreen::setSheetGrabberVisible(const std::optional<bool>& visible) {
  _sheetGrabberVisible = visible;
  metadataChanged();
}

void HybridNavigationScreen::setSheetCornerRadius(const std::optional<double>& radius) {
  _sheetCornerRadius = radius;
  metadataChanged();
}

std::optional<double> HybridNavigationScreen::sheetDetent() const {
  if (!_sheetAllowedDetents.has_value() || _sheetAllowedDetents->empty()) {
    return std::nullopt;
  }
  const auto& detents = *_sheetAllowedDetents;
  // As iOS: an index into the detents, or -1 for the highest; the lowest by default and for an index out of range.
  const double index = _sheetInitialDetentIndex.value_or(0);
  if (index == -1) {
    return detents.back();
  }
  if (!(index >= 0 && index < static_cast<double>(detents.size()))) {
    return detents.front();
  }
  return detents[static_cast<size_t>(index)];
}

std::vector<double> HybridNavigationScreen::sheetDetents() const {
  std::vector<double> detents;
  if (_sheetAllowedDetents.has_value()) {
    for (const double detent : *_sheetAllowedDetents) {
      if (std::isfinite(detent) && detent > 0) {
        detents.push_back(std::min(detent, 1.0));
      }
    }
  }
  std::sort(detents.begin(), detents.end());
  detents.erase(std::unique(detents.begin(), detents.end()), detents.end());
  return detents;
}

void HybridNavigationScreen::metadataChanged() {
  const auto parent = parentView();
  if (auto tabs = std::dynamic_pointer_cast<HybridNavigationTabs>(parent)) {
    tabs->screenMetadataChanged();
  } else if (auto stack = std::dynamic_pointer_cast<HybridNavigationStack>(parent)) {
    stack->screenMetadataChanged();
  } else if (auto split = std::dynamic_pointer_cast<HybridNavigationSplit>(parent)) {
    split->screenMetadataChanged();
  }
}

// ------------------------------------------------------------------------------------------- Tabs
namespace {

/** The tab bar and its handlers, released with the view's XAML on the UI thread. */
struct TabsNative {
  controls::Grid outer{nullptr};
  /** Behind the bar, for `tabBarBackgroundColor`. */
  controls::Border background{nullptr};
  controls::SelectorBar bar{nullptr};
  controls::SelectorBar::SelectionChanged_revoker selectionChanged;
  mux::FrameworkElement::SizeChanged_revoker contentSizeChanged;
  /** The pixels each item's icon shows (null for none), so an item gets a new icon only when its image changed. */
  std::vector<const void*> iconShown;
  /** Whether each item's icon is drawn in the theme's text color. */
  std::vector<bool> iconTinted;
  std::vector<winrt::Windows::UI::Color> iconColor;
  /** Each item's title color under the pointer, when the app sets tint colors: WinUI has one for both selection states. */
  std::vector<mux::Media::SolidColorBrush> hover;
  /** Whether the items have colors of the app's: high contrast shows the system's. */
  bool colored = false;
  /** The item that was selected when the pointer or a key pressed it. */
  winrt::weak_ref<controls::SelectorBarItem> pressedWhileSelected;
  /** Cleared by `~HybridNavigationTabs` (any thread), so handlers stop reaching the view. */
  renderer::HandlerOwner<HybridNavigationTabs> owner;
};

TabsNative& tabsNative(renderer::NativeElement& native) {
  return *std::static_pointer_cast<TabsNative>(native.extension);
}

/** At most this many points a side, as a tab item's icon: Windows' icon size in tab bars, which keeps the bar's height. */
constexpr double kTabIconSize = 16;

/**
 Whether an image is template-style: one color (whatever it is) with its shape in its alpha, as iOS draws a tab image
 in the tab's color. Its pixels that are at least an eighth opaque, unpremultiplied, are all within 32 of each other in
 every channel. Premultiplied BGRA.
 */
bool oneColor(const renderer::images::Pixels& pixels) {
  std::optional<std::array<int, 3>> first;
  for (size_t at = 0; at + 3 < pixels.data.size(); at += 4) {
    const int alpha = pixels.data[at + 3];
    if (alpha < 32) {
      continue;
    }
    const std::array<int, 3> color{pixels.data[at] * 255 / alpha, pixels.data[at + 1] * 255 / alpha, pixels.data[at + 2] * 255 / alpha};
    if (!first.has_value()) {
      first = color;
    } else if (std::abs(color[0] - (*first)[0]) > 32 || std::abs(color[1] - (*first)[1]) > 32 || std::abs(color[2] - (*first)[2]) > 32) {
      return false;
    }
  }
  return first.has_value();
}

/** `key`'s Color in `dictionary`'s theme dictionary `theme`, or in a dictionary merged into it (WinUI's XamlControlsResources). */
std::optional<winrt::Windows::UI::Color> themeColor(const mux::ResourceDictionary& dictionary, const winrt::hstring& theme, const winrt::hstring& key, int depth = 0) {
  if (dictionary == nullptr || depth > 8) {
    return std::nullopt;
  }
  const auto themes = dictionary.ThemeDictionaries();
  if (const auto found = themes.TryLookup(winrt::box_value(theme)).try_as<mux::ResourceDictionary>()) {
    if (const auto value = found.TryLookup(winrt::box_value(key))) {
      if (const auto color = value.try_as<winrt::Windows::UI::Color>()) {
        return *color;
      }
      if (const auto brush = value.try_as<mux::Media::SolidColorBrush>()) {
        return brush.Color();
      }
    }
  }
  for (const auto& merged : dictionary.MergedDictionaries()) {
    if (const auto color = themeColor(merged, theme, key, depth + 1)) {
      return color;
    }
  }
  return std::nullopt;
}

/** Whether the user picked a high contrast theme, whose colors win over the app's. */
bool highContrast() {
  try {
    return winrt::Windows::UI::ViewManagement::AccessibilitySettings().HighContrast();
  } catch (const winrt::hresult_error&) {
    return false;
  }
}

/**
 The color a tab's title is drawn in: the theme's TextFillColorPrimary (in high contrast, which it maps to the system's
 window text color), as `element` is themed; WinUI's values if the app's resources do not have it.
 */
winrt::Windows::UI::Color tabTextColor(const mux::FrameworkElement& element, bool* fromTheme = nullptr) {
  const bool dark = element != nullptr ? element.ActualTheme() == mux::ElementTheme::Dark : renderer::WinContext::isDark();
  const bool contrast = highContrast();
  try {
    // The app's resources resolve the theme's own value (high contrast's too) when their theme is the bar's.
    const auto resources = mux::Application::Current().Resources();
    const bool appDark = mux::Application::Current().RequestedTheme() == mux::ApplicationTheme::Dark;
    if (contrast || appDark == dark) {
      if (const auto brush = resources.TryLookup(winrt::box_value(L"TextFillColorPrimaryBrush")).try_as<mux::Media::SolidColorBrush>()) {
        if (fromTheme != nullptr) {
          *fromTheme = true;
        }
        return brush.Color();
      }
    }
    const winrt::hstring theme = contrast ? L"HighContrast" : dark ? L"Dark" : L"Light";
    if (const auto color = themeColor(resources, theme, L"TextFillColorPrimary")) {
      if (fromTheme != nullptr) {
        *fromTheme = true;
      }
      return *color;
    }
  } catch (const winrt::hresult_error&) {
  }
  return dark ? winrt::Windows::UI::Color{0xFF, 0xFF, 0xFF, 0xFF} : winrt::Windows::UI::Color{0xE4, 0x00, 0x00, 0x00};
}

/**
 A tab item's icon at its size in points, made smaller to fit `kTabIconSize`: a one-color (template-style) image in the
 theme's text color (WinUI's TextFillColorPrimary), as iOS tints a template image with the tab's color; any other in its
 own colors.
 */
controls::IconElement tabIconElement(const HybridNavigationScreen::TabIcon& icon, std::optional<winrt::Windows::UI::Color> tint) {
  namespace imaging = mux::Media::Imaging;
  const auto& pixels = *icon.pixels;
  imaging::WriteableBitmap bitmap(static_cast<int32_t>(pixels.width), static_cast<int32_t>(pixels.height));
  auto buffer = bitmap.PixelBuffer();
  if (buffer.Length() < pixels.data.size()) {
    throw std::runtime_error("The bitmap for the tab icon is smaller than the image.");
  }
  std::memcpy(buffer.data(), pixels.data.data(), pixels.data.size());
  if (tint.has_value()) {
    // Its alpha kept, in the text color (and its alpha), premultiplied; the bitmap is BGRA.
    auto* out = buffer.data();
    for (size_t at = 0; at + 3 < pixels.data.size(); at += 4) {
      const int alpha = pixels.data[at + 3] * tint->A / 255;
      out[at] = static_cast<uint8_t>(tint->B * alpha / 255);
      out[at + 1] = static_cast<uint8_t>(tint->G * alpha / 255);
      out[at + 2] = static_cast<uint8_t>(tint->R * alpha / 255);
      out[at + 3] = static_cast<uint8_t>(alpha);
    }
  }
  bitmap.Invalidate();
  controls::ImageIcon element;
  element.Source(bitmap);
  const double width = pixels.width / icon.scale;
  const double height = pixels.height / icon.scale;
  const double fit = std::min(1.0, kTabIconSize / std::max({width, height, 1.0}));
  element.Width(width * fit);
  element.Height(height * fit);
  return element;
}

} // namespace

/** What each tab item needs of XAML, out of the header (which generated code includes without WinRT). */
struct TabItems {
  static bool colored(const HybridNavigationTabs& tabs) {
    return !highContrast() && (tabs._activeTintColor.has_value() || tabs._inactiveTintColor.has_value() || tabs._activeIndicatorColor.has_value());
  }

  /** Gives the item the app's colors. Returns the brush of its title under the pointer, or null without tint colors. */
  static mux::Media::SolidColorBrush style(const HybridNavigationTabs& tabs, const TabsNative& state, const controls::SelectorBarItem& item) {
    if (highContrast()) {
      return nullptr;
    }
    auto resources = item.Resources();
    if (tabs._activeIndicatorColor.has_value()) {
      resources.Insert(winrt::box_value(L"SelectorBarItemPillFill"), renderer::toBrush(*tabs._activeIndicatorColor));
    }
    if (!tabs._activeTintColor.has_value() && !tabs._inactiveTintColor.has_value()) {
      return nullptr;
    }
    const auto text = tabTextColor(state.bar);
    const auto brush = [&text](const std::optional<double>& color) {
      return color.has_value() ? renderer::toBrush(*color) : mux::Media::SolidColorBrush(text);
    };
    const mux::Media::SolidColorBrush hover(text);
    resources.Insert(winrt::box_value(L"SelectorBarItemForeground"), brush(tabs._inactiveTintColor));
    resources.Insert(winrt::box_value(L"SelectorBarItemForegroundSelected"), brush(tabs._activeTintColor));
    resources.Insert(winrt::box_value(L"SelectorBarItemForegroundPointerOver"), hover);
    resources.Insert(winrt::box_value(L"SelectorBarItemForegroundPressed"), hover);
    // The style's own setter found the theme's color before the item had these.
    item.Foreground(brush(tabs._inactiveTintColor));
    return hover;
  }

  static void watchPresses(TabsNative* raw, const controls::SelectorBarItem& item) {
    // The bar selects on the press or the release, and both are over by Tapped: whether the tab was selected before is
    // noted at the press. handledEventsToo, as the item handles its presses.
    item.AddHandler(mux::UIElement::PointerPressedEvent(),
                    winrt::box_value(mux::Input::PointerEventHandler([raw](winrt::Windows::Foundation::IInspectable const& sender, auto&&) {
                      const auto pressed = sender.try_as<controls::SelectorBarItem>();
                      raw->pressedWhileSelected = raw->bar.SelectedItem() == pressed ? winrt::make_weak(pressed) : nullptr;
                    })),
                    true);
    item.AddHandler(mux::UIElement::TappedEvent(),
                    winrt::box_value(mux::Input::TappedEventHandler([raw](winrt::Windows::Foundation::IInspectable const& sender, auto&&) {
                      const auto pressed = std::exchange(raw->pressedWhileSelected, nullptr).get();
                      if (auto self = raw->owner.lock(); self != nullptr && pressed != nullptr && pressed == sender) {
                        pressAgain(*self, *raw, sender);
                      }
                    })),
                    true);
    // The bar selects an item before the item's KeyDown gets here, so a key's press is noted on its way down.
    item.AddHandler(mux::UIElement::PreviewKeyDownEvent(),
                    winrt::box_value(mux::Input::KeyEventHandler([raw](winrt::Windows::Foundation::IInspectable const& sender, mux::Input::KeyRoutedEventArgs const& args) {
                      if (pressesItem(args)) {
                        const auto pressed = sender.try_as<controls::SelectorBarItem>();
                        raw->pressedWhileSelected = raw->bar.SelectedItem() == pressed ? winrt::make_weak(pressed) : nullptr;
                      }
                    })),
                    true);
    item.AddHandler(mux::UIElement::KeyDownEvent(),
                    winrt::box_value(mux::Input::KeyEventHandler([raw](winrt::Windows::Foundation::IInspectable const& sender, mux::Input::KeyRoutedEventArgs const& args) {
                      if (!pressesItem(args)) {
                        return;
                      }
                      const auto pressed = std::exchange(raw->pressedWhileSelected, nullptr).get();
                      if (auto self = raw->owner.lock(); self != nullptr && pressed != nullptr && pressed == sender) {
                        pressAgain(*self, *raw, sender);
                      }
                    })),
                    true);
  }

private:
  static bool pressesItem(const mux::Input::KeyRoutedEventArgs& args) {
    using winrt::Windows::System::VirtualKey;
    return !args.KeyStatus().WasKeyDown && (args.Key() == VirtualKey::Enter || args.Key() == VirtualKey::Space);
  }

  static void pressAgain(HybridNavigationTabs& tabs, const TabsNative& state, const winrt::Windows::Foundation::IInspectable& item) {
    uint32_t index = 0;
    if (state.bar.Items().IndexOf(item.as<controls::SelectorBarItem>(), index)) {
      tabs.tabPressedAgain(index);
    }
  }
};

HybridNavigationTabs::HybridNavigationTabs() : WinView(Kind::Container), _listeners(std::make_shared<std::map<int, Callback<void(double)>>>()) {
  auto state = std::make_shared<TabsNative>();
  state->owner.set(this);
  auto panel = _native->panel;
  setFillsAvailableSize(true);

  controls::Grid outer;
  controls::RowDefinition barRow;
  barRow.Height(mux::GridLengthHelper::Auto());
  controls::RowDefinition contentRow;
  contentRow.Height(mux::GridLengthHelper::FromValueAndType(1, mux::GridUnitType::Star));
  outer.RowDefinitions().Append(barRow);
  outer.RowDefinitions().Append(contentRow);

  controls::Border background;
  controls::Grid::SetRow(background, 0);
  outer.Children().Append(background);

  controls::SelectorBar bar;
  bar.HorizontalAlignment(mux::HorizontalAlignment::Center);
  controls::Grid::SetRow(bar, 0);
  outer.Children().Append(bar);

  panel.HorizontalAlignment(mux::HorizontalAlignment::Stretch);
  panel.VerticalAlignment(mux::VerticalAlignment::Stretch);
  controls::Grid::SetRow(panel, 1);
  outer.Children().Append(panel);
  outer.HorizontalAlignment(mux::HorizontalAlignment::Left);
  outer.VerticalAlignment(mux::VerticalAlignment::Top);

  auto* raw = state.get();
  state->selectionChanged = bar.SelectionChanged(winrt::auto_revoke, [raw](controls::SelectorBar const& sender, auto&&) {
    auto self = raw->owner.lock();
    if (self == nullptr || self->_programmaticUpdates > 0) {
      return;
    }
    // Under a sheet the tabs are out of reach: a selection made through a UI Automation reference taken before the sheet
    // opened is put back, and JS is not told.
    if (SheetHost::covered(self->_native->element)) {
      self->applySelection();
      return;
    }
    uint32_t index = 0;
    if (auto selected = sender.SelectedItem(); selected != nullptr && sender.Items().IndexOf(selected, index)) {
      self->tabSelected(index);
    }
  });
  state->contentSizeChanged = panel.SizeChanged(winrt::auto_revoke, [raw](auto&&, mux::SizeChangedEventArgs const& args) {
    if (auto self = raw->owner.lock()) {
      self->contentSizeChanged(args.NewSize().Width, args.NewSize().Height);
    }
  });
  state->outer = outer;
  state->background = background;
  state->bar = bar;
  _native->element = outer;
  // The system background goes behind the bar too, not just behind the content.
  _native->surface = outer;
  _native->extension = state;
  setUsesSystemBackground(true);
}

HybridNavigationTabs::~HybridNavigationTabs() {
  // Runs on whatever thread finalizes the view, before ~WinView hands the XAML to the UI thread: the bar's handlers stop
  // reaching this object while the XAML waits for its release, and one running now finishes first (HandlerOwner).
  if (_native != nullptr && _native->extension != nullptr) {
    std::static_pointer_cast<TabsNative>(_native->extension)->owner.clear();
  }
}

void HybridNavigationTabs::setTabBarActiveTintColor(const std::optional<double>& color) {
  if (color != _activeTintColor) {
    _activeTintColor = color;
    recreateItems();
  }
}

void HybridNavigationTabs::setTabBarInactiveTintColor(const std::optional<double>& color) {
  if (color != _inactiveTintColor) {
    _inactiveTintColor = color;
    recreateItems();
  }
}

void HybridNavigationTabs::setTabBarActiveIndicatorColor(const std::optional<double>& color) {
  if (color != _activeIndicatorColor) {
    _activeIndicatorColor = color;
    recreateItems();
  }
}

void HybridNavigationTabs::setTabBarBackgroundColor(const std::optional<double>& color) {
  _barBackgroundColor = color;
  auto& state = tabsNative(*_native);
  if (color.has_value() && !highContrast()) {
    state.background.Background(renderer::toBrush(*color));
  } else {
    state.background.ClearValue(controls::Border::BackgroundProperty());
  }
}

void HybridNavigationTabs::recreateItems() {
  auto& state = tabsNative(*_native);
  _programmaticUpdates++;
  state.bar.Items().Clear();
  _programmaticUpdates--;
  state.iconShown.clear();
  state.iconTinted.clear();
  state.iconColor.clear();
  state.hover.clear();
  rebuildItems();
}

void HybridNavigationTabs::updateItemColors() {
  auto& state = tabsNative(*_native);
  const auto current = screensIn(*this);
  const auto items = state.bar.Items();
  const auto text = tabTextColor(state.bar);
  const bool custom = !highContrast();
  for (size_t index = 0; index < current.size() && index < items.Size(); ++index) {
    const bool selected = static_cast<double>(index) == std::max(_selectedIndex, 0.0);
    const auto& tint = selected ? _activeTintColor : _inactiveTintColor;
    const auto color = custom && tint.has_value() ? renderer::toColor(*tint) : text;
    if (state.hover[index] != nullptr) {
      state.hover[index].Color(color);
    }
    // The icon goes before the title: a one-color image in the title's color, any other in its own colors.
    const auto& icon = current[index]->tabIcon();
    const void* pixels = icon.has_value() ? icon->pixels.get() : nullptr;
    if (state.iconShown[index] == pixels && (!state.iconTinted[index] || state.iconColor[index] == color)) {
      continue;
    }
    try {
      const bool tinted = icon.has_value() && oneColor(*icon->pixels);
      items.GetAt(static_cast<uint32_t>(index))
          .Icon(icon.has_value() ? tabIconElement(*icon, tinted ? std::optional(color) : std::nullopt) : controls::IconElement{nullptr});
      state.iconShown[index] = pixels;
      state.iconTinted[index] = tinted;
      state.iconColor[index] = color;
    } catch (...) {
      nitroui::UncaughtErrorReporter::report(ErrorSource::UICallback, std::current_exception());
    }
  }
}

void HybridNavigationTabs::tabPressedAgain(size_t index) {
  if (!SheetHost::covered(_native->element) && static_cast<double>(index) == _selectedIndex) {
    tabSelected(index);
  }
}

void HybridNavigationTabs::attachTo(const std::shared_ptr<renderer::HybridViewControllerSpec>&) {
  // The tabs live in the parent controller's view tree already; there is no controller hierarchy to join.
}

void HybridNavigationTabs::removeFromParent() {}

ListenerSubscription HybridNavigationTabs::addOnTabSelectedListener(const Callback<void(double)>& listener) {
  const int id = _nextListener++;
  _listeners->insert_or_assign(id, listener);
  std::weak_ptr<std::map<int, Callback<void(double)>>> weak = _listeners;
  return ListenerSubscription(Callback<void()>::make([weak, id] {
    if (auto listeners = weak.lock()) {
      listeners->erase(id);
    }
  }));
}

void HybridNavigationTabs::setSelectedIndex(double selectedIndex) {
  _selectedIndex = selectedIndex;
  applySelection();
}

void HybridNavigationTabs::childrenChanged() {
  for (const auto& screen : screensIn(*this)) {
    screen->controller()->setSize(_contentWidth, _contentHeight);
  }
  rebuildItems();
}

void HybridNavigationTabs::screenMetadataChanged() {
  rebuildItems();
}

void HybridNavigationTabs::themeChanged() {
  WinView::themeChanged();
  auto& state = tabsNative(*_native);
  setTabBarBackgroundColor(_barBackgroundColor);
  if (state.colored || TabItems::colored(*this)) {
    recreateItems();
  } else {
    // The icons in the title's color follow the theme.
    rebuildItems();
  }
}

void HybridNavigationTabs::rebuildItems() {
  auto& state = tabsNative(*_native);
  _programmaticUpdates++;
  auto items = state.bar.Items();
  const auto current = screensIn(*this);
  // Keep the existing items (and so the bar's selection) when only labels changed.
  while (items.Size() > current.size()) {
    items.RemoveAtEnd();
  }
  state.iconShown.resize(items.Size());
  state.iconTinted.resize(items.Size());
  state.iconColor.resize(items.Size());
  state.hover.resize(items.Size(), nullptr);
  for (size_t index = 0; index < current.size(); ++index) {
    const auto label = renderer::toHString(current[index]->tabLabel());
    if (index < items.Size()) {
      auto item = items.GetAt(static_cast<uint32_t>(index));
      if (item.Text() != label) {
        item.Text(label);
      }
    } else {
      controls::SelectorBarItem item;
      item.Text(label);
      state.hover.push_back(TabItems::style(*this, state, item));
      state.colored = TabItems::colored(*this);
      TabItems::watchPresses(&state, item);
      items.Append(item);
      state.iconShown.push_back(nullptr);
      state.iconTinted.push_back(false);
      state.iconColor.push_back({});
    }
  }
  _programmaticUpdates--;
  applySelection();
}

void HybridNavigationTabs::applySelection() {
  auto& state = tabsNative(*_native);
  const auto current = screensIn(*this);
  const auto selected = static_cast<size_t>(_selectedIndex < 0 ? 0 : _selectedIndex);
  for (size_t index = 0; index < current.size(); ++index) {
    current[index]->setShown(index == selected);
  }
  auto items = state.bar.Items();
  if (selected < items.Size()) {
    auto item = items.GetAt(static_cast<uint32_t>(selected));
    if (state.bar.SelectedItem() != item) {
      _programmaticUpdates++;
      state.bar.SelectedItem(item);
      _programmaticUpdates--;
    }
  }
  updateItemColors();
}

void HybridNavigationTabs::contentSizeChanged(double width, double height) {
  _contentWidth = width;
  _contentHeight = height;
  for (const auto& screen : screensIn(*this)) {
    screen->controller()->setSize(width, height);
  }
}

std::vector<HybridNavigationTabs::TabItemForTesting> HybridNavigationTabs::tabItemsForTesting() {
  std::vector<TabItemForTesting> result;
  auto& state = tabsNative(*_native);
  for (const auto& item : state.bar.Items()) {
    TabItemForTesting entry;
    entry.label = winrt::to_string(item.Text());
    if (const auto icon = item.Icon().try_as<controls::ImageIcon>()) {
      entry.icon = true;
      entry.tinted = result.size() < state.iconTinted.size() && state.iconTinted[result.size()];
      const auto text = tabTextColor(state.bar, &entry.textColorFromTheme);
      entry.textColor = (static_cast<uint32_t>(text.A) << 24) | (static_cast<uint32_t>(text.R) << 16) | (static_cast<uint32_t>(text.G) << 8) | text.B;
      entry.width = icon.ActualWidth();
      entry.height = icon.ActualHeight();
      if (const auto bitmap = icon.Source().try_as<mux::Media::Imaging::WriteableBitmap>()) {
        entry.pixelWidth = bitmap.PixelWidth();
        entry.pixelHeight = bitmap.PixelHeight();
        // Its most opaque pixel, unpremultiplied.
        auto buffer = bitmap.PixelBuffer();
        const uint8_t* data = buffer.data();
        size_t best = 0;
        for (size_t at = 0; at + 3 < buffer.Length(); at += 4) {
          if (data[at + 3] > data[best + 3]) {
            best = at;
          }
        }
        if (buffer.Length() >= 4 && data[best + 3] > 0) {
          const auto plain = [&](size_t offset) { return static_cast<uint32_t>(data[best + offset] * 255 / data[best + 3]); };
          entry.color = (plain(2) << 16) | (plain(1) << 8) | plain(0);
        }
      }
    }
    result.push_back(std::move(entry));
  }
  return result;
}

void HybridNavigationTabs::selectTabAsUser(size_t index) {
  auto& state = tabsNative(*_native);
  auto items = state.bar.Items();
  if (index < items.Size()) {
    state.bar.SelectedItem(items.GetAt(static_cast<uint32_t>(index)));
  }
}

void HybridNavigationTabs::tabSelected(size_t index) {
  auto listeners = *_listeners;
  for (auto& [id, listener] : listeners) {
    try {
      listener.callSync(static_cast<double>(index));
    } catch (...) {
      nitroui::UncaughtErrorReporter::report(ErrorSource::UICallback, std::current_exception());
    }
  }
}

} // namespace margelo::nitro::navigation
