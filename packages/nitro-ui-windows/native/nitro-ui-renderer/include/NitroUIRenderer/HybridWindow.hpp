#pragma once
#include <NitroUIRenderer/HybridViewController.hpp>
#include <NitroUIRenderer/HybridWindowSceneSpec.hpp>
#include <NitroUIRenderer/HybridWindowStub.hpp>
#include <functional>
#include <map>
#include <memory>
#include <optional>
#include <string>

namespace margelo::nitro::renderer {

struct NativeWindow;

/** A WinUI 3 `Window` whose content is the root view controller's view. Splash screens are not implemented. */
class HybridWindow final : public HybridWindowStub {
public:
  HybridWindow(const std::shared_ptr<HybridWindowSceneSpec>& scene, const std::shared_ptr<HybridViewControllerSpec>& rootViewController);
  /** An auxiliary window. Its placement and lifetime belong to the desktop API, independent of the host window. */
  explicit HybridWindow(const std::shared_ptr<HybridViewControllerSpec>& rootViewController);
  ~HybridWindow() override;

  std::shared_ptr<HybridScreenSpec> getScreen() override;
  void makeKeyAndVisible() override;
  void showSplashScreen(const std::string&) override {}
  void hideSplashScreen() override {}
  ListenerSubscription addOnClosedListener(const Callback<void()>& listener) override;
  /**
   Runs the closed listeners, once: after the native window closed, or right before the host closes it for a reload.
   They unmount the window's React root, so the runtime must still exist. UI thread.
   */
  void notifyClosed();

  const std::shared_ptr<HybridViewController>& controller() const {
    return _controller;
  }
  NativeWindow& native() {
    return *_native;
  }
  /** Emulates another display scale (content scale + RasterizationScale), growing the window like WM_DPICHANGED. */
  void setTestScale(double scale);
  /** For tests: treats the keyboard layout as having AltGr (true) or not (false), or as it is (nullopt). */
  static void setTestLayoutHasAltGr(std::optional<bool> hasAltGr);
  /** Whether the current keyboard layout has AltGr: a character it types with Ctrl+Alt (right Alt). */
  static bool layoutHasAltGr();
  /**
   Whether AltGr (right Alt on layouts that have it) is down. It arrives as left Ctrl and right Alt, but it types
   characters (`@` on a German layout) and is not a modifier of shortcuts. On a layout without AltGr (US English), left
   Ctrl with right Alt is Ctrl+Alt.
   */
  static bool altGrDown();
  /** Resizes the client area, in points at the current scale. */
  void resizeClient(double width, double height);
  /** Closes the native window. Only the host window signals runtime teardown. */
  void close();
  /** The display scale the window's XamlRoot reports (1.0 = 96 DPI). */
  double systemScale() const;
  /** Refresh layout after placing a hidden window, before its XamlRoot can report DPI changes. */
  void updateScale();

  /**
   Where a window is on the desktop: its restored frame (workspace coordinates, physical pixels), whether it is maximized
   (or, minimized, restores to maximized), whether it is minimized, and the frame it actually has on screen (screen
   coordinates; differs from the restored one when the window is snapped).
   */
  struct Placement {
    int32_t left = 0;
    int32_t top = 0;
    int32_t right = 0;
    int32_t bottom = 0;
    bool maximized = false;
    bool minimized = false;
    int32_t shownLeft = 0;
    int32_t shownTop = 0;
    int32_t shownRight = 0;
    int32_t shownBottom = 0;
  };
  Placement placement() const;
  /** The next host window shown (`makeKeyAndVisible`) takes this placement, such as the window a runtime reload replaced. */
  static void setNextPlacement(std::optional<Placement> placement);

  /** The title and the initial client size (points) of windows created from now on. Set by the host. */
  static void setDefaults(std::wstring title, double width, double height);
  /** Invoked once, on the UI thread, after the host window closed. */
  static void setOnClosed(std::function<void()> onClosed);
  /** Applies `Appearance.setColorScheme` to every open window (`std::nullopt` follows the system). */
  static void setThemeOverride(std::optional<bool> dark);
  static std::optional<bool> themeOverride();

private:
  void hostSizeChanged();

  std::shared_ptr<NativeWindow> _native;
  std::shared_ptr<HybridViewController> _controller;
  std::weak_ptr<HybridWindowSceneSpec> _scene;
  std::shared_ptr<std::map<int, Callback<void()>>> _closedListeners = std::make_shared<std::map<int, Callback<void()>>>();
  int _nextClosedListener = 1;
};

} // namespace margelo::nitro::renderer
