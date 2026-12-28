#include "ControlledText.hpp"
#include <NitroModules/WindowsUIThread.hpp>
#include <algorithm>

namespace margelo::nitro::desktop {
namespace {

/** A XAML event handler that calls `body(text, args)` while the object is alive. */
template <typename Body>
auto on(const std::weak_ptr<ControlledText>& weak, Body body) {
  return [weak, body = std::move(body)](auto&&, auto&& args) {
    try {
      if (const auto self = weak.lock()) body(*self, args);
    } catch (...) {
      reportError();
    }
  };
}

} // namespace

void ControlledText::attach(const controls::TextBox& box) {
  if (box == _box) return;
  _box = box;
  _composing = _deferred = false;
  const auto weak = weak_from_this();
  _changed = box.TextChanged(winrt::auto_revoke, on(weak, [](ControlledText& self, auto&&) { self.textChanged(); }));
  _started = box.TextCompositionStarted(winrt::auto_revoke, on(weak, [](ControlledText& self, auto&&) { self._composing = true; }));
  _composed = box.TextCompositionEnded(winrt::auto_revoke, on(weak, [weak](ControlledText& self, auto&&) {
    self._composing = false;
    // Once the input method is done with the text box.
    windows::enqueueOnUIThread([weak] {
      try {
        const auto text = weak.lock();
        if (!text || text->_composing) return;
        if (std::exchange(text->_deferred, false)) text->showValue();
        else text->textChanged();
      } catch (...) {
        reportError();
      }
    });
  }));
  _lost = box.LostFocus(winrt::auto_revoke, on(weak, [](ControlledText& self, auto&&) {
    // The text box of a window that is no longer active loses its focus event, but not its focus.
    if (self.isEditing()) {
      if (self._listener.paused) self._listener.paused();
      return;
    }
    if (self._listener.holdsFocus && self._listener.holdsFocus()) return;
    // The last change is reported before the end of editing is.
    self.textChanged();
    self._deferred = false;
    if (self._listener.ended) self._listener.ended();
    self.showValue();
  }));
  _keyDown = box.PreviewKeyDown(winrt::auto_revoke, on(weak, [](ControlledText& self, const mux::Input::KeyRoutedEventArgs& args) {
    // An input method uses the same keys to pick and confirm its text.
    if (self._composing || !self._listener.key) return;
    // The key is for the text as it is, also when it comes faster than TextChanged.
    self.textChanged();
    if (self._listener.key(args.Key())) args.Handled(true);
  }));
  if (_value) showValue();
  else _known = text();
}

void ControlledText::detach() {
  _changed.revoke();
  _started.revoke();
  _composed.revoke();
  _lost.revoke();
  _keyDown.revoke();
  _box = nullptr;
  _composing = _deferred = false;
}

bool ControlledText::isEditing() const {
  return _box && _box.FocusState() != mux::FocusState::Unfocused;
}

std::string ControlledText::text() const {
  return _box ? renderer::toUtf8(_box.Text()) : _value.value_or("");
}

void ControlledText::setValue(const std::optional<std::string>& value) {
  if (value == _value) return;
  _value = value;
  if (!value) {
    _deferred = false;
    return;
  }
  if (_composing) _deferred = text() != *value;
  else showValue();
}

void ControlledText::showValue() {
  if (_value) write(*_value);
}

void ControlledText::write(const std::string& next) {
  _known = next;
  if (!_box || text() == next) return;
  const auto wide = renderer::toHString(next);
  // The caret stays at the end, or where it was.
  const auto length = static_cast<int32_t>(wide.size());
  const bool atEnd = _box.SelectionStart() >= static_cast<int32_t>(_box.Text().size());
  const auto caret = atEnd ? length : std::min(_box.SelectionStart(), length);
  _box.Text(wide);
  _box.Select(caret, 0);
}

void ControlledText::textChanged() {
  if (_composing) return;
  const auto next = text();
  if (next == _known) return;
  _known = next;
  if (_listener.changed) _listener.changed(next);
}

} // namespace margelo::nitro::desktop
