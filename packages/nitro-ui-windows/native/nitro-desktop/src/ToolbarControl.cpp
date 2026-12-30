#include "DesktopWindows.hpp"
#include "NativeWindow.hpp"
#include "OptionMenu.hpp"
#include "SearchBox.hpp"
#include "Segments.hpp"
#include "SidebarToggles.hpp"
#include <NitroDesktop/HybridDesktopToolbar.hpp>
#include <NitroModules/WindowsUIThread.hpp>
#include <algorithm>
#include <cmath>
#include <limits>
#include <map>
#include <memory>

namespace margelo::nitro::desktop {
namespace {

constexpr double kSearchWidth = 240;
constexpr double kLeastSearchWidth = 96;
constexpr double kSpacing = 4;

/** One item's controls: which there are depends on its kind. */
struct Item {
  std::string id;
  ToolbarItemKind kind;
  mux::FrameworkElement element{nullptr};
  controls::MenuFlyout menu{nullptr};
  std::unique_ptr<SegmentStrip> segments;
  std::unique_ptr<SearchBox> search;
  /** What the item shows now. */
  std::optional<ToolbarItemConfig> shown;
  std::optional<ToolbarDisplayMode> shownMode;
  primitives::ButtonBase::Click_revoker click;
  primitives::ToggleButton::Checked_revoker checked;
  primitives::ToggleButton::Unchecked_revoker unchecked;
};

/** The windows' own titles, while their toolbars show others. */
std::map<HWND, winrt::hstring>& ownTitles() {
  static auto& titles = *new std::map<HWND, winrt::hstring>();
  return titles;
}

struct ToolbarParts : ControlParts {
  /** What the window shows. The view's own content is empty. */
  controls::Grid bar = groupPanel();
  controls::Grid row;
  controls::Border separator;
  std::vector<std::unique_ptr<Item>> items;
  HWND hwnd = nullptr;
  mux::FrameworkElement::Loaded_revoker entered;
  mux::FrameworkElement::Unloaded_revoker left;
  mux::FrameworkElement::SizeChanged_revoker sizeChanged;
  std::optional<app::WindowDrag> drag;

  ~ToolbarParts() override {
    try {
      detach();
    } catch (...) {
      reportError();
    }
  }

  void attach(HybridDesktopToolbar& self) {
    const auto window = renderer::windowForRoot(content.XamlRoot());
    if (window == hwnd) return;
    detach();
    hwnd = window;
    if (!hwnd) return;
    renderer::setWindowToolbar(hwnd, bar);
    applyTitle(self.getTitle(), self.getSubtitle());
  }

  void detach() {
    const auto window = std::exchange(hwnd, nullptr);
    if (!window) return;
    if (drag) drag->end();
    if (!IsWindow(window)) {
      ownTitles().erase(window);
      return;
    }
    // The window can show another toolbar by now, which has the title too.
    if (renderer::windowToolbar(window) != bar) return;
    renderer::setWindowToolbar(window, nullptr);
    restoreTitle(window);
  }

  static void restoreTitle(HWND window) {
    if (const auto own = ownTitles().extract(window)) SetWindowTextW(window, own.mapped().c_str());
  }

  void applyTitle(const std::optional<std::string>& title, const std::optional<std::string>& subtitle) {
    if (!hwnd || renderer::windowToolbar(hwnd) != bar) return;
    if (!title && !subtitle) return restoreTitle(hwnd);
    auto own = ownTitles().find(hwnd);
    if (own == ownTitles().end()) {
      std::wstring text(static_cast<size_t>(GetWindowTextLengthW(hwnd)) + 1, L'\0');
      text.resize(static_cast<size_t>(GetWindowTextW(hwnd, text.data(), static_cast<int>(text.size()))));
      own = ownTitles().emplace(hwnd, text).first;
    }
    std::wstring shown(title ? renderer::toHString(*title) : own->second);
    // Windows' title bar has one line.
    if (subtitle && !subtitle->empty()) shown += (shown.empty() ? L"" : L" \u2013 ") + std::wstring(renderer::toHString(*subtitle));
    SetWindowTextW(hwnd, shown.c_str());
  }

