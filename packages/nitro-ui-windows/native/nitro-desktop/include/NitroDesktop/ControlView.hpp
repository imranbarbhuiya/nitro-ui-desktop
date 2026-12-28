#pragma once
#include <NitroDesktop/ControlSize.hpp>
#include <NitroUIRenderer/HandlerOwner.hpp>
#include <NitroUIRenderer/WinView.hpp>
#include <cstdint>
#include <functional>
#include <memory>
#include <optional>
#include <string>

namespace margelo::nitro::desktop {

struct ControlParts;

/**
 Shared base of the native controls: a view whose content is a WinUI control, laid out at the size that control wants.
 Its XAML is a `ControlParts` (src/Controls.hpp) in `native().extension`, released on the UI thread with the rest.

 Controls are controlled from JS: a change the user makes is sent to JS (`propose`), and when JS sets no value while
 handling it, the control shows the value JS set last again.
 */
class ControlView : public renderer::WinView {
public:
  using Owner = renderer::HandlerOwner<ControlView>;

  ~ControlView() override;
  const char* typeName() const override {
    return "DesktopControl";
  }
  void setIsUserInteractionEnabled(bool enabled) override;

  /** What the control's XAML handlers hold instead of the view. */
  const std::shared_ptr<Owner>& handlerOwner() const {
    return _owner;
  }
  /** Whether the control is being set from JS: the events that raises are not the user's. */
  bool isApplying() const {
    return _applying > 0;
  }

protected:
  ControlView();
  /** Puts the control into the view. Called once, from the subclass's constructor. */
  void mount(std::shared_ptr<ControlParts> parts);
  /** What the tooltip, the accessibility label and the enabled state apply to, after `ControlParts::content` changed. */
  void contentReplaced();
  /** The control wants another size. */
  void contentSizeChanged();
  /**
   Keeps the keyboard away from the controls inside while the view takes no input. Again after new ones are made: `mount`
   and `contentReplaced` see to that for the content itself.
   */
  void applyInteraction();
  /** Runs `change` with `isApplying()` true. */
  void apply(const std::function<void()>& change);
  /** JS set the controlled value. */
  void valueSet() {
    ++_generation;
  }
  /** Sends a change the user made to JS, and runs `restore` if JS set no value meanwhile. */
  void propose(const std::function<void()>& send, const std::function<void()>& restore);

  /**
   As `propose`, for controls that finish a change of their own after they raise its event, and would show that one: they
   show JS's value once the event is over. `show` must do nothing while `_reporting`.
   */
  void proposeInEvent(const std::function<void()>& send, const std::function<void(ControlView&)>& show);

  virtual void applyEnabled();
  virtual void applyControlSize() {}
  virtual void applyTint() {}
  virtual void applyAccessibilityLabel();
  void applyTooltip();

  bool _disabled = false;
  ControlSize _controlSize = ControlSize::REGULAR;
  std::optional<double> _tintColor;
  std::optional<std::string> _tooltip;
  std::optional<std::string> _accessibilityLabel;
  /** The least size the view takes when its layout sets none, in points. */
  double _minWidth = 0;
  double _minHeight = 0;
  /** Whether that size grows with what the control wants. A scrolling list wants room for every row, and builds them all. */
  bool _measuresContent = true;
  /** JS is hearing of a change from `proposeInEvent`. */
  bool _reporting = false;

private:
  static NLSize measure(void* context, float width, NLConstraintMode widthMode, float height, NLConstraintMode heightMode);

  std::shared_ptr<Owner> _owner = std::make_shared<Owner>();
  int _applying = 0;
  uint64_t _generation = 0;
};

/** The members every control's spec has. `Stub` is the generated mixin of that spec. */
template <typename Stub>
class DesktopControl : public Stub, public ControlView {
public:
  ControlSize getControlSize() override {
    return _controlSize;
  }
  void setControlSize(ControlSize controlSize) override {
    if (controlSize == _controlSize) return;
    _controlSize = controlSize;
    applyControlSize();
    contentSizeChanged();
  }
  std::optional<std::string> getTooltip() override {
    return _tooltip;
  }
  void setTooltip(const std::optional<std::string>& tooltip) override {
    _tooltip = tooltip;
    applyTooltip();
  }
  std::optional<std::string> getAccessibilityLabel() override {
    return _accessibilityLabel;
  }
  void setAccessibilityLabel(const std::optional<std::string>& accessibilityLabel) override {
    _accessibilityLabel = accessibilityLabel;
    applyAccessibilityLabel();
  }
};

/** A control that can be disabled: every one but the progress indicator. */
template <typename Stub>
class InputControl : public DesktopControl<Stub> {
public:
  bool getDisabled() override {
    return this->_disabled;
  }
  void setDisabled(bool disabled) override {
    if (disabled == this->_disabled) return;
    this->_disabled = disabled;
    this->applyEnabled();
  }
};

/** An input control with a `tintColor`. */
template <typename Stub>
class TintedControl : public InputControl<Stub> {
public:
  std::optional<double> getTintColor() override {
    return this->_tintColor;
  }
  void setTintColor(const std::optional<double>& tintColor) override {
    if (tintColor == this->_tintColor) return;
    this->_tintColor = tintColor;
    this->applyTint();
  }
};

} // namespace margelo::nitro::desktop
