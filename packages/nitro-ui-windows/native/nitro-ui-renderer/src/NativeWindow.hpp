#pragma once

#include "WinUI.hpp"
#include <NitroUIRenderer/HandlerOwner.hpp>
#include <atomic>

namespace margelo::nitro::renderer {

class HybridWindow;

/** The XAML side of a `HybridWindow`. Released on the UI thread, like `NativeElement`. */
struct NativeWindow {
  mux::Window window{nullptr};
  /** The window content: a Grid holding the root view, drawing the theme background behind it. */
  mux::Controls::Grid host{nullptr};
  HWND hwnd = nullptr;
  /** The window, cleared by its destructor (on any thread) so event handlers stop reaching it. */
  HandlerOwner<HybridWindow> owner;
  bool auxiliary = false;
  bool transparentBackground = false;
  double testScale = 1.0;
  bool closed = false;
  mux::Window::Closed_revoker closedRevoker;
  mux::FrameworkElement::SizeChanged_revoker sizeChanged;
  mux::FrameworkElement::Loaded_revoker loaded;
  mux::FrameworkElement::ActualThemeChanged_revoker actualThemeChanged;
  mux::UIElement::PreviewKeyDown_revoker previewKeyDown;
  mux::XamlRoot::Changed_revoker xamlRootChanged;
  winrt::Windows::UI::ViewManagement::UISettings settings{nullptr};
  winrt::event_token colorValuesChanged{};
};

/** The open window containing this XAML tree, or nullptr for a detached view. UI thread only. */
HWND windowForRoot(const mux::XamlRoot& root);

/** The extra scale used for the window's content and its sheets by the renderer's scale tests. */
double windowTestScale(const mux::Controls::Grid& host);

/** Whether Windows' app mode (Settings > Personalization > Colors) is dark. Any thread. */
bool systemPrefersDark();

} // namespace margelo::nitro::renderer