  /** Gives the search fields the width the other items leave. */
  void fitSearch() {
    const auto count = std::count_if(items.begin(), items.end(), [](const auto& item) { return item->search != nullptr; });
    if (count == 0 || bar.ActualWidth() == 0) return;
    double available = bar.ActualWidth() - bar.Padding().Left - bar.Padding().Right;
    for (const auto& item : items) {
      if (item->element) available -= item->search ? item->element.Margin().Left : item->element.DesiredSize().Width;
    }
    const double width = std::floor(std::clamp(available / static_cast<double>(count), kLeastSearchWidth, kSearchWidth));
    for (const auto& item : items) {
      if (item->search && item->search->root.Width() != width) item->search->root.Width(width);
    }
  }
};

std::string nameOf(const ToolbarItemConfig& config) {
  if (config.label && !config.label->empty()) return *config.label;
  if (config.kind == ToolbarItemKind::SEARCH) return "Search";
  if (config.kind == ToolbarItemKind::SIDEBARTOGGLE) return "Sidebar";
  return config.id;
}

bool isLeading(const ToolbarItemConfig& config) {
  return config.kind == ToolbarItemKind::SIDEBARTOGGLE || config.navigational.value_or(false);
}

/** The items as they are in the bar: the ones for navigation first. */
std::vector<ToolbarItemConfig> ordered(std::vector<ToolbarItemConfig> items) {
  std::stable_partition(items.begin(), items.end(), isLeading);
  return items;
}

/** Whether a toggle is on, and which segment is chosen. */
void showState(const Item& item, const ToolbarItemConfig& config) {
  if (const auto toggle = item.element.try_as<primitives::ToggleButton>()) toggle.IsChecked(config.active.value_or(false));
  if (!item.segments) return;
  const auto selected = indexFrom(config.selectedSegmentIndex.value_or(-1), item.segments->buttons.size());
  item.segments->select([&](size_t segment) { return selected == segment; });
}

/** The background and content of a button, a toggle or a menu. */
void showButton(const Item& item, const ToolbarItemConfig& config, ToolbarDisplayMode mode) {
  const auto button = item.element.as<controls::ContentControl>();
  const auto metrics = metricsFor(ControlSize::REGULAR);
  const auto symbol = config.symbolName ? config.symbolName
                      : config.kind == ToolbarItemKind::SIDEBARTOGGLE ? std::optional<std::string>("sidebar.leading")
                                                                      : std::nullopt;
  const bool hasIcon = symbolIcon(symbol, metrics.fontSize) != nullptr;
  const bool showsIcon = hasIcon && mode != ToolbarDisplayMode::LABELONLY;
  const bool showsLabel = !showsIcon || mode != ToolbarDisplayMode::ICONONLY;
  applyMetrics(button, metrics);
  button.MinWidth(metrics.height);
  button.Padding({showsLabel ? 10.0 : 7.0, 0, showsLabel ? 10.0 : 7.0, 0});
  button.Content(labelContent(showsLabel ? nameOf(config) : "", showsIcon ? symbol : std::nullopt, metrics.fontSize, nameOf(config)));
  const bool prominent = config.prominent.value_or(false) && config.kind != ToolbarItemKind::TOGGLE;
  const bool bordered = config.bordered.value_or(false);
  if (!item.shown || prominent != item.shown->prominent.value_or(false) || bordered != item.shown->bordered.value_or(false)) {
    // Not AccentButtonStyle, which has no arrow for a menu.
    button.Resources(prominent ? themeResources(accentButton()) : bordered ? mux::ResourceDictionary() : themeResources(subtleButton()));
    refreshThemeResources(button);
  }
}

} // namespace

HybridDesktopToolbar::HybridDesktopToolbar() {
  auto parts = std::make_shared<ToolbarParts>();
  parts->content = controls::Grid();
  mux::Automation::AutomationProperties::SetName(parts->bar, L"Toolbar");
  // An empty part of the bar moves the window.
  parts->bar.Background(renderer::toBrush(0));
  parts->drag.emplace(parts->bar);
  parts->row.VerticalAlignment(mux::VerticalAlignment::Center);
  parts->separator.Height(1);
  parts->separator.VerticalAlignment(mux::VerticalAlignment::Bottom);
  parts->separator.IsHitTestVisible(false);
  parts->separator.Style(themeStyle(L"Border", {{L"Background", L"DividerStrokeColorDefaultBrush"}}));
  parts->bar.Children().Append(parts->row);
  parts->bar.Children().Append(parts->separator);
  parts->entered = parts->content.Loaded(winrt::auto_revoke, handler(*this, [](HybridDesktopToolbar& self, auto&&) { partsOf<ToolbarParts>(self).attach(self); }));
  parts->left = parts->content.Unloaded(winrt::auto_revoke, handler(*this, [](HybridDesktopToolbar& self, auto&&) {
    auto& parts = partsOf<ToolbarParts>(self);
    // Moving a view unloads and loads it, and WinUI can say so in either order.
    if (!parts.content.IsLoaded()) parts.detach();
  }));
  parts->sizeChanged = parts->bar.SizeChanged(winrt::auto_revoke, handler(*this, [](HybridDesktopToolbar& self, auto&&) { partsOf<ToolbarParts>(self).fitSearch(); }));
  mount(parts);
  applyBar();
}

void HybridDesktopToolbar::applyBar() {
  auto& parts = partsOf<ToolbarParts>(*this);
  parts.bar.Height(_toolbarStyle == ToolbarStyle::UNIFIEDCOMPACT ? 40 : 48);
  parts.bar.Padding({8, 0, 8, 0});
  parts.separator.Margin({-8, 0, -8, 0});
  parts.separator.Visibility(_showsBaselineSeparator ? mux::Visibility::Visible : mux::Visibility::Collapsed);
  // As in macOS' settings windows.
  parts.row.HorizontalAlignment(_toolbarStyle == ToolbarStyle::PREFERENCE ? mux::HorizontalAlignment::Center : mux::HorizontalAlignment::Stretch);
}

void HybridDesktopToolbar::rebuild() {
  auto& parts = partsOf<ToolbarParts>(*this);
  const auto items = ordered(_items);
  const bool same = std::equal(items.begin(), items.end(), parts.items.begin(), parts.items.end(),
                               [](const auto& config, const auto& item) { return config.id == item->id && config.kind == item->kind; });
  if (!same) {
    // The new items may be the answer to a search field's last edit, which it still waits for with a submit.
    for (const auto& item : parts.items) {
      const auto kept = std::find_if(items.begin(), items.end(), [&](const auto& config) { return item->search && config.id == item->id && config.kind == item->kind; });
      if (kept != items.end()) item->search->text->setValue(kept->searchValue);
    }
    parts.row.Children().Clear();
    parts.row.ColumnDefinitions().Clear();
    // JS can replace the items while one of them reports a click.
    if (!parts.items.empty()) {
      windows::enqueueOnUIThread([replaced = std::make_shared<decltype(parts.items)>(std::move(parts.items))] {
        for (const auto& item : *replaced) {
          if (item->search) item->search->text->settle();
        }
      });
    }
    parts.items.clear();
  }
  const auto listen = [owner = handlerOwner()](auto body) {
    return [owner, body](auto&&... args) {
      try {
        if (const auto self = owner->lock()) body(static_cast<HybridDesktopToolbar&>(*self), args...);
      } catch (...) {
        reportError();
      }
    };
  };
  for (size_t index = 0; index < items.size(); ++index) {
    const auto& config = items[index];
    const auto& id = config.id;
    if (!same) {
      auto item = std::make_unique<Item>();
      item->id = id;
      item->kind = config.kind;
      controls::ColumnDefinition column;
      column.Width(config.kind == ToolbarItemKind::FLEXIBLESPACE ? mux::GridLengthHelper::FromValueAndType(1, mux::GridUnitType::Star) : mux::GridLengthHelper::Auto());
      parts.row.ColumnDefinitions().Append(column);
      switch (config.kind) {
        case ToolbarItemKind::BUTTON:
        case ToolbarItemKind::SIDEBARTOGGLE: {
          controls::Button button;
          item->click = button.Click(winrt::auto_revoke, userHandler(*this, [id, sidebar = config.kind == ToolbarItemKind::SIDEBARTOGGLE](HybridDesktopToolbar& self, auto&&) {
            if (!sidebar) return self.press(id);
            const auto& content = partsOf<ToolbarParts>(self).content;
            renderer::SidebarToggles::toggle(content.XamlRoot());
            if (const auto listener = self._onSidebarToggle) listener->callSync();
          }));
          item->element = button;
          break;
        }
        case ToolbarItemKind::TOGGLE: {
          primitives::ToggleButton button;
          const auto toggled = userHandler(*this, [id](HybridDesktopToolbar& self, auto&&) { self.press(id); });
          item->checked = button.Checked(winrt::auto_revoke, toggled);
          item->unchecked = button.Unchecked(winrt::auto_revoke, toggled);
          item->element = button;
          break;
        }
        case ToolbarItemKind::MENU: {
          controls::DropDownButton button;
          item->menu = controls::MenuFlyout();
          button.Flyout(item->menu);
          item->element = button;
          break;
        }
        case ToolbarItemKind::SEGMENTED:
          item->segments = std::make_unique<SegmentStrip>(listen([id](HybridDesktopToolbar& self, size_t segment) { self.segmentPressed(id, segment); }));
          item->element = item->segments->group;
          break;
        case ToolbarItemKind::SEARCH: {
          item->search = std::make_unique<SearchBox>(
              ControlledText::Listener{
                  listen([id](HybridDesktopToolbar& self, const std::string& text) { self.searchChanged(id, text); }),
                  nullptr,
                  [owner = handlerOwner(), id](winrt::Windows::System::VirtualKey key) {
                    const auto self = std::static_pointer_cast<ControlView>(owner->lock());
                    if (!self) return false;
                    auto& toolbar = static_cast<HybridDesktopToolbar&>(*self);
                    const auto& items = partsOf<ToolbarParts>(toolbar).items;
                    const auto found = std::find_if(items.begin(), items.end(), [&](const auto& item) { return item->id == id; });
                    if (found == items.end()) return false;
                    const auto field = (*found)->search->text;
                    if (key == winrt::Windows::System::VirtualKey::Enter) {
                      if (const auto listener = toolbar._onSearchSubmit) {
                        field->afterAnswer(field->text(), [listener, id](const std::string& text) { listener->callSync(id, text); });
                      }
                      return true;
                    }
                    if (key != winrt::Windows::System::VirtualKey::Escape || field->text().empty()) return false;
                    field->write("");
                    toolbar.searchChanged(id, "");
                    return true;
                  },
              },
              listen([id](HybridDesktopToolbar& self) { self.searchChanged(id, ""); }));
          item->search->setSize(ControlSize::REGULAR);
          item->search->root.Width(kSearchWidth);
          item->element = item->search->root;
          break;
        }
        case ToolbarItemKind::SPACE: {
          controls::Border gap;
          gap.Width(12);
          item->element = gap;
          break;
        }
        case ToolbarItemKind::FLEXIBLESPACE:
        case ToolbarItemKind::SIDEBARTRACKINGSEPARATOR:
          // The column is the space. A line up to the sidebar's edge belongs to macOS' look.
          break;
      }
      if (item->element) {
        item->element.VerticalAlignment(mux::VerticalAlignment::Center);
        if (parts.row.Children().Size() > 0) item->element.Margin({kSpacing, 0, 0, 0});
        controls::Grid::SetColumn(item->element, static_cast<int32_t>(index));
        parts.row.Children().Append(item->element);
      }
      parts.items.push_back(std::move(item));
    }
    auto& item = *parts.items[index];
    if (!item.element || config.kind == ToolbarItemKind::SPACE) continue;
    if (item.shown == config && item.shownMode == _displayMode) {
      apply([&] { showState(item, config); });
      continue;
    }
    apply([&] {
      const bool enabled = !config.disabled.value_or(false);
      if (item.search) {
        item.search->box.PlaceholderText(renderer::toHString(config.placeholder.value_or("Search")));
        item.search->box.IsEnabled(enabled);
        item.search->text->setValue(config.searchValue);
      } else if (item.segments) {
        if (!item.shown || item.shown->segments != config.segments) item.segments->setSegments(config.segments.value_or(std::vector<SegmentedSegment>()), ControlSize::REGULAR);
        item.segments->setEnabled(enabled);
      } else {
        showButton(item, config, _displayMode);
        item.element.as<controls::Control>().IsEnabled(enabled);
        if (item.menu && (!item.shown || item.shown->menuItems != config.menuItems || item.shown->selectedMenuItemId != config.selectedMenuItemId)) {
          fillOptionMenu(item.menu, config.menuItems.value_or(std::vector<SelectOption>()), config.selectedMenuItemId, listen([id](HybridDesktopToolbar& self, size_t choice) {
            const auto* current = self.itemNamed(id);
            if (!current || !current->menuItems || choice >= current->menuItems->size()) return;
            if (const auto listener = self._onMenuSelect) listener->callSync(id, std::string((*current->menuItems)[choice].id));
          }));
        }
      }
      showState(item, config);
    });
    const auto name = nameOf(config);
    const mux::UIElement named = item.search ? item.search->box.as<mux::UIElement>() : item.element.as<mux::UIElement>();
    mux::Automation::AutomationProperties::SetName(named, renderer::toHString(name));
    // An icon alone says its name when it is pointed at. A segment has a tooltip of its own.
    const auto tooltip = config.tooltip ? *config.tooltip : config.kind == ToolbarItemKind::SIDEBARTOGGLE ? "Toggle Sidebar" : item.segments || item.search ? "" : name;
    controls::ToolTipService::SetToolTip(named, tooltip.empty() ? nullptr : winrt::box_value(renderer::toHString(tooltip)));
    item.shown = config;
    item.shownMode = _displayMode;
  }
  // The bar keeps its size, so nothing else says that there is more or less room now.
  for (const auto& item : parts.items) {
    if (item->element && !item->search) item->element.Measure({std::numeric_limits<float>::infinity(), std::numeric_limits<float>::infinity()});
  }
  parts.fitSearch();
}

const ToolbarItemConfig* HybridDesktopToolbar::itemNamed(const std::string& id) const {
  const auto found = std::find_if(_items.begin(), _items.end(), [&](const auto& item) { return item.id == id; });
  return found == _items.end() ? nullptr : &*found;
}

void HybridDesktopToolbar::showItem(const std::string& id) {
  const auto* config = itemNamed(id);
  if (!config) return;
  for (const auto& item : partsOf<ToolbarParts>(*this).items) {
    if (item->id == id && item->element) apply([&] { showState(*item, *config); });
  }
}

void HybridDesktopToolbar::press(const std::string& id) {
  propose([&] { if (const auto listener = _onItemPress) listener->callSync(id); }, [&] { showItem(id); });
}

void HybridDesktopToolbar::segmentPressed(const std::string& id, size_t index) {
  const auto* config = itemNamed(id);
  if (!config || !config->segments || index >= config->segments->size()) return;
  const auto segment = (*config->segments)[index].id;
  propose([&] { if (const auto listener = _onSegmentSelect) listener->callSync(id, static_cast<double>(index), segment); }, [&] { showItem(id); });
}

void HybridDesktopToolbar::searchChanged(const std::string& id, const std::string& text) {
  // A rejected edit stays until editing ends (ControlledText).
  propose([&] {
    const auto listener = _onSearchChange;
    if (!listener) return;
    const auto send = [&] { listener->callSync(id, text); };
    const auto& items = partsOf<ToolbarParts>(*this).items;
    const auto found = std::find_if(items.begin(), items.end(), [&](const auto& item) { return item->id == id && item->search; });
    if (found == items.end()) return send();
    // Held here: JS may replace the items meanwhile.
    const auto field = (*found)->search->text;
    field->ask(text, send);
  }, [&] {
    for (const auto& item : partsOf<ToolbarParts>(*this).items) {
      if (item->id == id && item->search && !item->search->text->isEditing()) item->search->text->showValue();
    }
  });
}

void HybridDesktopToolbar::setItems(const std::vector<ToolbarItemConfig>& items) {
  valueSet();
  _items = items;
  rebuild();
}

void HybridDesktopToolbar::setTitle(const std::optional<std::string>& title) {
  _title = title;
  partsOf<ToolbarParts>(*this).applyTitle(_title, _subtitle);
}

void HybridDesktopToolbar::setSubtitle(const std::optional<std::string>& subtitle) {
  _subtitle = subtitle;
  partsOf<ToolbarParts>(*this).applyTitle(_title, _subtitle);
}

void HybridDesktopToolbar::setToolbarStyle(ToolbarStyle toolbarStyle) {
  _toolbarStyle = toolbarStyle;
  applyBar();
}

void HybridDesktopToolbar::setDisplayMode(ToolbarDisplayMode displayMode) {
  if (displayMode == _displayMode) return;
  _displayMode = displayMode;
  rebuild();
}

void HybridDesktopToolbar::setShowsBaselineSeparator(bool showsBaselineSeparator) {
  _showsBaselineSeparator = showsBaselineSeparator;
  applyBar();
}

} // namespace margelo::nitro::desktop
