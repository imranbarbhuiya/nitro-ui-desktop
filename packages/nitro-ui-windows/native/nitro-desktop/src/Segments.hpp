// Joined buttons, one per segment: the segmented control and the toolbar's segmented items. UI thread only.
#pragma once

#include "Controls.hpp"
#include <NitroDesktop/SegmentedSegment.hpp>
#include <functional>
#include <vector>

namespace margelo::nitro::desktop {

struct SegmentStrip {
  /** `onPress` hears of the segment the user pressed, whose button has already changed its state. */
  explicit SegmentStrip(std::function<void(size_t)> onPress);

  controls::Grid group;
  std::vector<primitives::ToggleButton> buttons;

  void setSegments(const std::vector<SegmentedSegment>& segments, ControlSize size);
  void setEnabled(bool enabled);
  void setTint(const std::optional<double>& color);
  void select(const std::function<bool(size_t)>& selected);
  /** The buttons that are on. */
  std::vector<double> selection() const;

private:
  controls::StackPanel _row;
  std::vector<SegmentedSegment> _segments;
  std::vector<primitives::ToggleButton::Checked_revoker> _checked;
  std::vector<primitives::ToggleButton::Unchecked_revoker> _unchecked;
  std::function<void(size_t)> _onPress;
  bool _enabled = true;
  /** Set while `select` changes the buttons. Shared with their handlers. */
  std::shared_ptr<bool> _selecting = std::make_shared<bool>(false);
};

} // namespace margelo::nitro::desktop
