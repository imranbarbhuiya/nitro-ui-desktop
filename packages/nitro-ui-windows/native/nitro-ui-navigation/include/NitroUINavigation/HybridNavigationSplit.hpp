#pragma once
#include <NitroUINavigation/HybridNavigationSplitStub.hpp>
#include <NitroUIRenderer/WinView.hpp>
#include <map>
#include <memory>
#include <optional>
#include <vector>

namespace margelo::nitro::renderer {
class SheetHost;
}

namespace margelo::nitro::navigation {

class HybridNavigationScreen;

/**
 The split navigator's native host: a sidebar column with the first route, a detail column with a navigation bar (a
 sidebar toggle, Back and the top screen's title) and the routes opened from the sidebar (or the placeholder), and an
 inspector column at the trailing edge. Where the sidebar and the detail do not fit side by side (or `prefersCollapsed`),
 it collapses: every route goes on the detail column's stack and the inspector shows in a sheet (SheetHost.hpp). The
 inspector also shows in a sheet where its column would leave the detail narrower than its minimum width. Collapsing and
 expanding happen once the frame change is over; keyboard focus in a screen that moves comes back to it once it shows.

 Children, as React gives them: the placeholder, the inspector, then the routes, starting with the sidebar.

 Back in the detail column: the Back button (also through UI Automation's Invoke), Alt+Left or the Back key while
 keyboard focus is in the detail column, and the mouse's back button over it (once per press, by the innermost navigator
 that can pop). The keys and the mouse work with the top screen's header hidden too, as on iOS; nothing pops while a
 sheet covers the split. As on iOS the split pops natively first, then the pop listeners hear how many screens went;
 `restoreScreens` shows them again if React keeps them.
 */
class HybridNavigationSplit final : public HybridNavigationSplitStub, public renderer::WinView {
public:
  HybridNavigationSplit();
  ~HybridNavigationSplit() override;

  bool getIsCollapsed() override {
    return _collapsed;
  }
  bool getPrefersCollapsed() override {
    return _prefersCollapsed;
  }
  void setPrefersCollapsed(bool prefersCollapsed) override;
  SplitDisplayMode getPreferredDisplayMode() override {
    return _preferredDisplayMode;
  }
  void setPreferredDisplayMode(SplitDisplayMode preferredDisplayMode) override;
  SplitDisplayMode getDisplayMode() override {
    return _displayMode;
  }
  SplitBehavior getPreferredSplitBehavior() override {
    return _preferredSplitBehavior;
  }
  void setPreferredSplitBehavior(SplitBehavior behavior) override;
  bool getShowsSidebarToggle() override {
    return _showsSidebarToggle;
  }
  void setShowsSidebarToggle(bool showsSidebarToggle) override;
  std::optional<double> getPreferredSidebarWidth() override {
    return _preferredSidebarWidth;
  }
  void setPreferredSidebarWidth(const std::optional<double>& width) override;
  std::optional<double> getMinimumSidebarWidth() override {
    return _minimumSidebarWidth;
  }
  void setMinimumSidebarWidth(const std::optional<double>& width) override;
  std::optional<double> getMaximumSidebarWidth() override {
    return _maximumSidebarWidth;
  }
  void setMaximumSidebarWidth(const std::optional<double>& width) override;
  bool getInspectorVisible() override {
    return _inspectorVisible;
  }
  void setInspectorVisible(bool inspectorVisible) override;
  std::optional<double> getPreferredInspectorWidth() override {
    return _preferredInspectorWidth;
  }
  void setPreferredInspectorWidth(const std::optional<double>& width) override;
  std::optional<double> getMinimumDetailWidth() override {
    return _minimumDetailWidth;
  }
  void setMinimumDetailWidth(const std::optional<double>& width) override;

  void attachTo(const std::shared_ptr<renderer::HybridViewControllerSpec>& parent) override;
  void removeFromParent() override;
  ListenerSubscription addOnCollapsedChangedListener(const Callback<void(bool)>& listener) override;
  ListenerSubscription addOnPopListener(const Callback<void(double)>& listener) override;
  void restoreScreens() override;
  ListenerSubscription addOnDisplayModeChangedListener(const Callback<void(SplitDisplayMode)>& listener) override;
  void showSidebar() override;
  void hideSidebar() override;
  ListenerSubscription addOnInspectorHiddenListener(const Callback<void()>& listener) override;

  const char* typeName() const override {
    return "NavigationSplit";
  }
  /** A screen's title, header or tint changed. */
  void screenMetadataChanged();
  /** The detail column's back action. Returns whether it popped a screen. UI thread. */
  bool goBack();

