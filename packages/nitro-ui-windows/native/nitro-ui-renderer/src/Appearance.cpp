#include "Listeners.hpp"
#include "NativeWindow.hpp"
#include <NitroModules/WindowsUIThread.hpp>
#include <NitroUIRenderer/HybridAppearance.hpp>
#include <NitroUIRenderer/HybridWindow.hpp>
#include <NitroUIRenderer/WinView.hpp>

namespace margelo::nitro::renderer {

HybridAppearance::HybridAppearance() : _listeners(std::make_shared<Listeners>()) {
  std::weak_ptr<Listeners> weak = _listeners;
  _themeListener = WinContext::addThemeListener([weak](bool dark) {
    auto listeners = weak.lock();
    if (listeners == nullptr) {
      return;
    }
    const auto scheme = dark ? ColorSchemeName::DARK : ColorSchemeName::LIGHT;
    notify(listeners, scheme);
  });
}

HybridAppearance::~HybridAppearance() {
  // The theme listener list belongs to the UI thread; Hermes may finalize this object elsewhere.
  const int id = _themeListener;
  if (GetCurrentThreadId() == nitro::windows::uiThreadId()) {
    WinContext::removeThemeListener(id);
  } else {
    nitro::windows::enqueueOnUIThread([id] { WinContext::removeThemeListener(id); });
  }
}

ColorSchemeName HybridAppearance::getColorScheme() {
  return WinContext::isDark() ? ColorSchemeName::DARK : ColorSchemeName::LIGHT;
}

ListenerSubscription HybridAppearance::addOnColorSchemeChangedListener(const Callback<void(ColorSchemeName)>& listener) {
  return subscribe(_listeners, _nextListener++, listener);
}

void HybridAppearance::setColorScheme(ColorSchemeOverride colorScheme) {
  switch (colorScheme) {
    case ColorSchemeOverride::LIGHT:
      HybridWindow::setThemeOverride(false);
      break;
    case ColorSchemeOverride::DARK:
      HybridWindow::setThemeOverride(true);
      break;
    case ColorSchemeOverride::AUTO:
      HybridWindow::setThemeOverride(std::nullopt);
      break;
  }
}

} // namespace margelo::nitro::renderer
