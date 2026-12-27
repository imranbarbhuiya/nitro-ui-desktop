#include "NativeWindow.hpp"
#include <NitroUIErrors/UncaughtErrorReporter.hpp>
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
    auto snapshot = *listeners;
    for (auto& [id, listener] : snapshot) {
      try {
        listener.callSync(scheme);
      } catch (...) {
        nitroui::UncaughtErrorReporter::report(ErrorSource::UICallback, std::current_exception());
      }
    }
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
  const int id = _nextListener++;
  _listeners->insert_or_assign(id, listener);
  std::weak_ptr<Listeners> weak = _listeners;
  return ListenerSubscription(Callback<void()>::make([weak, id] {
    if (auto listeners = weak.lock()) {
      listeners->erase(id);
    }
  }));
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
