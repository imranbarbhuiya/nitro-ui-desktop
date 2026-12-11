#pragma once
#include <NitroUINavigation/HybridNavigationStackStub.hpp>
#include <NitroUIRenderer/WinView.hpp>
#include <map>
#include <memory>
#include <string>
#include <vector>

namespace margelo::nitro::renderer {
class SheetHost;
}

namespace margelo::nitro::navigation {

class HybridNavigationScreen;

/**
 The stack navigator's native host: a navigation bar (a Back button and the top screen's title) above a content area
 with the card screens, the top one shown and the ones below kept (collapsed) with their state. A screen pushed on top
 slides in from the trailing edge and a popped one slides out, unless Windows' animation effects are off.

 Modal screens show in sheets over the window (SheetHost.hpp), each over the one before. Escape, a click outside the
 sheet or its Close button dismiss it and the sheets above it.

 Back: the Back button (also through UI Automation's Invoke), Alt+Left or the Back key while keyboard focus is in the
 stack, and the mouse's back button over it. As on iOS, the stack pops its top screen itself, then the pop listeners hear
 how many screens went, so JS removes them too.
 */
class HybridNavigationStack final : public HybridNavigationStackStub, public renderer::WinView {
public:
  HybridNavigationStack();
  ~HybridNavigationStack() override;

  void attachTo(const std::shared_ptr<renderer::HybridViewControllerSpec>& parent) override;
  void removeFromParent() override;
  ListenerSubscription addOnPopListener(const Callback<void(double)>& listener) override;

  const char* typeName() const override {
    return "NavigationStack";
  }
  /** A screen's title, header, presentation or sheet options changed. */
  void screenMetadataChanged();
  /** The back action. Returns whether it popped a screen. UI thread. */
  bool goBack();
  /** The card screens shown or kept, bottom first (without one popped natively that JS has not removed yet). */
  std::vector<std::shared_ptr<HybridNavigationScreen>> cards() const;
  /** The modal screens whose sheets are open, lowest first. */
  std::vector<std::shared_ptr<HybridNavigationScreen>> openModals() const;
  /** Whether a push or pop transition is running. */
  bool transitioning() const;
  /**
   Push and pop transitions of every stack: started, of those animated, running now, and of the animated ones those
   that moved a shared element. For tests.
   */
  struct TransitionStats {
    size_t started = 0;
    size_t animated = 0;
    size_t running = 0;
    size_t shared = 0;
  };
  static TransitionStats transitionStats();
  /** The last shared element transition's ID and where its view moved from and to, in the content area. For tests. */
  struct SharedTransition {
    struct Box {
      double x = 0;
      double y = 0;
      double width = 0;
      double height = 0;
    };
    std::string id;
    Box from;
    Box to;
    /** Whether the destination was laid out in time and moved; it shows in place otherwise. */
    bool moved = false;
  };
  static SharedTransition lastSharedTransition();

protected:
  void childrenChanged() override;
  // The stack places its screens itself: cards in its content area, modal screens in sheets.
  void insertChildElement(uint32_t, WinView&) override {}
  void removeChildElement(uint32_t index, WinView& child) override;

private:
  struct Modal {
    std::weak_ptr<HybridNavigationScreen> screen;
    std::shared_ptr<renderer::SheetHost> sheet;
  };

  std::vector<std::shared_ptr<HybridNavigationScreen>> screens() const;
  void scheduleUpdate();
  void update(bool animated);
  void updateCards(bool animated);
  void updateModals();
  void updateBar();
  void contentSizeChanged(double width, double height);
  void startTransition(const std::shared_ptr<HybridNavigationScreen>& incoming, const std::shared_ptr<HybridNavigationScreen>& outgoing, bool push);
  void finishTransition();
  /** Starts moving the shared element once the destination is laid out. Returns whether it started. */
  bool startSharedMove();
  void userDismissedModal(const std::shared_ptr<HybridNavigationScreen>& screen);
  void closeModals(size_t keep, bool animated);
  void notifyPop(size_t count);

  /** The card screens in the content area, bottom first, as last placed. */
  std::vector<std::weak_ptr<HybridNavigationScreen>> _placed;
  /** The top card the user popped, until JS removes it or the children change. */
  std::weak_ptr<HybridNavigationScreen> _popped;
  std::vector<Modal> _modals;
  double _contentWidth = 0;
  double _contentHeight = 0;
  bool _attached = false;
  bool _updateScheduled = false;
  std::shared_ptr<std::map<int, Callback<void(double)>>> _listeners;
  int _nextListener = 1;
};

} // namespace margelo::nitro::navigation
