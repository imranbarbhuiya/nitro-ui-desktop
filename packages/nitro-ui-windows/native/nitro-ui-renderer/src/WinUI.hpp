// The WinUI 3 headers every renderer source needs, and the XAML state behind the public renderer classes.
//
// The generated CMakeLists precompiles this header for nitro-ui-windows' WinUI sources, so keep it to the projection
// headers and small inline helpers. Public headers (include/NitroUIRenderer/*.hpp) never include it: the generated
// bindings include them, and they must compile without <windows.h> or C++/WinRT.
#pragma once

#include <NitroWindows/Prelude.h>
#include <unknwn.h>

#include <winrt/Windows.Foundation.h>
#include <winrt/Windows.Foundation.Collections.h>
#include <winrt/Windows.Graphics.h>
#include <winrt/Windows.Storage.Streams.h>
#include <winrt/Windows.UI.h>
#include <winrt/Windows.UI.ViewManagement.h>
#include <winrt/Windows.UI.Xaml.Interop.h>
#include <winrt/Microsoft.UI.h>
#include <winrt/Microsoft.UI.Dispatching.h>
#include <winrt/Microsoft.UI.Input.h>
#include <winrt/Microsoft.UI.Text.h>
#include <winrt/Microsoft.UI.Windowing.h>
#include <winrt/Microsoft.UI.Xaml.h>
#include <winrt/Microsoft.UI.Xaml.Automation.h>
#include <winrt/Microsoft.UI.Xaml.Automation.Peers.h>
#include <winrt/Microsoft.UI.Xaml.Automation.Provider.h>
#include <winrt/Microsoft.UI.Xaml.Controls.h>
#include <winrt/Microsoft.UI.Xaml.Controls.Primitives.h>
#include <winrt/Microsoft.UI.Xaml.Input.h>
#include <winrt/Microsoft.UI.Xaml.Markup.h>
#include <winrt/Microsoft.UI.Xaml.Media.h>
#include <winrt/Microsoft.UI.Xaml.Media.Imaging.h>
#include <winrt/Microsoft.UI.Xaml.XamlTypeInfo.h>

#include <microsoft.ui.xaml.window.h> // IWindowNative

#include <NitroUIErrors/UncaughtErrorReporter.hpp>

#include <chrono>
#include <cstdint>
#include <string>

namespace margelo::nitro::renderer {

namespace mux = winrt::Microsoft::UI::Xaml;

/** A NitroUI color (`0xRRGGBBAA` as a double) as a XAML color. */
inline winrt::Windows::UI::Color toColor(double packed) {
  const auto value = static_cast<uint32_t>(static_cast<uint64_t>(packed));
  return winrt::Windows::UI::Color{static_cast<uint8_t>(value & 0xff), static_cast<uint8_t>(value >> 24),
                                   static_cast<uint8_t>((value >> 16) & 0xff), static_cast<uint8_t>((value >> 8) & 0xff)};
}

inline mux::Media::SolidColorBrush toBrush(double packed) {
  return mux::Media::SolidColorBrush(toColor(packed));
}

inline winrt::hstring toHString(const std::string& utf8) {
  return winrt::to_hstring(utf8);
}

inline std::string toUtf8(winrt::hstring const& text) {
  return winrt::to_string(text);
}

/** The HWND behind a WinUI window. */
inline HWND windowHandle(const mux::Window& window) {
  HWND hwnd = nullptr;
  winrt::check_hresult(window.as<IWindowNative>()->get_WindowHandle(&hwnd));
  return hwnd;
}

/** Milliseconds on a clock that never goes back. */
inline double nowMs() {
  return std::chrono::duration<double, std::milli>(std::chrono::steady_clock::now().time_since_epoch()).count();
}

/** Gives the error being handled to the app's error handler. */
inline void report() {
  nitroui::UncaughtErrorReporter::report(ErrorSource::UICallback, std::current_exception());
}

/** Whether `ancestor` is `node` or one of its visual parents. */
inline bool within(mux::DependencyObject node, const mux::DependencyObject& ancestor) {
  for (; node != nullptr; node = mux::Media::VisualTreeHelper::GetParent(node)) {
    if (node == ancestor) {
      return true;
    }
  }
  return false;
}

/** Takes `element` out of the panel it is in; false when it is in none. */
inline bool detachFromPanel(const mux::FrameworkElement& element) {
  const auto parent = mux::Media::VisualTreeHelper::GetParent(element).try_as<mux::Controls::Panel>();
  uint32_t index = 0;
  if (parent == nullptr || !parent.Children().IndexOf(element, index)) {
    return false;
  }
  parent.Children().RemoveAt(index);
  return true;
}

} // namespace margelo::nitro::renderer