  /** Where things are now, for tests: the sidebar's screen, the detail column's screens (bottom first) and the inspector's. */
  std::shared_ptr<HybridNavigationScreen> sidebarScreen() const;
  std::vector<std::shared_ptr<HybridNavigationScreen>> detailScreens() const;
  /** Whether the inspector shows in its column, or in a sheet. */
  bool inspectorInColumn() const;
  bool inspectorInSheet() const;
  /** The columns' widths in points (0 for a hidden one). */
  double sidebarWidth() const;
  double detailWidth() const;
  double inspectorWidth() const;
  /**
   Whether the sidebar shows over the detail, or beside it with the detail moved over (`sidebarOverDetail`, or the
   overlay and displace behaviors); how far the detail is moved over (0 unless displaced); and whether the scrim over the
   detail that hides the sidebar at a tap shows.
   */
  bool sidebarAboveDetail() const;
  double detailShift() const;
  bool scrimShown() const;

protected:
  void frameChanged() override;
  void childrenChanged() override;
  // The split places its screens itself: in its columns, or the inspector in a sheet.
  void insertChildElement(uint32_t, WinView&) override {}
  void removeChildElement(uint32_t index, WinView& child) override;
  void themeChanged() override;

private:
  std::vector<std::shared_ptr<HybridNavigationScreen>> screens() const;
  /** The routes, the sidebar first, without the ones popped natively that React has not removed yet. */
  std::vector<std::shared_ptr<HybridNavigationScreen>> routes() const;
  void scheduleUpdate();
  void update();
  void updateColumns();
  void updateInspector();
  void updateBar();
  void sizeChanged(double width);
  void evaluateCollapsed();
  /** Whether the inspector's column leaves the detail its minimum width. */
  bool inspectorFits() const;
  /** Schedules the move between its column and a sheet when a width changed whether the column fits. */
  void replaceInspector();
  /** At once, without animation. */
  void closeInspectorSheet();
  void setCollapsed(bool collapsed);
  void setSidebarHidden(bool hidden);
  /** Whether the sidebar is over the detail, and whether focus is in it: taken before a change, for moveSidebarFocus. */
  struct SidebarFocus {
    bool over = false;
    bool inSidebar = false;
  };
  SidebarFocus sidebarFocus() const;
  /** After a change: focus into a sidebar that came over the detail, or out of one over it that hid with focus in it. */
  void moveSidebarFocus(const SidebarFocus& before);
  void reportDisplayMode();
  void inspectorClosedByUser();
  void notifyPop(size_t count);
  /** How the sidebar shows when it shows: beside the detail, over it, or beside it with the detail moved over (not narrowed). */
  enum class SidebarPlacement { Beside, Over, Displacing };
  SidebarPlacement sidebarPlacement() const;
  double sidebarColumnWidth() const;
  double inspectorColumnWidth() const;
  double minimumDetail() const;

  bool _prefersCollapsed = false;
  SplitDisplayMode _preferredDisplayMode = SplitDisplayMode::AUTOMATIC;
  SplitDisplayMode _displayMode = SplitDisplayMode::SIDEBARBESIDEDETAIL;
  SplitBehavior _preferredSplitBehavior = SplitBehavior::AUTOMATIC;
  bool _showsSidebarToggle = true;
  std::optional<double> _preferredSidebarWidth;
  std::optional<double> _minimumSidebarWidth;
  std::optional<double> _maximumSidebarWidth;
  bool _inspectorVisible = false;
  std::optional<double> _preferredInspectorWidth;
  std::optional<double> _minimumDetailWidth;

  bool _collapsed = false;
  bool _sidebarHidden = false;
  bool _updateScheduled = false;
  /** What the collapsed listeners heard last: a change is told once the scheduled update moved the screens. */
  bool _reportedCollapsed = false;
  /** Where the inspector was placed by the last update, to place it again when the width changes that. */
  bool _inspectorFitted = false;
  double _width = 0;
  /** Route screens the user popped, until React removes them or asks to restore them. */
  std::vector<std::weak_ptr<HybridNavigationScreen>> _popped;
  /**
   The detail column's screens as the last update left them: a top screen not among them (pushed, or shown in their
   place) hides a sidebar over the detail; a pop, from JS or from Back, shows one of them and leaves it.
   */
  std::vector<std::weak_ptr<HybridNavigationScreen>> _shownDetails;
  /** Whether the screens were placed with the split in the window: the details there on mount are not newly shown. */
  bool _placedInWindow = false;
  std::shared_ptr<renderer::SheetHost> _inspectorSheet;
  /** The screen `_inspectorSheet` shows. */
  std::weak_ptr<HybridNavigationScreen> _sheetScreen;
  std::shared_ptr<std::map<int, Callback<void(double)>>> _popListeners;
  std::shared_ptr<std::map<int, Callback<void(bool)>>> _collapsedListeners;
  std::shared_ptr<std::map<int, Callback<void(SplitDisplayMode)>>> _displayModeListeners;
  std::shared_ptr<std::map<int, Callback<void()>>> _inspectorHiddenListeners;
  int _nextListener = 1;
};

} // namespace margelo::nitro::navigation
