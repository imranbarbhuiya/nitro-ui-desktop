#pragma once

#include "WinUI.hpp"
// After WinUI.hpp: the generated component header includes C++/WinRT, which needs <unknwn.h> first.
#include "NitroPanel.h"
#include <memory>
#include <winrt/NitroWin.h>

namespace margelo::nitro::renderer {

/**
 The XAML side of a `WinView`. Lives on the UI thread: `~WinView` moves it into a UI-thread task, so everything that
 references XAML (elements, brushes, event revokers) belongs here, never in a view's own members.
 */
struct NativeElement {
  /** What the parent panel holds and arranges at the view's frame. */
  mux::FrameworkElement element{nullptr};
  /** The panel children go into (containers only). Usually `element` itself. */
  winrt::NitroWin::NitroPanel panel{nullptr};
  /** Draws background, border and corner radius: the panel of a container, a wrapper Grid around a label or image. */
  mux::Controls::Grid surface{nullptr};
  mux::Controls::TextBlock text{nullptr};
  mux::Controls::Image image{nullptr};
  mux::UIElement::PointerPressed_revoker pressed;
  mux::UIElement::PointerReleased_revoker released;
  mux::UIElement::PointerCaptureLost_revoker captureLost;
  mux::UIElement::PointerCanceled_revoker canceled;
  bool isPressed = false;
  /** Subclass state that holds XAML (a tab bar, image loads), released with the rest on the UI thread. */
  std::shared_ptr<void> extension;
};

} // namespace margelo::nitro::renderer
