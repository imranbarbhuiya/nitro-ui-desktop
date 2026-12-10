#pragma once
#include <NitroUINavigation/HybridNavigationTabsStub.hpp>
#include <NitroUIRenderer/WinView.hpp>
#include <map>
#include <memory>

namespace margelo::nitro::navigation {

class HybridNavigationScreen;

/**
 The bottom tab navigator's native host: a WinUI `SelectorBar` above a content area that shows the selected screen and
 sizes every screen's view controller to the area. Tab icons are not shown yet.
 */
class HybridNavigationTabs final : public HybridNavigationTabsStub, public renderer::WinView {
public:
  HybridNavigationTabs();
  ~HybridNavigationTabs() override;

  double getSelectedIndex() override {
    return _selectedIndex;
  }
  void setSelectedIndex(double selectedIndex) override;
  void attachTo(const std::shared_ptr<renderer::HybridViewControllerSpec>& parent) override;
  void removeFromParent() override;
  ListenerSubscription addOnTabSelectedListener(const Callback<void(double)>& listener) override;

  const char* typeName() const override {
    return "NavigationTabs";
  }
  /** Rebuilds the tab items after a screen's title or badge changed. */
  void screenMetadataChanged();
  /** Selects a tab as the user would (fires the tab-selected listeners). For tests and UIA. */
  void selectTabAsUser(size_t index);

protected:
  void childrenChanged() override;

private:
  std::vector<std::shared_ptr<HybridNavigationScreen>> screens() const;
  void rebuildItems();
  void applySelection();
  void contentSizeChanged(double width, double height);
  void tabSelected(size_t index);

  double _selectedIndex = 0;
  int _programmaticUpdates = 0;
  double _contentWidth = 0;
  double _contentHeight = 0;
  std::shared_ptr<std::map<int, Callback<void(double)>>> _listeners;
  int _nextListener = 1;
};

} // namespace margelo::nitro::navigation
