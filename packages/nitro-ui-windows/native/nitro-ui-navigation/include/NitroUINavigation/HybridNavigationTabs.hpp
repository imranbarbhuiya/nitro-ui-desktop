#pragma once
#include <NitroUINavigation/HybridNavigationTabsStub.hpp>
#include <NitroUIRenderer/WinView.hpp>
#include <map>
#include <memory>
#include <optional>
#include <string>
#include <vector>

namespace margelo::nitro::navigation {

class HybridNavigationScreen;

/**
 The bottom tab navigator's native host: a WinUI `SelectorBar` above a content area that shows the selected screen and
 sizes every screen's view controller to the area. A tab's `tabBarImage` shows before its title, in its own colors.
 */
class HybridNavigationTabs final : public HybridNavigationTabsStub, public renderer::WinView {
public:
  HybridNavigationTabs();
  ~HybridNavigationTabs() override;

  double getSelectedIndex() override {
    return _selectedIndex;
  }
  void setSelectedIndex(double selectedIndex) override;
  std::optional<double> getTabBarActiveTintColor() override {
    return _activeTintColor;
  }
  void setTabBarActiveTintColor(const std::optional<double>& color) override;
  std::optional<double> getTabBarInactiveTintColor() override {
    return _inactiveTintColor;
  }
  void setTabBarInactiveTintColor(const std::optional<double>& color) override;
  std::optional<double> getTabBarBackgroundColor() override {
    return _barBackgroundColor;
  }
  void setTabBarBackgroundColor(const std::optional<double>& color) override;
  std::optional<double> getTabBarActiveIndicatorColor() override {
    return _activeIndicatorColor;
  }
  void setTabBarActiveIndicatorColor(const std::optional<double>& color) override;
  void attachTo(const std::shared_ptr<renderer::HybridViewControllerSpec>& parent) override;
  void removeFromParent() override;
  ListenerSubscription addOnTabSelectedListener(const Callback<void(double)>& listener) override;

  const char* typeName() const override {
    return "NavigationTabs";
  }
  /** Rebuilds the tab items after a screen's title or badge changed. */
  void screenMetadataChanged();
  /** What each tab item shows, for the self-test: its title, and its icon's size on screen and in pixels. */
  struct TabItemForTesting {
    std::string label;
    bool icon = false;
    double width = 0;
    double height = 0;
    int32_t pixelWidth = 0;
    int32_t pixelHeight = 0;
    /** Drawn in the theme's text color (a one-color image), and the color of its most opaque pixel, `0xRRGGBB`. */
    bool tinted = false;
    uint32_t color = 0;
    /** The theme's text color one-color icons are drawn in, `0xAARRGGBB`, and whether the app's theme resources gave it. */
    uint32_t textColor = 0;
    bool textColorFromTheme = false;
  };
  std::vector<TabItemForTesting> tabItemsForTesting();
  /** Selects a tab as the user would (fires the tab-selected listeners). For tests and UIA. */
  void selectTabAsUser(size_t index);

protected:
  void childrenChanged() override;
  /** One-color icons are drawn in the theme's text color: again in the new theme's. */
  void themeChanged() override;

private:
  friend struct TabItems;

  std::vector<std::shared_ptr<HybridNavigationScreen>> screens() const;
  void rebuildItems();
  void applySelection();
  void contentSizeChanged(double width, double height);
  void tabSelected(size_t index);
  /** The user picked the selected tab again: JS hears of it too, though the bar has nothing to change. */
  void tabPressedAgain(size_t index);
  /** Makes the tab items again: XAML reads an item's color resources when it applies the item's template. */
  void recreateItems();
  void updateItemColors();

  double _selectedIndex = 0;
  std::optional<double> _activeTintColor;
  std::optional<double> _inactiveTintColor;
  std::optional<double> _barBackgroundColor;
  std::optional<double> _activeIndicatorColor;
  int _programmaticUpdates = 0;
  double _contentWidth = 0;
  double _contentHeight = 0;
  std::shared_ptr<std::map<int, Callback<void(double)>>> _listeners;
  int _nextListener = 1;
};

} // namespace margelo::nitro::navigation
