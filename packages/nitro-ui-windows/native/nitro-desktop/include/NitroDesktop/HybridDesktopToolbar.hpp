#pragma once
#include <NitroDesktop/ControlView.hpp>
#include <NitroDesktop/HybridNativeDesktopToolbarStub.hpp>
#include <vector>

namespace margelo::nitro::desktop {

/**
 A row of WinUI controls at the top of the window this view is in. The view itself takes no space.
 */
class HybridDesktopToolbar final : public HybridNativeDesktopToolbarStub, public ControlView {
public:
  HybridDesktopToolbar();

  std::optional<std::string> getTitle() override {
    return _title;
  }
  void setTitle(const std::optional<std::string>& title) override;
  std::optional<std::string> getSubtitle() override {
    return _subtitle;
  }
  void setSubtitle(const std::optional<std::string>& subtitle) override;
  ToolbarStyle getToolbarStyle() override {
    return _toolbarStyle;
  }
  void setToolbarStyle(ToolbarStyle toolbarStyle) override;
  ToolbarDisplayMode getDisplayMode() override {
    return _displayMode;
  }
  void setDisplayMode(ToolbarDisplayMode displayMode) override;
  bool getShowsBaselineSeparator() override {
    return _showsBaselineSeparator;
  }
  void setShowsBaselineSeparator(bool showsBaselineSeparator) override;
  std::vector<ToolbarItemConfig> getItems() override {
    return _items;
  }
  void setItems(const std::vector<ToolbarItemConfig>& items) override;
  void setOnItemPress(const std::optional<Callback<void(const std::string&)>>& listener) override {
    _onItemPress = listener;
  }
  void setOnSegmentSelect(const std::optional<Callback<void(const std::string&, double, const std::string&)>>& listener) override {
    _onSegmentSelect = listener;
  }
  void setOnSearchChange(const std::optional<Callback<void(const std::string&, const std::string&)>>& listener) override {
    _onSearchChange = listener;
  }
  void setOnSearchSubmit(const std::optional<Callback<void(const std::string&, const std::string&)>>& listener) override {
    _onSearchSubmit = listener;
  }
  void setOnMenuSelect(const std::optional<Callback<void(const std::string&, const std::string&)>>& listener) override {
    _onMenuSelect = listener;
  }
  void setOnSidebarToggle(const std::optional<Callback<void()>>& listener) override {
    _onSidebarToggle = listener;
  }

private:
  void rebuild();
  void applyBar();
  /** The item with this id, or nullptr once JS removed it. */
  const ToolbarItemConfig* itemNamed(const std::string& id) const;
  /** Shows the item's own state again. */
  void showItem(const std::string& id);
  void press(const std::string& id);
  void segmentPressed(const std::string& id, size_t index);
  void searchChanged(const std::string& id, const std::string& text);

  std::optional<std::string> _title;
  std::optional<std::string> _subtitle;
  ToolbarStyle _toolbarStyle = ToolbarStyle::UNIFIED;
  ToolbarDisplayMode _displayMode = ToolbarDisplayMode::ICONONLY;
  bool _showsBaselineSeparator = true;
  std::vector<ToolbarItemConfig> _items;
  std::optional<Callback<void(const std::string&)>> _onItemPress;
  std::optional<Callback<void(const std::string&, double, const std::string&)>> _onSegmentSelect;
  std::optional<Callback<void(const std::string&, const std::string&)>> _onSearchChange;
  std::optional<Callback<void(const std::string&, const std::string&)>> _onSearchSubmit;
  std::optional<Callback<void(const std::string&, const std::string&)>> _onMenuSelect;
  std::optional<Callback<void()>> _onSidebarToggle;
};

} // namespace margelo::nitro::desktop
