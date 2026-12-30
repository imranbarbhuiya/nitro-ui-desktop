// Keeps a text box in step with a value controlled from JS while the user types, by the rules the macOS controls follow
// (ControlledTextState in DesktopControlSupport.swift). UI thread only.
#pragma once

#include "Controls.hpp"
#include <functional>
#include <memory>
#include <optional>
#include <string>
#include <winrt/Microsoft.UI.Dispatching.h>
#include <winrt/Windows.System.h>

namespace margelo::nitro::desktop {

/**
 - A value JS sets is its answer to every edit sent before it, so it is written whenever it differs from the text. It is
   not written over an edit that was not sent yet: that one is sent next, and JS answers it.
 - An edit JS rejects (it sets no new value) stays while the user edits. The JS value shows again when editing ends.
 - Text being composed by an input method is sent when the composition ends. A JS value that arrives meanwhile, and
   differs, is written then, and replaces the composed text.
 - React renders the state an edit sets in a later task, so JS answers after the listener returned. What is submitted
   right after an edit waits for that answer (`afterAnswer`). An edit that JS turns back into the value it had looks like
   one it rejects: React sets nothing, and the text is submitted as typed.
 */
class ControlledText : public std::enable_shared_from_this<ControlledText> {
public:
  struct Listener {
    /** The user changed the text. */
    std::function<void(const std::string&)> changed;
    /** The keyboard focus left the text box, which shows the JS value again after this. */
    std::function<void()> ended;
    /** A key was pressed. Returns whether it was used. */
    std::function<bool(winrt::Windows::System::VirtualKey)> key;
    /** The window is no longer the active one. The text box has its focus back once the window is. */
    std::function<void()> paused = nullptr;
    /** Whether the focus that left the text box is still in the control. Editing goes on then. */
    std::function<bool()> holdsFocus = nullptr;
  };

  explicit ControlledText(Listener listener) : _listener(std::move(listener)) {}

  /** Starts with `box`, which shows the value from now on. */
  void attach(const controls::TextBox& box);
  /** Leaves the text box alone from now on. */
  void detach();
  const controls::TextBox& box() const {
    return _box;
  }
  /** The value JS set. Without one the text is the user's alone. */
  void setValue(const std::optional<std::string>& value);
  /** Writes the JS value into the text box. */
  void showValue();
  /** Shows `text` without reporting it. */
  void write(const std::string& text);
  /** Takes `text` as seen: the change that brings it is not reported. */
  void expect(const std::string& text) {
    _known = text;
  }
  /** The text last reported or written. It differs from the text box's while TextChanged is on its way. */
  const std::string& known() const {
    return _known;
  }
  /** The user changed the text, and TextChanged did not bring that yet. */
  bool isUnreported() const {
    return _box && text() != _known;
  }
  /** Tells JS of `text` with `send`, which JS may answer with a value. */
  void ask(const std::string& text, const std::function<void()>& send);
  /** What JS has last: the text it was told of and has not answered yet, or the value it set. */
  std::string latest() const {
    return _asked ? _sent : _value.value_or("");
  }
  /**
   Calls `run` with the text to submit: with `text` at once, or, while the last edit has no answer, once it has one. That
   is then the value JS set, or `text` if JS sets none in time. A call while another is held back adds nothing.
   */
  void afterAnswer(const std::string& text, std::function<void(const std::string&)> run);
  /** Makes a call that `afterAnswer` still holds back: something else happens now that comes after it. */
  void settle();
  bool isEditing() const;
  /** An input method is composing text, which a write would end. */
  bool isComposing() const {
    return _composing;
  }
  std::string text() const;

private:
  void textChanged();

  Listener _listener;
  controls::TextBox _box{nullptr};
  std::optional<std::string> _value;
  std::string _known;
  bool _composing = false;
  bool _deferred = false;
  /** JS has not answered the last edit, number `_edit`, which told it of `_sent`. */
  bool _asked = false;
  std::string _sent;
  uint64_t _edit = 0;
  /** What `afterAnswer` holds back, and the text it was called with. */
  std::function<void(const std::string&)> _held;
  std::string _heldText;
  winrt::Microsoft::UI::Dispatching::DispatcherQueueTimer _timeout{nullptr};
  winrt::Microsoft::UI::Dispatching::DispatcherQueueTimer::Tick_revoker _timedOut;
  controls::TextBox::TextChanged_revoker _changed;
  controls::TextBox::TextCompositionStarted_revoker _started;
  controls::TextBox::TextCompositionEnded_revoker _composed;
  mux::UIElement::LostFocus_revoker _lost;
  mux::UIElement::PreviewKeyDown_revoker _keyDown;
};

} // namespace margelo::nitro::desktop
