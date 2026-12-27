#include "MenuRoles.hpp"
#include "DesktopWindows.hpp"
#include "NativeWindow.hpp"
#include <NitroDesktop/HybridDesktopApp.hpp>
#include <NitroUIRenderer/HybridWindow.hpp>
#include <NitroWindows/AppHost.hpp>
#include <stdexcept>

#undef DELETE

namespace margelo::nitro::desktop::menu {

using Role = MenuItemRole;
namespace mux = winrt::Microsoft::UI::Xaml;

RoleDefaults roleDefaults(Role role) {
  switch (role) {
    case Role::NONE: return {};
    case Role::HIDE: return {"Hide", ""};
    case Role::QUIT: return {"Exit", "Ctrl+Q"};
    case Role::UNDO: return {"Undo", "Ctrl+Z"};
    case Role::REDO: return {"Redo", "Ctrl+Y"};
    case Role::CUT: return {"Cut", "Ctrl+X"};
    case Role::COPY: return {"Copy", "Ctrl+C"};
    case Role::PASTE: return {"Paste", "Ctrl+V"};
    case Role::DELETE: return {"Delete", ""};
    case Role::SELECTALL: return {"Select All", "Ctrl+A"};
    case Role::CLOSE: return {"Close", "Ctrl+W"};
    case Role::MINIMIZE: return {"Minimize", ""};
    case Role::ZOOM: return {"Maximize or Restore", ""};
    case Role::TOGGLEFULLSCREEN: return {"Toggle Full Screen", "F11"};
    case Role::FRONT: return {"Bring All to Front", ""};
    case Role::ABOUT: throw std::invalid_argument("The 'about' menu role is available only on macOS.");
    case Role::HIDEOTHERS: throw std::invalid_argument("The 'hideOthers' menu role is available only on macOS.");
    case Role::UNHIDE: throw std::invalid_argument("The 'unhide' menu role is available only on macOS.");
  }
  throw std::invalid_argument("Unknown menu role.");
}

namespace {

void edit(Role role, HWND owner, const mux::DependencyObject& focus) {
  if (focus == nullptr) return;
  const auto box = focus.try_as<mux::Controls::TextBox>();
  // A menu can outlive its original focus target or the target can move to a different window.
  if (box == nullptr || !box.IsEnabled() || renderer::windowForRoot(box.XamlRoot()) != owner) return;
  if (box.IsReadOnly() && role != Role::COPY && role != Role::SELECTALL) return;
  switch (role) {
    case Role::UNDO:
      if (box.CanUndo()) box.Undo();
      break;
    case Role::REDO:
      if (box.CanRedo()) box.Redo();
      break;
    case Role::CUT:
      if (box.SelectionLength()) box.CutSelectionToClipboard();
      break;
    case Role::COPY:
      if (box.SelectionLength()) box.CopySelectionToClipboard();
      break;
    case Role::PASTE:
      if (box.CanPasteClipboardContent()) box.PasteFromClipboard();
      break;
    case Role::DELETE:
      if (box.SelectionLength()) box.SelectedText(L"");
      break;
    case Role::SELECTALL: box.SelectAll(); break;
    default: break;
  }
}

} // namespace

void performRole(Role role, HWND owner, const mux::DependencyObject& focus) {
  if (role == Role::QUIT) return HybridDesktopApp::quit();
  if (role == Role::HIDE) return HybridDesktopApp::hide();

  const auto root = windows::AppHost::rootWindow();
  const HWND main = root && !root->native().closed ? root->native().hwnd : nullptr;
  if (role == Role::FRONT) return app::bringDesktopWindowsToFront(main, owner);
  if (!owner) owner = main;
  if (!owner || (owner != main && !app::isDesktopWindow(owner))) return;
  switch (role) {
    case Role::CLOSE:
      // Use the same close path as the caption button, including close and quit vetoes.
      SendMessageW(owner, WM_CLOSE, 0, 0);
      break;
    case Role::MINIMIZE:
      if (GetWindowLongPtrW(owner, GWL_STYLE) & WS_MINIMIZEBOX) SendMessageW(owner, WM_SYSCOMMAND, SC_MINIMIZE, 0);
      break;
    case Role::ZOOM:
      if (GetWindowLongPtrW(owner, GWL_STYLE) & WS_MAXIMIZEBOX) {
        SendMessageW(owner, WM_SYSCOMMAND, IsZoomed(owner) ? SC_RESTORE : SC_MAXIMIZE, 0);
      }
      break;
    case Role::TOGGLEFULLSCREEN:
      if (owner == main) {
        using Kind = winrt::Microsoft::UI::Windowing::AppWindowPresenterKind;
        const auto window = root->native().window.AppWindow();
        window.SetPresenter(window.Presenter().Kind() == Kind::FullScreen ? Kind::Default : Kind::FullScreen);
      } else {
        app::toggleDesktopWindowFullscreen(owner);
      }
      break;
    default: edit(role, owner, focus); break;
  }
}

} // namespace margelo::nitro::desktop::menu
