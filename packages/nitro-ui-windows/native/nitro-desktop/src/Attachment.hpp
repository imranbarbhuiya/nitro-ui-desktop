#pragma once

#include "NativeElement.hpp"
#include <NitroDesktop/HybridDesktopViewAttachment.hpp>
#include <NitroUIRenderer/WinView.hpp>

namespace margelo::nitro::desktop {

struct AttachmentFocus;
struct AttachmentDrag;
struct AttachmentPointer;

bool inWindowTree(const winrt::Microsoft::UI::Xaml::FrameworkElement& element);

// UI thread only. Event handlers hold this state weakly, and the view can go away independently.
struct ViewAttachmentState : std::enable_shared_from_this<ViewAttachmentState> {
  std::weak_ptr<renderer::WinView> view;
  bool detached = false;
  std::shared_ptr<AttachmentPointer> pointerState;
  std::shared_ptr<AttachmentFocus> focusState;
  std::shared_ptr<AttachmentDrag> dragState;

  CursorStyle cursor = CursorStyle::DEFAULT;
  std::optional<std::string> tooltip;
  bool focusable = false;
  bool showsFocusRing = true;
  bool acceptsDrop = false;
  bool dragPress = false;
  std::optional<DragDropPayload> dragSource;

  std::optional<Callback<void(bool, double, double)>> onHoverChange;
  std::optional<Callback<void(double, double)>> onPointerMove;
  std::optional<Callback<void(const DesktopPointerEvent&)>> onSecondaryClick, onMiddleClick;
  std::optional<Callback<void(bool)>> onFocusChange;
  std::optional<Callback<bool(const DesktopKeyEvent&)>> onKeyDown;
  std::optional<Callback<void(const DesktopKeyEvent&)>> onKeyUp;
  std::optional<Callback<void(bool)>> onDragHoverChange, onDragEnd;
  std::optional<Callback<void(const DropEvent&)>> onDrop;
  std::optional<Callback<void()>> onDragStart;

  void installPointer();
  void settleHover();
  bool ownsPress(const winrt::Microsoft::UI::Xaml::DependencyObject& source) const;
  void updateCursor(CursorStyle style);
  void updateTooltip();
  void installFocus();
  void removeFocus() noexcept;
  bool focus(bool fromPointer = false);
  bool blur();
  bool isFocused() const;
  void updateFocus();
  void installDrag();
  void removeDrag() noexcept;
  void updateDrag();
  void detach() noexcept;
};

} // namespace margelo::nitro::desktop
