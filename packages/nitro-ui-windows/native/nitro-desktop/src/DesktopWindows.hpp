#pragma once

#include "WinUI.hpp"
#include <memory>
#include <windows.h>

namespace margelo::nitro::desktop::app {

void closeDesktopWindows();
void detachViewAttachments() noexcept;
bool keepHostForDesktopWindows();
void quitIfLastWindowClosed();
bool isDesktopWindow(HWND hwnd);
void toggleDesktopWindowFullscreen(HWND hwnd);
void bringDesktopWindowsToFront(HWND main, HWND owner);

/** Moves the window around `element` with the mouse pressed on it, unless something inside it took the press. */
class WindowDrag {
public:
  explicit WindowDrag(const renderer::mux::UIElement& element);
  ~WindowDrag() {
    end();
  }
  WindowDrag(const WindowDrag&) = delete;
  WindowDrag& operator=(const WindowDrag&) = delete;
  /** Ends a drag that is still on, before the element leaves the window and hears nothing of the release. */
  void end();

private:
  static void forward(HWND hwnd, UINT message, WPARAM keys);

  /** The window that moves, or nullptr. */
  std::shared_ptr<HWND> _moving = std::make_shared<HWND>(nullptr);
  renderer::mux::UIElement::PointerPressed_revoker _pressed;
  renderer::mux::UIElement::PointerMoved_revoker _moved;
  renderer::mux::UIElement::PointerReleased_revoker _released;
  renderer::mux::UIElement::PointerCaptureLost_revoker _lost;
};

} // namespace margelo::nitro::desktop::app
