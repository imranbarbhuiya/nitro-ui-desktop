#include "MenuModel.hpp"
#include "NativeWindow.hpp"
#include "OverlayLayers.hpp"
#include "SheetHost.hpp"
#include <NitroUIErrors/UncaughtErrorReporter.hpp>
#include <NitroUIRenderer/HybridWindow.hpp>
#include <winrt/Windows.System.h>
#include <stdexcept>

namespace margelo::nitro::desktop {
namespace menu {
namespace {

namespace mux = renderer::mux;
namespace controls = mux::Controls;
using Type = MenuItemType;

struct Bar {
  HWND hwnd;
  controls::StackPanel panel;
  std::map<size_t, controls::Control> controls;
  winrt::weak_ref<mux::DependencyObject> focus;
  mux::UIElement::PreviewKeyDown_revoker keys;
  mux::UIElement::GotFocus_revoker gotFocus;

  explicit Bar(HWND window) : hwnd(window) {}
};

HWND mainWindow = nullptr;
std::map<HWND, std::shared_ptr<Bar>> windows;
std::shared_ptr<Model> application;

mux::DependencyObject focused(const controls::Grid& host) {
  if (!host || !host.XamlRoot()) return nullptr;
  return mux::Input::FocusManager::GetFocusedElement(host.XamlRoot()).try_as<mux::DependencyObject>();
}

bool inside(mux::DependencyObject child, const mux::DependencyObject& parent) {
  while (child) {
    if (child == parent) return true;
    child = mux::Media::VisualTreeHelper::GetParent(child);
  }
  return false;
}

bool contentFocus(const mux::DependencyObject& element, const controls::Grid& host) {
  if (!element || !inside(element, host) || renderer::inOverlayLayer(element)) return false;
  const auto slot = renderer::windowMenuSlot(host);
  return !slot || !inside(element, slot);
}

bool activate(const std::shared_ptr<Bar>& bar, size_t index, bool shortcut = false) {
  const auto model = application;
  const auto found = windows.find(bar->hwnd);
  if (!model || found == windows.end() || found->second != bar) return false;
  auto host = renderer::windowHost(bar->hwnd);
  if (!host || renderer::SheetHost::topLayer(host)) return false;
  auto focus = focused(host);
  // Keyboard commands can arrive before GotFocus. A menu click may already have moved focus into the flyout.
  if (!contentFocus(focus, host)) focus = bar->focus.get();
  if (focus && !contentFocus(focus, host)) focus = nullptr;
  if (shortcut && editing(model->items[index].role) && (!focus || !focus.try_as<controls::TextBox>())) return false;
  // The callback can replace the entire menu or close the window.
  model->invoke(index, bar->hwnd, focus);
  return true;
}

template <class Control>
void onClick(const Control& control, const std::shared_ptr<Bar>& bar, size_t index) {
  control.Click([weak = std::weak_ptr(bar), index](auto&&, auto&&) {
    try {
      if (auto current = weak.lock()) activate(current, index);
    } catch (...) {
      nitroui::UncaughtErrorReporter::report(ErrorSource::UICallback, std::current_exception());
    }
  });
}

void apply(const controls::Control& control, const Item& item) {
  control.IsEnabled(item.enabled);
  const auto label = winrt::to_hstring(item.label);
  if (auto command = control.try_as<controls::MenuFlyoutItem>()) {
    command.Text(label);
    command.KeyboardAcceleratorTextOverride(winrt::to_hstring(item.shortcut));
    // A check is controlled by JS. ToggleMenuFlyoutItem would flip it on every click.
    if (item.checked) command.Icon(controls::SymbolIcon(controls::Symbol::Accept));
    else command.Icon(nullptr);
    mux::Automation::AutomationProperties::SetItemStatus(command, item.checked ? L"Checked" : L"");
  } else {
    const auto title = item.checked ? winrt::hstring(L"\u2713 ") + label : label;
    if (auto root = control.try_as<controls::MenuBarItem>()) root.Title(title);
    else if (auto group = control.try_as<controls::MenuFlyoutSubItem>()) group.Text(title);
    else control.as<controls::Button>().Content(winrt::box_value(title));
  }
}

using Entries = winrt::Windows::Foundation::Collections::IVector<controls::MenuFlyoutItemBase>;

void populate(const std::shared_ptr<Bar>& bar, const Model& model, const std::vector<size_t>& indices, const Entries& entries) {
  for (const auto index : indices) {
    const auto& item = model.items[index];
    if (item.type == Type::SEPARATOR) {
      entries.Append(controls::MenuFlyoutSeparator());
    } else if (item.type == Type::SUBMENU) {
      controls::MenuFlyoutSubItem group;
      populate(bar, model, item.children, group.Items());
      bar->controls.emplace(index, group);
      apply(group, item);
      entries.Append(group);
    } else {
      controls::MenuFlyoutItem command;
      onClick(command, bar, index);
      bar->controls.emplace(index, command);
      apply(command, item);
      entries.Append(command);
    }
  }
}

bool matches(const Accelerator& key, UINT vk, UINT modifiers) {
  if (key.key) return key.key == vk && key.modifiers == modifiers;
  if (vk == VK_ADD) return key.modifiers == modifiers;
  const auto plus = VkKeyScanW(L'+');
  const UINT extra = ((plus & 0x100) ? MOD_SHIFT : 0) | ((plus & 0x200) ? MOD_CONTROL : 0) | ((plus & 0x400) ? MOD_ALT : 0);
  return plus != -1 && LOBYTE(plus) == vk && (key.modifiers | extra) == modifiers;
}

bool dispatch(const std::shared_ptr<Bar>& bar, const std::vector<size_t>& indices, UINT vk, UINT modifiers, bool repeat = false) {
  for (const auto index : indices) {
    const auto& item = application->items[index];
    if (!item.enabled) continue;
    if (item.type == Type::SUBMENU) {
      if (dispatch(bar, item.children, vk, modifiers, repeat)) return true;
    } else if (item.key && matches(*item.key, vk, modifiers)) {
      if (repeat && item.role != MenuItemRole::NONE && !editing(item.role)) return true;
      // A default Edit command without a text target must leave the key to later app commands.
      if (activate(bar, index, true)) return true;
    }
  }
  return false;
}

void handleKey(const std::shared_ptr<Bar>& bar, const mux::Input::KeyRoutedEventArgs& args) {
  if (args.Handled() || !application) return;
  auto host = renderer::windowHost(bar->hwnd);
  if (!host || renderer::SheetHost::topLayer(host)) return;
  const auto source = args.OriginalSource().try_as<mux::DependencyObject>();
  if (source && (renderer::inOverlayLayer(source) || renderer::isMenuNavigationKey(source, host, args.Key()))) return;
  const auto down = [](int key) { return (GetKeyState(key) & 0x8000) != 0; };
  if (down(VK_RMENU) && down(VK_LCONTROL) && !down(VK_RCONTROL) && !down(VK_LMENU) && renderer::HybridWindow::layoutHasAltGr()) return;
  const UINT modifiers = (down(VK_CONTROL) ? MOD_CONTROL : 0) | (down(VK_MENU) ? MOD_ALT : 0) |
                         (down(VK_SHIFT) ? MOD_SHIFT : 0) | (down(VK_LWIN) || down(VK_RWIN) ? MOD_WIN : 0);
  const auto vk = static_cast<UINT>(args.Key());
  if (!(modifiers & (MOD_CONTROL | MOD_ALT | MOD_WIN)) && (vk < VK_F1 || vk > VK_F20)) {
    auto target = focused(host);
    if (target && (target.try_as<controls::TextBox>() || target.try_as<controls::PasswordBox>() || target.try_as<controls::RichEditBox>())) return;
  }
  if (dispatch(bar, application->roots, vk, modifiers, args.KeyStatus().WasKeyDown)) args.Handled(true);
}

std::shared_ptr<Bar> build(HWND hwnd, const Model& model) {
  if (model.roots.empty()) return nullptr;
  auto bar = std::make_shared<Bar>(hwnd);
  bar->panel.Orientation(controls::Orientation::Horizontal);
  controls::MenuBar menus{nullptr};
  for (const auto index : model.roots) {
    const auto& item = model.items[index];
    if (item.type == Type::SEPARATOR) {
      menus = nullptr;
      controls::Border space;
      space.Width(8);
      bar->panel.Children().Append(space);
    } else if (item.type == Type::SUBMENU) {
      if (!menus) {
        menus = controls::MenuBar();
        bar->panel.Children().Append(menus);
      }
      controls::MenuBarItem root;
      populate(bar, model, item.children, root.Items());
      bar->controls.emplace(index, root);
      apply(root, item);
      menus.Items().Append(root);
    } else {
      // MenuBarItem can only open a submenu. Keep a top-level command directly clickable.
      menus = nullptr;
      controls::Button button;
      onClick(button, bar, index);
      bar->controls.emplace(index, button);
      apply(button, item);
      bar->panel.Children().Append(button);
    }
  }
  const auto host = renderer::windowHost(hwnd);
  if (!host) return nullptr;
  const auto previous = windows.find(hwnd);
  if (previous != windows.end() && previous->second) bar->focus = previous->second->focus;
  if (auto target = focused(host); contentFocus(target, host)) bar->focus = winrt::make_weak(target);
  bar->gotFocus = host.GotFocus(winrt::auto_revoke, [weak = std::weak_ptr(bar)](auto&&, const mux::RoutedEventArgs& args) {
    try {
      if (auto current = weak.lock()) {
        auto target = args.OriginalSource().try_as<mux::DependencyObject>();
        if (contentFocus(target, renderer::windowHost(current->hwnd))) current->focus = winrt::make_weak(target);
      }
    } catch (...) {
      nitroui::UncaughtErrorReporter::report(ErrorSource::UICallback, std::current_exception());
    }
  });
  bar->keys = host.PreviewKeyDown(winrt::auto_revoke, [weak = std::weak_ptr(bar)](auto&&, const mux::Input::KeyRoutedEventArgs& args) {
    try {
      if (auto current = weak.lock()) handleKey(current, args);
    } catch (...) {
      nitroui::UncaughtErrorReporter::report(ErrorSource::UICallback, std::current_exception());
    }
  });
  return bar;
}

void install(HWND hwnd, const std::shared_ptr<Bar>& bar) {
  renderer::setWindowMenu(hwnd, bar ? bar->panel : controls::StackPanel{nullptr});
}

void replace(const std::shared_ptr<Model>& next) {
  // Build and validate every copy before removing any existing menu.
  std::map<HWND, std::shared_ptr<Bar>> bars;
  for (const auto& [hwnd, _] : windows) bars.emplace(hwnd, next ? build(hwnd, *next) : nullptr);
  try {
    for (const auto& [hwnd, bar] : bars) install(hwnd, bar);
  } catch (...) {
    for (const auto& [hwnd, bar] : windows) install(hwnd, bar);
    throw;
  }
  application = next;
  windows.swap(bars);
}

} // namespace

HWND activeWindow() {
  const auto current = GetActiveWindow();
  return windows.contains(current) ? current : mainWindow;
}

void attach(HWND hwnd, bool main) {
  if (main) mainWindow = hwnd;
  auto bar = application ? build(hwnd, *application) : nullptr;
  if (bar) install(hwnd, bar);
  windows.insert_or_assign(hwnd, std::move(bar));
}

void detach(HWND hwnd) noexcept {
  closePopup(hwnd);
  windows.erase(hwnd);
  if (mainWindow == hwnd) mainWindow = nullptr;
}

void teardown() {
  closePopup();
  windows.clear();
  mainWindow = nullptr;
  application.reset();
}

} // namespace menu

bool HybridDesktopMenu::dispatchShortcutForTesting(uint64_t window, const std::string& shortcut) {
  const auto found = menu::windows.find(reinterpret_cast<HWND>(window));
  if (found == menu::windows.end() || !found->second || !menu::application) return false;
  const auto bar = found->second;
  const auto key = parseAccelerator(shortcut);
  return menu::dispatch(bar, menu::application->roots, key.key, key.modifiers);
}

void HybridDesktopMenu::setApplicationMenu(const std::vector<FlatMenuItem>& items, bool mergeDefaultEditMenu, const OnClick& onClick) {
  menu::replace(menu::make(items, onClick, mergeDefaultEditMenu));
}

void HybridDesktopMenu::resetApplicationMenu() {
  if (menu::application) menu::replace(nullptr);
}

bool HybridDesktopMenu::updateMenuItem(const std::string& id, const std::optional<std::string>& label,
                                        const std::optional<bool>& enabled, const std::optional<bool>& checked) {
  const auto model = menu::application;
  if (!model) return false;
  const auto entry = model->byId.find(id);
  if (entry == model->byId.end()) return false;
  auto& item = model->items[entry->second];
  if (item.type == MenuItemType::SEPARATOR) return false;
  if (label) {
    menu::validateLabel(*label);
    item.label = *label;
  }
  if (enabled) item.enabled = *enabled;
  if (checked) item.checked = *checked;
  for (const auto& [_, bar] : menu::windows) {
    if (bar) menu::apply(bar->controls.at(entry->second), item);
  }
  return true;
}

void HybridDesktopMenu::setDockMenu(const std::vector<FlatMenuItem>&, const OnClick&) {
  throw std::runtime_error("DesktopMenu.setDockMenu is available only on macOS.");
}

void HybridDesktopMenu::clearDockMenu() {
  throw std::runtime_error("DesktopMenu.clearDockMenu is available only on macOS.");
}

} // namespace margelo::nitro::desktop
