#include "ImagePixels.hpp"
#include "NativeElement.hpp"
#include "SheetHost.hpp"
#include <NitroModules/GlobalErrorHandler.hpp>
#include <NitroModules/WindowsUIThread.hpp>
#include <NitroUINavigation/HybridNavigationScreen.hpp>
#include <NitroUINavigation/HybridNavigationSplit.hpp>
#include <NitroUINavigation/HybridNavigationStack.hpp>
#include <NitroUINavigation/HybridNavigationTabs.hpp>
#include <NitroUIRenderer/HybridImageLoaderSpec.hpp>
#include <NitroUIRenderer/HandlerOwner.hpp>
#include <algorithm>
#include <atomic>
#include <cmath>
#include <cstring>

namespace margelo::nitro::navigation {

namespace mux = winrt::Microsoft::UI::Xaml;
namespace controls = mux::Controls;
using renderer::SheetHost;
using renderer::WinView;

// ------------------------------------------------------------------------------------------- Screen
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
        GlobalErrorHandler::reportError(ErrorSource::UICallback, std::current_exception());
      }
    });
  });
  loaded.addOnRejectedListener([](const std::exception_ptr& error) {
    windows::enqueueOnUIThread([error] { GlobalErrorHandler::reportError(ErrorSource::UICallback, error); });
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
  controls::SelectorBar bar{nullptr};
  controls::SelectorBar::SelectionChanged_revoker selectionChanged;
  mux::FrameworkElement::SizeChanged_revoker contentSizeChanged;
  /** The pixels each item's icon shows (null for none), so an item gets a new icon only when its image changed. */
  std::vector<const void*> iconShown;
  /** Cleared by `~HybridNavigationTabs` (any thread), so handlers stop reaching the view. */
  renderer::HandlerOwner<HybridNavigationTabs> owner;
};

TabsNative& tabsNative(renderer::NativeElement& native) {
  return *std::static_pointer_cast<TabsNative>(native.extension);
}

/** At most this many points a side, as a tab item's icon: Windows' icon size in tab bars, which keeps the bar's height. */
constexpr double kTabIconSize = 16;

/** A tab item's icon: the image in its own colors, at its size in points, made smaller to fit `kTabIconSize`. */
controls::IconElement tabIconElement(const HybridNavigationScreen::TabIcon& icon) {
  namespace imaging = mux::Media::Imaging;
  const auto& pixels = *icon.pixels;
  imaging::WriteableBitmap bitmap(static_cast<int32_t>(pixels.width), static_cast<int32_t>(pixels.height));
  auto buffer = bitmap.PixelBuffer();
  if (buffer.Length() < pixels.data.size()) {
    throw std::runtime_error("The bitmap for the tab icon is smaller than the image.");
  }
  std::memcpy(buffer.data(), pixels.data.data(), pixels.data.size());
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

std::vector<std::shared_ptr<HybridNavigationScreen>> HybridNavigationTabs::screens() const {
  std::vector<std::shared_ptr<HybridNavigationScreen>> result;
  for (const auto& child : children()) {
    if (auto screen = std::dynamic_pointer_cast<HybridNavigationScreen>(child)) {
      result.push_back(screen);
    }
  }
  return result;
}

void HybridNavigationTabs::childrenChanged() {
  for (const auto& screen : screens()) {
    screen->controller()->setSize(_contentWidth, _contentHeight);
  }
  rebuildItems();
}

void HybridNavigationTabs::screenMetadataChanged() {
  rebuildItems();
}

void HybridNavigationTabs::rebuildItems() {
  auto& state = tabsNative(*_native);
  _programmaticUpdates++;
  auto items = state.bar.Items();
  const auto current = screens();
  // Keep the existing items (and so the bar's selection) when only labels changed.
  while (items.Size() > current.size()) {
    items.RemoveAtEnd();
  }
  state.iconShown.resize(items.Size());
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
      items.Append(item);
      state.iconShown.push_back(nullptr);
    }
    // The icon goes before the title, in the image's own colors.
    const auto& icon = current[index]->tabIcon();
    const void* pixels = icon.has_value() ? icon->pixels.get() : nullptr;
    if (state.iconShown[index] != pixels) {
      try {
        items.GetAt(static_cast<uint32_t>(index)).Icon(icon.has_value() ? tabIconElement(*icon) : controls::IconElement{nullptr});
        state.iconShown[index] = pixels;
      } catch (...) {
        GlobalErrorHandler::reportError(ErrorSource::UICallback, std::current_exception());
      }
    }
  }
  _programmaticUpdates--;
  applySelection();
}

void HybridNavigationTabs::applySelection() {
  auto& state = tabsNative(*_native);
  const auto current = screens();
  const auto selected = static_cast<size_t>(_selectedIndex < 0 ? 0 : _selectedIndex);
  for (size_t index = 0; index < current.size(); ++index) {
    current[index]->native().element.Visibility(index == selected ? mux::Visibility::Visible : mux::Visibility::Collapsed);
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
}

void HybridNavigationTabs::contentSizeChanged(double width, double height) {
  _contentWidth = width;
  _contentHeight = height;
  for (const auto& screen : screens()) {
    screen->controller()->setSize(width, height);
  }
}

std::vector<HybridNavigationTabs::TabItemForTesting> HybridNavigationTabs::tabItemsForTesting() {
  std::vector<TabItemForTesting> result;
  for (const auto& item : tabsNative(*_native).bar.Items()) {
    TabItemForTesting entry;
    entry.label = winrt::to_string(item.Text());
    if (const auto icon = item.Icon().try_as<controls::ImageIcon>()) {
      entry.icon = true;
      entry.width = icon.ActualWidth();
      entry.height = icon.ActualHeight();
      if (const auto bitmap = icon.Source().try_as<mux::Media::Imaging::WriteableBitmap>()) {
        entry.pixelWidth = bitmap.PixelWidth();
        entry.pixelHeight = bitmap.PixelHeight();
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
      GlobalErrorHandler::reportError(ErrorSource::UICallback, std::current_exception());
    }
  }
}

} // namespace margelo::nitro::navigation
