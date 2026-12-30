#pragma once

#include "WinUI.hpp"
// After WinUI.hpp: the generated component header includes C++/WinRT, which needs <unknwn.h> first.
#include "NitroPanel.h"
#include <functional>
#include <memory>
#include <string_view>
#include <winrt/NitroWin.h>

namespace margelo::nitro::renderer {

struct GestureTracker;

/** The part of a control's template with this name, or nullptr before its template is applied. */
mux::FrameworkElement templatePart(const mux::DependencyObject& parent, std::wstring_view name);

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
  /** A scroll view's ScrollViewer, around `panel` (which holds the content). */
  mux::Controls::ScrollViewer scroller{nullptr};
  /** A scroll view's border, drawn above the scrolled content (`surface` keeps none, so it does not inset the viewport). */
  mux::Controls::Border overlay{nullptr};
  /** A text input's TextBox. */
  mux::Controls::TextBox textBox{nullptr};
  /** Pointer tracking for the view's gesture recognizers (Gestures.cpp), created with the first recognizer. */
  std::shared_ptr<GestureTracker> gestures;
  /** Subclass state that holds XAML (a tab bar, image loads), released with the rest on the UI thread. */
  std::shared_ptr<void> extension;
  /** What `clipsToBounds` clips: `element` unless set (a container with box shadows clips its content panel). */
  mux::UIElement clipped{nullptr};
  /** A container's box shadows and the content panel under them (ContainerView.cpp), released with the rest. */
  std::shared_ptr<void> shadows;
};

/**
 Runs `release` on the UI thread, which owns it from then on. It goes there in a heap box that only the queued task
 deletes, so a task the queue refuses or drops is destroyed as a bare pointer on the calling thread, never as the XAML
 it holds: the box is leaked instead. A refused box (the UI thread is gone, the process is exiting) is counted in
 `WinContext::releaseStats().leaked` and false is returned; a box the queue accepted but dropped at shutdown without
 running it leaks uncounted. Any thread.
 */
bool releaseOnUIThread(std::function<void()>&& release);

} // namespace margelo::nitro::renderer
