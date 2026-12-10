#pragma once
#include <NitroUIRenderer/HybridViewController.hpp>
#include <NitroUIRenderer/HybridWindowSceneSpec.hpp>
#include <NitroUIRenderer/HybridWindowStub.hpp>
#include <functional>
#include <memory>
#include <string>

namespace margelo::nitro::renderer {

struct NativeWindow;

/** A WinUI 3 `Window` whose content is the root view controller's view. Splash screens are not implemented. */
class HybridWindow final : public HybridWindowStub {
public:
  HybridWindow(const std::shared_ptr<HybridWindowSceneSpec>& scene, const std::shared_ptr<HybridViewControllerSpec>& rootViewController);
  ~HybridWindow() override;

  std::shared_ptr<HybridScreenSpec> getScreen() override;
  void makeKeyAndVisible() override;
  void showSplashScreen(const std::string&) override {}
  void hideSplashScreen() override {}

  const std::shared_ptr<HybridViewController>& controller() const {
    return _controller;
  }
  NativeWindow& native() {
    return *_native;
  }
  /** Emulates another display scale (content scale + RasterizationScale), growing the window like WM_DPICHANGED. */
  void setTestScale(double scale);
  /** Resizes the client area, in points at the current scale. */
  void resizeClient(double width, double height);
  /** Closes the native window. The host tears the runtime down after it closed. */
  void close();
  /** The display scale the window's XamlRoot reports (1.0 = 96 DPI). */
  double systemScale() const;

  /** The title and the initial client size (points) of windows created from now on. Set by the host. */
  static void setDefaults(std::wstring title, double width, double height);
  /** Invoked once, on the UI thread, after the first window closed. */
  static void setOnClosed(std::function<void()> onClosed);
  /** Applies `Appearance.setColorScheme` to every open window (`std::nullopt` follows the system). */
  static void setThemeOverride(std::optional<bool> dark);
  static std::optional<bool> themeOverride();

private:
  void updateScale();
  void hostSizeChanged();

  std::unique_ptr<NativeWindow> _native;
  std::shared_ptr<HybridViewController> _controller;
  std::weak_ptr<HybridWindowSceneSpec> _scene;
};

} // namespace margelo::nitro::renderer
