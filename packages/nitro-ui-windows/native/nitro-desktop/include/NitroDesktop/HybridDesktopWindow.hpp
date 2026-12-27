#pragma once

// wingdi.h defines TRANSPARENT, also a member of the generated TitleBarStyle enum.
#pragma push_macro("TRANSPARENT")
#undef TRANSPARENT
#include <NitroDesktop/HybridNativeDesktopWindowSpec.hpp>
#pragma pop_macro("TRANSPARENT")

namespace margelo::nitro::desktop {

struct DesktopWindowState;

/** The UI thread owns open windows independently of the lifetime of the JS wrapper. */
class HybridDesktopWindow final : public HybridNativeDesktopWindowSpec {
public:
  HybridDesktopWindow(const std::shared_ptr<renderer::HybridViewControllerSpec>& rootViewController, const DesktopWindowOptions& options);

  uintptr_t nativeHandle() const;
  std::string getId() override;
  std::string getTitle() override;
  void setTitle(const std::string& title) override;
  bool getIsVisible() override;
  bool getIsFocused() override;
  bool getIsFullscreen() override;
  bool getIsMinimized() override;
  bool getAlwaysOnTop() override;
  void setAlwaysOnTop(bool value) override;
  bool getResizable() override;
  void setResizable(bool value) override;
  bool getClosable() override;
  void setClosable(bool value) override;
  bool getMinimizable() override;
  void setMinimizable(bool value) override;
  WindowVibrancy getVibrancy() override;
  void setVibrancy(WindowVibrancy value) override;
  TitleBarStyle getTitleBarStyle() override;
  void setTitleBarStyle(TitleBarStyle value) override;

  WindowFrame getFrame() override;
  void setFrame(const WindowFrame& frame) override;
  void setSize(double width, double height) override;
  void setPosition(double x, double y) override;
  void setMinSize(double width, double height) override;
  void setMaxSize(double width, double height) override;
  void show() override;
  void hide() override;
  void focus() override;
  void minimize() override;
  void setFullscreen(bool value) override;
  void close() override;
  void destroy() override;

  DesktopSubscription addDragRegion(const std::shared_ptr<renderer::HybridViewSpec>& view) override;
  void setShouldCloseHandler(const std::optional<Callback<bool()>>& handler) override;
  DesktopSubscription addOnFocusListener(const Callback<void()>& listener) override;
  DesktopSubscription addOnBlurListener(const Callback<void()>& listener) override;
  DesktopSubscription addOnMoveListener(const Callback<void(const WindowPosition&)>& listener) override;
  DesktopSubscription addOnResizeListener(const Callback<void(const WindowSize&)>& listener) override;
  DesktopSubscription addOnCloseListener(const Callback<void()>& listener) override;
  DesktopSubscription addOnFullscreenChangeListener(const Callback<void(bool)>& listener) override;

  static void setLastWindowClosePolicy(LastWindowClosePolicy policy);
  static LastWindowClosePolicy getLastWindowClosePolicy();
  static double getOpenWindowCount();
  static double getLiveNativeWindowCount();
  static DesktopSubscription addWindowDragRegion(const std::shared_ptr<renderer::HybridViewSpec>& view);

private:
  std::shared_ptr<DesktopWindowState> active() const;
  std::string _id;
  std::weak_ptr<DesktopWindowState> _state;
};

} // namespace margelo::nitro::desktop
