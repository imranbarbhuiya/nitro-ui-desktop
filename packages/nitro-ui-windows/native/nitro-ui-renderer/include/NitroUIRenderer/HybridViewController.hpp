#pragma once
#include <NitroUIRenderer/HybridContainerView.hpp>
#include <NitroUIRenderer/HybridViewControllerStub.hpp>
#include <functional>
#include <map>
#include <memory>

namespace margelo::nitro::renderer {

class HybridWindow;
class SheetHost;

/**
 Owns a root container view sized by whoever hosts the controller: a window's content area, a tab navigator's or a
 stack's content area for a screen, or a sheet for a presented controller.

 `present` shows another controller in a sheet over the window (SheetHost.hpp), on top of anything this one presents
 already; `dismiss` closes what this controller presents, or, when it presents nothing, the sheet it is shown in. Each
 completion runs exactly once: after the transition, at once when there is nothing to do, and at a reload or the exit
 while the runtime still exists.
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
  void present(const std::shared_ptr<HybridViewControllerSpec>& other, bool animated, const Callback<void()>& completion) override;
  void dismiss(bool animated, const Callback<void()>& completion) override;

  /** The controller this one presents, and the one that presented this one. UI thread. */
  std::shared_ptr<HybridViewController> presentedController() const {
    return _presented;
  }
  std::shared_ptr<HybridViewController> presentingController() const {
    return _presenting.lock();
  }

  const std::shared_ptr<HybridContainerView>& rootView() const {
    return _view;
  }
  /**
   The view this controller is shown as, when that is not its root view: a navigator's screen, the view in the window
   (the root view only carries the size the navigator gives the screen). Key listeners and `present` go by it.
   */
  void setShownAs(const std::shared_ptr<WinView>& view) {
    _shownAs = view;
  }
  /** The view the controller is shown as: the one set with `setShownAs` while it exists, or the root view. */
  std::shared_ptr<WinView> shownView() const;
  /** Sets the root view's size in points and notifies size listeners when it changed. UI thread. */
  void setSize(double width, double height);
  /** Runs the size listeners again, such as after the display scale changed. */
  void notifySizeChanged();

  /** Modifier keys of a key press. The Windows key never takes part: the shell owns its shortcuts. */
  enum KeyModifiers : uint8_t { kControl = 1, kAlt = 2, kShift = 4 };
  /**
   Offers a key press in `window` to the key listeners of the controllers shown in it, the deepest first (a tab's screen
   before the window's root), and runs the listeners of the first one with a match. `key` is a listener's key name.
   Returns whether any ran. UI thread.
   */
  static bool dispatchKey(HybridWindow& window, const std::string& key, uint8_t modifiers);

  /** `present` and `dismiss` completions: taken, run, and run again (never, if each runs exactly once). For tests. */
  struct CompletionStats {
    size_t requested = 0;
    size_t run = 0;
    size_t repeated = 0;
  };
  static CompletionStats completionStats();

private:
  /** Closes the sheets of `bottom` and of every controller it presents, the topmost first, then runs `done`. */
  static void closeChain(const std::shared_ptr<HybridViewController>& bottom, bool animated, std::function<void()> done);

  std::shared_ptr<HybridContainerView> _view;
  std::weak_ptr<WinView> _shownAs;
  /** The sheet this controller is shown in while presented. */
  std::shared_ptr<SheetHost> _sheet;
  std::shared_ptr<HybridViewController> _presented;
  std::weak_ptr<HybridViewController> _presenting;
  std::shared_ptr<std::map<int, Callback<void(const Size&)>>> _sizeListeners;
  struct KeyListener {
    std::string key;
    uint8_t modifiers;
    Callback<void()> onPress;
  };
  std::shared_ptr<std::map<int, KeyListener>> _keyListeners;
  int _nextListener = 1;
};

} // namespace margelo::nitro::renderer
