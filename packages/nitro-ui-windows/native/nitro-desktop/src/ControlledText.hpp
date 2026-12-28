// Keeps a text box in step with a value controlled from JS while the user types, by the rules the macOS controls follow
// (ControlledTextState in DesktopControlSupport.swift). UI thread only.
#pragma once

#include "Controls.hpp"
#include <functional>
#include <memory>
#include <optional>
#include <string>
#include <winrt/Windows.System.h>

namespace margelo::nitro::desktop {

/**
 - A value JS sets is its answer to every edit sent before it, so it is written whenever it differs from the text.
 - An edit JS rejects (it sets no new value) stays while the user edits. The JS value shows again when editing ends.
 - Text being composed by an input method is sent when the composition ends. A JS value that arrives meanwhile, and
   differs, is written then, and replaces the composed text.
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
  controls::TextBox::TextChanged_revoker _changed;
  controls::TextBox::TextCompositionStarted_revoker _started;
  controls::TextBox::TextCompositionEnded_revoker _composed;
  mux::UIElement::LostFocus_revoker _lost;
  mux::UIElement::PreviewKeyDown_revoker _keyDown;
};

} // namespace margelo::nitro::desktop
