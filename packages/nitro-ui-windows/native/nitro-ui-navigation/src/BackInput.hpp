// The back input the stack and the split share.
#pragma once

#include "WinUI.hpp"
#include <NitroUIRenderer/HybridWindow.hpp>
#include <cstdint>

namespace margelo::nitro::navigation {

namespace mux = winrt::Microsoft::UI::Xaml;

/** Alt is down, as in the window's key listeners: AltGr is no Alt. */
inline bool altDown() {
  return (GetKeyState(VK_MENU) & 0x8000) != 0 && !renderer::HybridWindow::altGrDown();
}

/**
 The mouse's back button. A press reaches the innermost navigator under the pointer first, and the outer ones see it too
 (they take handled presses, as views that handle presses themselves mark theirs). The first navigator that pops takes
 the press (`take`); the outer ones then skip it, so a nested stack and the navigator around it do not both pop.
 UI thread.
 */
struct MouseBack {
  uint32_t pointer = 0;
  uint64_t timestamp = 0;
  bool taken = false;

  static MouseBack& last() {
    static MouseBack press;
    return press;
  }

  /** Whether `args` is a press of the mouse's back button that no navigator took yet. */
  static bool untaken(const mux::Input::PointerRoutedEventArgs& args, const mux::UIElement& sender) {
    const auto point = args.GetCurrentPoint(sender);
    if (!point.Properties().IsXButton1Pressed()) {
      return false;
    }
    const auto& press = last();
    return !(press.taken && press.pointer == point.PointerId() && press.timestamp == point.Timestamp());
  }

  /** A navigator popped for this press. */
  static void take(const mux::Input::PointerRoutedEventArgs& args, const mux::UIElement& sender) {
    const auto point = args.GetCurrentPoint(sender);
    last() = {point.PointerId(), point.Timestamp(), true};
    args.Handled(true);
  }
};

} // namespace margelo::nitro::navigation
