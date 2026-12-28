#pragma once

#include "WinUI.hpp"
#include <NitroUIRenderer/HandlerOwner.hpp>
#include <winrt/Windows.System.h>
#include <atomic>

namespace margelo::nitro::renderer {

class HybridWindow;

/** The XAML side of a `HybridWindow`. Released on the UI thread, like `NativeElement`. */
struct NativeWindow {
  mux::Window window{nullptr};
  /** The window content: a Grid holding the root view, drawing the theme background behind it. */
  mux::Controls::Grid host{nullptr};
  /** Created on first use, below any sheets and the dev tools. */
  mux::Controls::ContentControl menuSlot{nullptr};
  /** Under the menu, for the desktop package's window toolbar. Created on first use too. */
  mux::Controls::ContentControl toolbarSlot{nullptr};
  HWND hwnd = nullptr;
  /** The window, cleared by its destructor (on any thread) so event handlers stop reaching it. */
  HandlerOwner<HybridWindow> owner;
  bool auxiliary = false;
  bool transparentBackground = false;
  double testScale = 1.0;
  bool closed = false;
  mux::Window::Closed_revoker closedRevoker;
  mux::SizeChangedEventHandler resizeContent{nullptr};
  mux::FrameworkElement::SizeChanged_revoker sizeChanged;
  mux::FrameworkElement::SizeChanged_revoker menuSizeChanged;
  mux::FrameworkElement::SizeChanged_revoker toolbarSizeChanged;
  mux::FrameworkElement::Loaded_revoker loaded;
  mux::FrameworkElement::ActualThemeChanged_revoker actualThemeChanged;
  mux::UIElement::PreviewKeyDown_revoker previewKeyDown;
  mux::XamlRoot::Changed_revoker xamlRootChanged;
  winrt::Windows::UI::ViewManagement::UISettings settings{nullptr};
  winrt::event_token colorValuesChanged{};
};

/** The open window containing this XAML tree, or nullptr for a detached view. UI thread only. */
HWND windowForRoot(const mux::XamlRoot& root);

/** The window's full content grid, or nullptr if the window is gone. UI thread only. */
mux::Controls::Grid windowHost(HWND hwnd);
/** Mounts a menu above the root view, or removes it for nullptr. UI thread only. */
void setWindowMenu(HWND hwnd, const mux::FrameworkElement& bar);
/** Mounts a toolbar between the menu and the root view, or removes it for nullptr. UI thread only. */
void setWindowToolbar(HWND hwnd, const mux::FrameworkElement& bar);
/** What the window's toolbar slot shows, or nullptr. */
mux::FrameworkElement windowToolbar(HWND hwnd);
/** Keeps the menu, or a toolbar without one above it, clear of the caption buttons after a title bar or display change. */
void updateWindowMenuInsets(HWND hwnd);
/** The menu slot, if the window has one. A modal sheet disables its controls as a group. */
mux::Controls::ContentControl windowMenuSlot(const mux::Controls::Grid& host);
/** The toolbar slot, if the window has one: under a sheet it is disabled like the menu. */
mux::Controls::ContentControl windowToolbarSlot(const mux::Controls::Grid& host);
/** Whether WinUI needs this key for the focused menu, before controller listeners or menu shortcuts. */
bool isMenuNavigationKey(const mux::DependencyObject& source, const mux::Controls::Grid& host, winrt::Windows::System::VirtualKey key);

/** The extra scale used for the window's content and its sheets by the renderer's scale tests. */
double windowTestScale(const mux::Controls::Grid& host);

/** Whether Windows' app mode (Settings > Personalization > Colors) is dark. Any thread. */
bool systemPrefersDark();

} // namespace margelo::nitro::renderer
