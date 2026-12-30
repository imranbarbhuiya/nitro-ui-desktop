#include "Attachment.hpp"
#include "MenuModel.hpp"
#include "NativeElement.hpp"
#include "NativeWindow.hpp"
#include <NitroDesktop/HybridDesktopApp.hpp>
#include <NitroUIErrors/UncaughtErrorReporter.hpp>
#include <NitroModules/WindowsUIThread.hpp>
#include <NitroUIRenderer/WinView.hpp>
#include <cmath>
#include <limits>
#include <stdexcept>

namespace margelo::nitro::desktop {
namespace menu {
namespace {

using Handle = std::unique_ptr<std::remove_pointer_t<HMENU>, decltype(&DestroyMenu)>;
using Type = MenuItemType;
namespace mux = renderer::mux;

Handle nativeMenu(const Model& model, const std::vector<size_t>& entries) {
  Handle result(CreatePopupMenu(), DestroyMenu);
  if (!result) throw std::runtime_error("Could not create a popup menu.");
  for (const auto index : entries) {
    const auto& item = model.items[index];
    if (item.type == Type::SEPARATOR) {
      winrt::check_bool(AppendMenuW(result.get(), MF_SEPARATOR, 0, nullptr));
      continue;
    }
    std::wstring text;
    for (const auto c : winrt::to_hstring(item.label)) {
      if (c == L'&') text += L'&'; // Win32 uses a single ampersand to mark a mnemonic.
      text += c;
    }
    if (!item.shortcut.empty()) {
      text += L'\t';
      text += winrt::to_hstring(item.shortcut);
    }
    const UINT flags = (item.checked ? MF_CHECKED : 0) | (item.enabled ? 0 : MF_GRAYED);
    if (item.type == Type::SUBMENU) {
      auto submenu = nativeMenu(model, item.children);
      winrt::check_bool(AppendMenuW(result.get(), flags | MF_POPUP, reinterpret_cast<UINT_PTR>(submenu.get()), text.c_str()));
      submenu.release(); // DestroyMenu owns submenus after a successful append.
    } else {
      winrt::check_bool(AppendMenuW(result.get(), flags, index + 1, text.c_str()));
    }
  }
  return result;
}

struct Popup {
  uint64_t serial;
  HWND owner;
  HWND target;
  POINT point;
  std::shared_ptr<Model> model;
  winrt::weak_ref<mux::DependencyObject> focus;
  Handle handle;
  bool tracking = false;
};

uint64_t serial = 0;
std::unique_ptr<Popup> current;

void track(uint64_t id) {
  if (!current || current->serial != id) return;
  const auto hwnd = current->owner;
  const auto point = current->point;
  if (!IsWindow(hwnd)) {
    current.reset();
    return;
  }
  // Enter the modal menu loop with only the HMENU on the stack. It can dispatch a runtime
  // reload, window close or tray removal, all of which must release the JS callback immediately.
  auto handle = std::move(current->handle);
  if (hwnd != current->target) SetForegroundWindow(hwnd);
  if (!current || current->serial != id) return;
  current->tracking = true;
  const UINT command = TrackPopupMenuEx(handle.get(), TPM_RETURNCMD | TPM_RIGHTBUTTON, point.x, point.y, hwnd, nullptr);
  if (IsWindow(hwnd)) PostMessageW(hwnd, WM_NULL, 0, 0);
  if (!current || current->serial != id) return;
  auto selection = std::move(current);
  if (!command && hwnd != selection->target && GetForegroundWindow() == hwnd) {
    SendMessageW(hwnd, trayMenuCancelled, 0, 0);
  }
  if (command && command <= selection->model->items.size()) {
    selection->model->invoke(command - 1, selection->target, selection->focus.get());
  }
}

LONG pixel(double points, double scale) {
  const auto value = points * scale;
  if (!std::isfinite(value) || std::abs(value) > std::numeric_limits<LONG>::max() / 2) {
    throw std::invalid_argument("Context menu coordinates are out of range.");
  }
  return std::lround(value);
}

} // namespace

void closePopup(HWND owner) {
  if (!current || (owner && current->owner != owner && current->target != owner)) return;
  const bool tracking = current->tracking;
  current.reset();
  if (tracking) EndMenu();
}

void dismiss(const std::shared_ptr<Model>& model) {
  if (current && current->model == model) closePopup();
}

void popup(const std::shared_ptr<Model>& model, HWND owner, POINT screenPoint) {
  if (model->roots.empty()) return;
  if (!owner || !IsWindow(owner)) throw std::runtime_error("A context menu needs an open window.");
  const auto target = renderer::windowHost(owner) ? owner : activeWindow();
  auto host = renderer::windowHost(target);
  winrt::weak_ref<mux::DependencyObject> focused;
  if (host && host.XamlRoot()) {
    if (auto element = mux::Input::FocusManager::GetFocusedElement(host.XamlRoot()).try_as<mux::DependencyObject>()) {
      focused = winrt::make_weak(element);
    }
  }
  auto handle = nativeMenu(*model, model->roots);
  closePopup();
  const auto id = ++serial;
  current = std::make_unique<Popup>(Popup{id, owner, target, screenPoint, model, focused, std::move(handle)});
  // Return from the Hermes call first. A nested message loop must never run with JS on the stack.
  if (!windows::enqueueOnUIThread([id] {
    try {
      track(id);
    } catch (...) {
      nitroui::UncaughtErrorReporter::report(ErrorSource::UICallback, std::current_exception());
    }
  })) {
    current.reset();
    throw std::runtime_error("Could not schedule the popup menu.");
  }
}

} // namespace menu

void HybridDesktopMenu::showContextMenu(const std::vector<FlatMenuItem>& items, double x, double y,
                                        const std::optional<std::shared_ptr<renderer::HybridViewSpec>>& view,
                                        const OnClick& onClick) {
  auto model = menu::make(items, onClick);
  auto hwnd = menu::activeWindow();
  POINT point{};
  if (view) {
    const auto target = std::dynamic_pointer_cast<renderer::WinView>(*view);
    if (!target) throw std::invalid_argument("A context menu needs a Windows view.");
    auto element = target->native().element;
    auto root = element.XamlRoot();
    hwnd = renderer::windowForRoot(root);
    if (!hwnd || !inWindowTree(element)) throw std::invalid_argument("The context menu view is not in a window.");
    const auto offset = element.TransformToVisual(nullptr).TransformPoint({static_cast<float>(x), static_cast<float>(y)});
    point = {menu::pixel(offset.X, root.RasterizationScale()), menu::pixel(offset.Y, root.RasterizationScale())};
    winrt::check_bool(ClientToScreen(hwnd, &point));
  } else {
    auto scale = GetDpiForWindow(hwnd) / 96.0;
    for (const auto& screen : HybridDesktopApp::getScreens()) {
      const auto& rect = screen.frame;
      if (x >= rect.x && x < rect.x + rect.width && y >= rect.y && y < rect.y + rect.height) {
        if (screen.scaleFactor == GetDpiForWindow(hwnd) / 96.0) {
          scale = screen.scaleFactor;
          break;
        }
        scale = screen.scaleFactor;
      }
    }
    point = {menu::pixel(x, scale), menu::pixel(y, scale)};
  }
  menu::popup(model, hwnd, point);
}

} // namespace margelo::nitro::desktop
