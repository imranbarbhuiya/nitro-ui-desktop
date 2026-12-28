#pragma once
#include <NitroDesktop/ControlView.hpp>
#include <NitroDesktop/HybridNativeDesktopSegmentedControlStub.hpp>

namespace margelo::nitro::desktop {

/**
 Joined WinUI buttons (Segments.hpp): Windows has no segmented control of its own.
 */
class HybridDesktopSegmentedControl final : public TintedControl<HybridNativeDesktopSegmentedControlStub> {
public:
  HybridDesktopSegmentedControl();

  std::vector<SegmentedSegment> getSegments() override {
    return _segments;
  }
  void setSegments(const std::vector<SegmentedSegment>& segments) override;
  double getSelectedIndex() override {
    return _selectedIndex;
  }
  void setSelectedIndex(double selectedIndex) override;
  std::vector<double> getSelectedIndices() override {
    return _selectedIndices;
  }
  void setSelectedIndices(const std::vector<double>& selectedIndices) override;
  SegmentedTrackingMode getTrackingMode() override {
    return _trackingMode;
  }
  void setTrackingMode(SegmentedTrackingMode trackingMode) override;
  void setOnSelect(const std::optional<Callback<void(double, const std::string&)>>& listener) override {
    _onSelect = listener;
  }
  void setOnSelectedIndicesChange(const std::optional<Callback<void(const std::vector<double>&)>>& listener) override {
    _onSelectedIndicesChange = listener;
  }

protected:
  void applyEnabled() override;
  void applyControlSize() override;
  void applyTint() override;

private:
  void rebuild();
  void showSelection();
  void press(size_t index);

  std::vector<SegmentedSegment> _segments;
  double _selectedIndex = -1;
  std::vector<double> _selectedIndices;
  SegmentedTrackingMode _trackingMode = SegmentedTrackingMode::SELECTONE;
  std::optional<Callback<void(double, const std::string&)>> _onSelect;
  std::optional<Callback<void(const std::vector<double>&)>> _onSelectedIndicesChange;
};

} // namespace margelo::nitro::desktop
