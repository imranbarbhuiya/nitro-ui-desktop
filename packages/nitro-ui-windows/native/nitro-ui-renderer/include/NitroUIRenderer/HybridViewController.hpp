#pragma once
#include <NitroUIRenderer/HybridContainerView.hpp>
#include <NitroUIRenderer/HybridViewControllerStub.hpp>
#include <map>
#include <memory>

namespace margelo::nitro::renderer {

/**
 Owns a root container view sized by whoever hosts the controller: a window's content area, or a tab navigator's
 content area for a screen. `present` and `dismiss` are not implemented yet.
 */
class HybridViewController final : public HybridViewControllerStub {
public:
  HybridViewController();

  std::shared_ptr<HybridViewSpec> getView() override;
  double getKeyboardInset() override {
    return 0;
  }
  ListenerSubscription addOnKeyboardInsetChangedListener(const Callback<void(double)>& listener) override;
  ListenerSubscription addOnSafeAreaInsetsChangedListener(const Callback<void(const EdgeInsets&)>& listener) override;
  ListenerSubscription addOnSizeChangedListener(const Callback<void(const Size&)>& listener) override;
  ListenerSubscription addOnKeyPressedListener(const std::string& key, const std::vector<ModifierKey>& modifiers,
                                               const Callback<void()>& onPress) override;

  const std::shared_ptr<HybridContainerView>& rootView() const {
    return _view;
  }
  /** Sets the root view's size in points and notifies size listeners when it changed. UI thread. */
  void setSize(double width, double height);
  /** Runs the size listeners again, such as after the display scale changed. */
  void notifySizeChanged();

private:
  std::shared_ptr<HybridContainerView> _view;
  std::shared_ptr<std::map<int, Callback<void(const Size&)>>> _sizeListeners;
  int _nextListener = 1;
};

} // namespace margelo::nitro::renderer
