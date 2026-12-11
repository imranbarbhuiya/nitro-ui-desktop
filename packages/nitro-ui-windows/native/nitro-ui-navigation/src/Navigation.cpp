#include "NativeElement.hpp"
#include <NitroModules/GlobalErrorHandler.hpp>
#include <NitroUINavigation/HybridNavigationScreen.hpp>
#include <NitroUINavigation/HybridNavigationTabs.hpp>
#include <atomic>

namespace margelo::nitro::navigation {

namespace mux = winrt::Microsoft::UI::Xaml;
namespace controls = mux::Controls;
using renderer::WinView;

// ------------------------------------------------------------------------------------------- Screen
HybridNavigationScreen::HybridNavigationScreen() : WinView(Kind::Container), _viewController(std::make_shared<renderer::HybridViewController>()) {
  // Like a UIKit screen's systemBackground: the content behind a screen follows the light or dark theme.
  setUsesSystemBackground(true);
}

void HybridNavigationScreen::setTitle(const std::optional<std::string>& title) {
  if (_title == title) {
    return;
  }
  _title = title;
  metadataChanged();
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

void HybridNavigationScreen::metadataChanged() {
  if (auto tabs = std::dynamic_pointer_cast<HybridNavigationTabs>(parentView())) {
    tabs->screenMetadataChanged();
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
  /** Cleared by `~HybridNavigationTabs` (any thread), so handlers stop reaching the view. */
  std::atomic<HybridNavigationTabs*> owner{nullptr};
};

TabsNative& tabsNative(renderer::NativeElement& native) {
  return *std::static_pointer_cast<TabsNative>(native.extension);
}

} // namespace

HybridNavigationTabs::HybridNavigationTabs() : WinView(Kind::Container), _listeners(std::make_shared<std::map<int, Callback<void(double)>>>()) {
  auto state = std::make_shared<TabsNative>();
  state->owner = this;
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
    auto* self = raw->owner.load();
    if (self == nullptr || self->_programmaticUpdates > 0) {
      return;
    }
    uint32_t index = 0;
    if (auto selected = sender.SelectedItem(); selected != nullptr && sender.Items().IndexOf(selected, index)) {
      self->tabSelected(index);
    }
  });
  state->contentSizeChanged = panel.SizeChanged(winrt::auto_revoke, [raw](auto&&, mux::SizeChangedEventArgs const& args) {
    if (auto* self = raw->owner.load()) {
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
  // Runs on whatever thread finalizes the view, before ~WinView hands the XAML to the UI thread: an atomic store, so the
  // bar's handlers stop reaching this object while the XAML waits for its release.
  if (_native != nullptr && _native->extension != nullptr) {
    std::static_pointer_cast<TabsNative>(_native->extension)->owner = nullptr;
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
