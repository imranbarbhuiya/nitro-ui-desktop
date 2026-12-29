#pragma once
#include <NitroUINavigation/HybridNavigationScreenStub.hpp>
#include <NitroUIRenderer/HybridImage.hpp>
#include <NitroUIRenderer/HybridViewController.hpp>
#include <NitroUIRenderer/WinView.hpp>

namespace margelo::nitro::navigation {

/**
 A screen of a tab navigator or a stack: a container painting the system background, with its own view controller whose
 size the navigator sets to its content area (or a stack's sheet, for a modal screen). Android's back options have no
 effect on Windows.
 */
class HybridNavigationScreen final : public HybridNavigationScreenStub, public renderer::WinView {
public:
  using TabBarImage = std::variant<std::shared_ptr<renderer::HybridImageSpec>, std::shared_ptr<renderer::HybridImageLoaderSpec>>;

  HybridNavigationScreen();

  std::shared_ptr<renderer::HybridViewControllerSpec> getViewController() override {
    return controller();
  }
  bool getHeaderShown() override {
    return _headerShown;
  }
  void setHeaderShown(bool headerShown) override;
  ScreenPresentation getPresentation() override {
    return _presentation;
  }
  void setPresentation(ScreenPresentation presentation) override;
  std::optional<Callback<void()>> getOnAndroidBackPress() override {
    return std::nullopt;
  }
  void setOnAndroidBackPress(const std::optional<Callback<void()>>&) override {}
  std::optional<Callback<AndroidBackTransitionFrame(const AndroidBackTransitionInput&)>> getAndroidBackTransition() override {
    return std::nullopt;
  }
  void setAndroidBackTransition(const std::optional<Callback<AndroidBackTransitionFrame(const AndroidBackTransitionInput&)>>&) override {}
  std::optional<std::string> getTitle() override {
    return _title;
  }
  void setTitle(const std::optional<std::string>& title) override;
  std::optional<double> getHeaderTintColor() override {
    return _headerTintColor;
  }
  void setHeaderTintColor(const std::optional<double>& color) override;
  std::optional<std::string> getSharedElementId() override {
    return _sharedElementId;
  }
  void setSharedElementId(const std::optional<std::string>& id) override {
    _sharedElementId = id;
  }
  std::optional<TabBarImage> getTabBarImage() override {
    return _tabBarImage;
  }
  void setTabBarImage(const std::optional<TabBarImage>& image) override;
  std::optional<std::string> getTabBarSFSymbol() override {
    return _tabBarSFSymbol;
  }
  void setTabBarSFSymbol(const std::optional<std::string>& symbol) override {
    _tabBarSFSymbol = symbol;
  }
  std::optional<std::string> getTabBarBadge() override {
    return _tabBarBadge;
  }
  void setTabBarBadge(const std::optional<std::string>& badge) override;
  std::optional<std::vector<double>> getSheetAllowedDetents() override {
    return _sheetAllowedDetents;
  }
  void setSheetAllowedDetents(const std::optional<std::vector<double>>& detents) override;
  std::optional<double> getSheetInitialDetentIndex() override {
    return _sheetInitialDetentIndex;
  }
  void setSheetInitialDetentIndex(const std::optional<double>& index) override;
  std::optional<bool> getSheetGrabberVisible() override {
    return _sheetGrabberVisible;
  }
  void setSheetGrabberVisible(const std::optional<bool>& visible) override;
  std::optional<double> getSheetCornerRadius() override {
    return _sheetCornerRadius;
  }
  void setSheetCornerRadius(const std::optional<double>& radius) override;

  const char* typeName() const override {
    return "NavigationScreen";
  }
  /** The screen's view controller, shown as this screen (its key listeners and `present` go by where the screen is). */
  const std::shared_ptr<renderer::HybridViewController>& controller();
  /** Shows or collapses the screen where its navigator placed it. Shown again, it asks for its images that failed. */
  void setShown(bool shown);
  /** The tab title: the title, with the badge in parentheses. */
  std::string tabLabel() const;
  /** The tab icon's pixels, and their density, once `tabBarImage` is decoded (a loader's image when it has loaded). */
  struct TabIcon {
    std::shared_ptr<const renderer::images::Pixels> pixels;
    double scale = 1;
  };
  const std::optional<TabIcon>& tabIcon() const {
    return _tabIcon;
  }
  /** The height a modal sheet opens at, as a fraction of the window's: the initial detent, or the large one. */
  std::optional<double> sheetDetent() const;
  /** The heights a modal sheet can be dragged to, as fractions of the window's: the allowed detents, lowest first. */
  std::vector<double> sheetDetents() const;

private:
  void metadataChanged();

  std::shared_ptr<renderer::HybridViewController> _viewController;
  bool _controllerLinked = false;
  bool _headerShown = true;
  ScreenPresentation _presentation = ScreenPresentation::CARD;
  std::optional<std::string> _title;
  std::optional<double> _headerTintColor;
  std::optional<std::string> _sharedElementId;
  std::optional<TabBarImage> _tabBarImage;
  std::optional<TabIcon> _tabIcon;
  /** Moves on with every `tabBarImage`: a loader's image that comes after another was set is not shown. */
  uint64_t _tabIconRequest = 0;
  std::optional<std::string> _tabBarSFSymbol;
  std::optional<std::string> _tabBarBadge;
  std::optional<std::vector<double>> _sheetAllowedDetents;
  std::optional<double> _sheetInitialDetentIndex;
  std::optional<bool> _sheetGrabberVisible;
  std::optional<double> _sheetCornerRadius;
};

/** The screens among a navigator's children, in order. */
std::vector<std::shared_ptr<HybridNavigationScreen>> screensIn(const renderer::WinView& navigator);

} // namespace margelo::nitro::navigation
