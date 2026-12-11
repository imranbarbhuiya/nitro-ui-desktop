#pragma once
#include <NitroUIRenderer/HybridAppearanceStub.hpp>
#include <map>
#include <memory>

namespace margelo::nitro::renderer {

/**
 The app's light or dark theme: the system's app mode (Settings > Personalization > Colors) unless `setColorScheme`
 overrides it, with change events when either changes.
 */
class HybridAppearance final : public HybridAppearanceStub {
public:
  HybridAppearance();
  ~HybridAppearance() override;

  ColorSchemeName getColorScheme() override;
  ListenerSubscription addOnColorSchemeChangedListener(const Callback<void(ColorSchemeName)>& listener) override;
  void setColorScheme(ColorSchemeOverride colorScheme) override;

private:
  using Listeners = std::map<int, Callback<void(ColorSchemeName)>>;
  std::shared_ptr<Listeners> _listeners;
  int _nextListener = 1;
  int _themeListener = 0;
};

} // namespace margelo::nitro::renderer
