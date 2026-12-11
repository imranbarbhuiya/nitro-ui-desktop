#pragma once
#include <NitroUINavigation/HybridNavigationScreenStub.hpp>
#include <NitroUIRenderer/HybridViewController.hpp>
#include <NitroUIRenderer/WinView.hpp>

namespace margelo::nitro::navigation {

/**
 A screen of a tab navigator: a container painting the system background, with its own view controller whose size the
 navigator sets to its content area. Stack presentation, sheets, header and Android back options are stored but have
 no effect yet (NavigationStack is not implemented on Windows).
 */
class HybridNavigationScreen final : public HybridNavigationScreenStub, public renderer::WinView {
public:
  using TabBarImage = std::variant<std::shared_ptr<renderer::HybridImageSpec>, std::shared_ptr<renderer::HybridImageLoaderSpec>>;

  HybridNavigationScreen();

  std::shared_ptr<renderer::HybridViewControllerSpec> getViewController() override {
    return _viewController;
  }
  bool getHeaderShown() override {
    return _headerShown;
  }
  void setHeaderShown(bool headerShown) override {
    _headerShown = headerShown;
  }
  ScreenPresentation getPresentation() override {
    return _presentation;
  }
  void setPresentation(ScreenPresentation presentation) override {
    _presentation = presentation;
  }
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
  void setHeaderTintColor(const std::optional<double>& color) override {
    _headerTintColor = color;
  }
  std::optional<std::string> getSharedElementId() override {
    return _sharedElementId;
  }
  void setSharedElementId(const std::optional<std::string>& id) override {
    _sharedElementId = id;
  }
  std::optional<TabBarImage> getTabBarImage() override {
    return _tabBarImage;
  }
  void setTabBarImage(const std::optional<TabBarImage>& image) override {
    _tabBarImage = image;
  }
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
  void setSheetAllowedDetents(const std::optional<std::vector<double>>& detents) override {
    _sheetAllowedDetents = detents;
  }
  std::optional<double> getSheetInitialDetentIndex() override {
    return _sheetInitialDetentIndex;
  }
  void setSheetInitialDetentIndex(const std::optional<double>& index) override {
    _sheetInitialDetentIndex = index;
  }
  std::optional<bool> getSheetGrabberVisible() override {
    return _sheetGrabberVisible;
  }
  void setSheetGrabberVisible(const std::optional<bool>& visible) override {
    _sheetGrabberVisible = visible;
  }
  std::optional<double> getSheetCornerRadius() override {
    return _sheetCornerRadius;
  }
  void setSheetCornerRadius(const std::optional<double>& radius) override {
    _sheetCornerRadius = radius;
  }

  const char* typeName() const override {
    return "NavigationScreen";
  }
  const std::shared_ptr<renderer::HybridViewController>& controller() const {
    return _viewController;
  }
  /** The tab title: the title, with the badge in parentheses. */
  std::string tabLabel() const;

private:
  void metadataChanged();

  std::shared_ptr<renderer::HybridViewController> _viewController;
  bool _headerShown = true;
  ScreenPresentation _presentation = ScreenPresentation::CARD;
  std::optional<std::string> _title;
  std::optional<double> _headerTintColor;
  std::optional<std::string> _sharedElementId;
  std::optional<TabBarImage> _tabBarImage;
  std::optional<std::string> _tabBarSFSymbol;
  std::optional<std::string> _tabBarBadge;
  std::optional<std::vector<double>> _sheetAllowedDetents;
  std::optional<double> _sheetInitialDetentIndex;
  std::optional<bool> _sheetGrabberVisible;
  std::optional<double> _sheetCornerRadius;
};

} // namespace margelo::nitro::navigation
