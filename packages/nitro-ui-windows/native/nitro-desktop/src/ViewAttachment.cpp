#include "Attachment.hpp"
#include "DesktopWindows.hpp"
#include <NitroModules/WindowsUIThread.hpp>
#include <map>
#include <stdexcept>
#include <utility>

namespace margelo::nitro::desktop {
namespace {

// The element has a single tooltip, cursor and tab stop. A replacement takes over only
// after its predecessor has restored the old values. Neither the view nor JS is retained.
std::map<std::weak_ptr<renderer::WinView>, std::weak_ptr<ViewAttachmentState>, std::owner_less<>> attachments;

} // namespace

// WinUI can report IsLoaded() == false for a mounted, laid-out element, and a removed
// element can keep its XamlRoot. Check the actual path back to the window's content.
bool inWindowTree(const winrt::Microsoft::UI::Xaml::FrameworkElement& element) {
  namespace mux = winrt::Microsoft::UI::Xaml;
  if (!element) return false;
  const auto root = element.XamlRoot();
  if (!root) return false;
  const auto content = root.Content();
  for (mux::DependencyObject node = element; node; node = mux::Media::VisualTreeHelper::GetParent(node)) {
    if (node == content) return true;
  }
  return false;
}

void app::detachViewAttachments() noexcept {
  auto previous = std::exchange(attachments, {});
  for (const auto& [_, weak] : previous) {
    if (const auto state = weak.lock()) state->detach();
  }
}

void ViewAttachmentState::detach() noexcept {
  if (std::exchange(detached, true)) return;
  const auto current = attachments.find(view);
  if (current != attachments.end() && current->second.lock().get() == this) attachments.erase(current);
  onHoverChange.reset();
  onPointerMove.reset();
  onSecondaryClick.reset();
  onMiddleClick.reset();
  onFocusChange.reset();
  onKeyDown.reset();
  onKeyUp.reset();
  onDragHoverChange.reset();
  onDrop.reset();
  onDragStart.reset();
  onDragEnd.reset();
  removeDrag();
  removeFocus();
  pointerState.reset();
  dragSource.reset();
  view.reset();
}

HybridDesktopViewAttachment::HybridDesktopViewAttachment(const std::shared_ptr<renderer::HybridViewSpec>& view) {
  const auto target = std::dynamic_pointer_cast<renderer::WinView>(view);
  if (!target) throw std::invalid_argument("DesktopViewAttachment requires a Windows view.");
  const auto previous = attachments.find(target);
  if (previous != attachments.end()) {
    if (const auto old = previous->second.lock()) old->detach();
  }
  _state = std::make_shared<ViewAttachmentState>();
  _state->view = target;
  attachments[target] = _state;
  try {
    _state->installPointer();
  } catch (...) {
    _state->detach();
    throw;
  }
}

HybridDesktopViewAttachment::~HybridDesktopViewAttachment() {
  // Finalization may run on Hermes' GC thread, including the release of the last XAML revoker.
  if (GetCurrentThreadId() == windows::uiThreadId()) _state->detach();
  else renderer::releaseOnUIThread([state = std::move(_state)] { state->detach(); });
}

void HybridDesktopViewAttachment::detach() { _state->detach(); }
CursorStyle HybridDesktopViewAttachment::getCursor() { return _state->cursor; }
void HybridDesktopViewAttachment::setCursor(CursorStyle cursor) {
  if (_state->detached || cursor == _state->cursor) return;
  _state->updateCursor(cursor);
  _state->cursor = cursor;
}

std::optional<std::string> HybridDesktopViewAttachment::getTooltip() { return _state->tooltip; }
void HybridDesktopViewAttachment::setTooltip(const std::optional<std::string>& tooltip) {
  if (_state->detached) return;
  _state->tooltip = tooltip;
  _state->updateTooltip();
}

bool HybridDesktopViewAttachment::getFocusable() { return _state->focusable; }
void HybridDesktopViewAttachment::setFocusable(bool focusable) {
  const auto state = _state;
  if (state->detached || state->focusable == focusable) return;
  state->focusable = focusable;
  state->updateFocus();
}

bool HybridDesktopViewAttachment::getShowsFocusRing() { return _state->showsFocusRing; }
void HybridDesktopViewAttachment::setShowsFocusRing(bool showsFocusRing) {
  if (_state->detached || _state->showsFocusRing == showsFocusRing) return;
  _state->showsFocusRing = showsFocusRing;
  _state->updateFocus();
}

bool HybridDesktopViewAttachment::getIsFocused() { return _state->isFocused(); }
bool HybridDesktopViewAttachment::focus() {
  const auto state = _state;
  return state->focus();
}
bool HybridDesktopViewAttachment::blur() {
  const auto state = _state;
  return state->blur();
}

bool HybridDesktopViewAttachment::getAcceptsDrop() { return _state->acceptsDrop; }
void HybridDesktopViewAttachment::setAcceptsDrop(bool acceptsDrop) {
  const auto state = _state;
  if (state->detached || state->acceptsDrop == acceptsDrop) return;
  state->acceptsDrop = acceptsDrop;
  state->updateDrag();
}

void HybridDesktopViewAttachment::setDragSource(const std::optional<DragDropPayload>& payload) {
  const auto state = _state;
  if (state->detached) return;
  state->dragSource = payload;
  state->updateDrag();
}

void HybridDesktopViewAttachment::setOnHoverChange(const std::optional<Callback<void(bool, double, double)>>& listener) {
  if (!_state->detached) _state->onHoverChange = listener;
}
void HybridDesktopViewAttachment::setOnPointerMove(const std::optional<Callback<void(double, double)>>& listener) {
  if (!_state->detached) _state->onPointerMove = listener;
}
void HybridDesktopViewAttachment::setOnSecondaryClick(const std::optional<Callback<void(const DesktopPointerEvent&)>>& listener) {
  if (!_state->detached) _state->onSecondaryClick = listener;
}
void HybridDesktopViewAttachment::setOnMiddleClick(const std::optional<Callback<void(const DesktopPointerEvent&)>>& listener) {
  if (!_state->detached) _state->onMiddleClick = listener;
}
void HybridDesktopViewAttachment::setOnFocusChange(const std::optional<Callback<void(bool)>>& listener) {
  if (!_state->detached) _state->onFocusChange = listener;
}
void HybridDesktopViewAttachment::setOnKeyDown(const std::optional<Callback<bool(const DesktopKeyEvent&)>>& listener) {
  if (!_state->detached) _state->onKeyDown = listener;
}
void HybridDesktopViewAttachment::setOnKeyUp(const std::optional<Callback<void(const DesktopKeyEvent&)>>& listener) {
  if (!_state->detached) _state->onKeyUp = listener;
}
void HybridDesktopViewAttachment::setOnDragHoverChange(const std::optional<Callback<void(bool)>>& listener) {
  if (!_state->detached) _state->onDragHoverChange = listener;
}
void HybridDesktopViewAttachment::setOnDrop(const std::optional<Callback<void(const DropEvent&)>>& listener) {
  if (!_state->detached) _state->onDrop = listener;
}
void HybridDesktopViewAttachment::setOnDragStart(const std::optional<Callback<void()>>& listener) {
  if (!_state->detached) _state->onDragStart = listener;
}
void HybridDesktopViewAttachment::setOnDragEnd(const std::optional<Callback<void(bool)>>& listener) {
  if (!_state->detached) _state->onDragEnd = listener;
}

} // namespace margelo::nitro::desktop
