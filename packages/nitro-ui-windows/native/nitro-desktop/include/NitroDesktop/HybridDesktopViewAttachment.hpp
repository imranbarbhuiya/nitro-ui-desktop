#pragma once

#include <NitroDesktop/HybridNativeDesktopViewAttachmentSpec.hpp>
#include <functional>

namespace margelo::nitro::desktop {

struct ViewAttachmentState;

class HybridDesktopViewAttachment final : public HybridNativeDesktopViewAttachmentSpec {
public:
  explicit HybridDesktopViewAttachment(const std::shared_ptr<renderer::HybridViewSpec>& view);
  ~HybridDesktopViewAttachment() override;

  CursorStyle getCursor() override;
  void setCursor(CursorStyle cursor) override;
  std::optional<std::string> getTooltip() override;
  void setTooltip(const std::optional<std::string>& tooltip) override;
  bool getFocusable() override;
  void setFocusable(bool focusable) override;
  bool getShowsFocusRing() override;
  void setShowsFocusRing(bool showsFocusRing) override;
  bool getIsFocused() override;
  bool getAcceptsDrop() override;
  void setAcceptsDrop(bool acceptsDrop) override;
  bool focus() override;
  bool blur() override;

  void setOnHoverChange(const std::optional<Callback<void(bool, double, double)>>& listener) override;
  void setOnPointerMove(const std::optional<Callback<void(double, double)>>& listener) override;
  void setOnSecondaryClick(const std::optional<Callback<void(const DesktopPointerEvent&)>>& listener) override;
  void setOnMiddleClick(const std::optional<Callback<void(const DesktopPointerEvent&)>>& listener) override;
  void setOnFocusChange(const std::optional<Callback<void(bool)>>& listener) override;
  void setOnKeyDown(const std::optional<Callback<bool(const DesktopKeyEvent&)>>& listener) override;
  void setOnKeyUp(const std::optional<Callback<void(const DesktopKeyEvent&)>>& listener) override;
  void setOnDragHoverChange(const std::optional<Callback<void(bool)>>& listener) override;
  void setOnDrop(const std::optional<Callback<void(const DropEvent&)>>& listener) override;
  void setDragSource(const std::optional<DragDropPayload>& payload) override;
  void setOnDragStart(const std::optional<Callback<void()>>& listener) override;
  void setOnDragEnd(const std::optional<Callback<void(bool)>>& listener) override;
  void detach() override;

  // Exercise Windows data transfer without dragging onto another application.
  static void roundTripDragForTesting(DragDropPayload payload, std::function<void(std::optional<DropEvent>)> completed);

private:
  std::shared_ptr<ViewAttachmentState> _state;
};

} // namespace margelo::nitro::desktop
