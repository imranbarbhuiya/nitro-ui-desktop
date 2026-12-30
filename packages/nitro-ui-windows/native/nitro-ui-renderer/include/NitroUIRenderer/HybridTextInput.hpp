#pragma once
#include <NitroUIRenderer/HybridTextInputStub.hpp>
#include <NitroUIRenderer/WinView.hpp>
#include <map>
#include <memory>
#include <optional>
#include <vector>
#include <string>

namespace margelo::nitro::renderer {

/**
 A WinUI `TextBox` (single-line, or multiline with wrapping and Enter for new lines), created by
 `Application.createTextInput`. Text, selection and composition ranges are in UTF-16 code units, with `\n` line breaks
 (the TextBox stores `\r`, one unit as well).

 IME composition is left alone: `setText` waits until the composition ends, and the edit filter
 (`setOnBeforeTextChange`) sees the confirmed text instead of each provisional step. `setText` does not emit a text
 change, like iOS.
 */
class HybridTextInput final : public HybridTextInputStub, public WinView {
public:
  using BeforeTextChange = Callback<std::string(const TextInputEdit&)>;
  using ChangeListener = Callback<void(const TextInputChange&)>;
  using LayoutListener = Callback<void()>;

  explicit HybridTextInput(bool multiline);

  bool getMultiline() override {
    return _multiline;
  }
  std::string getText() override;
  std::optional<TextRange> getSelectedTextRange() override;
  std::optional<TextRange> getMarkedTextRange() override;
  std::optional<std::string> getPlaceholder() override {
    return _placeholder;
  }
  void setPlaceholder(const std::optional<std::string>& placeholder) override;
  bool getIsFocused() override;
  /** Also makes the TextBox read-only and takes it out of the Tab order, so it is not editable at all. */
  void setIsUserInteractionEnabled(bool enabled) override;
  void setBorderWidth(const std::optional<double>& borderWidth) override;
  void setText(const std::string& text) override;
  void setOnBeforeTextChange(const std::optional<BeforeTextChange>& callback) override;
  bool focus() override;
  bool blur() override;
  ListenerSubscription addOnTextChangedListener(const ChangeListener& listener) override;
  ListenerSubscription addOnSelectionChangedListener(const ChangeListener& listener) override;
  ListenerSubscription addOnLayoutInvalidatedListener(const LayoutListener& listener) override;

  const char* typeName() const override {
    return "TextInput";
  }
  std::string ownText() const override {
    return {};
  }
  /**
   The text inputs XAML has focused, in any window: the one with the keyboard, and those focused in windows that are not
   active (which get the keyboard back when activated). UI thread.
   */
  static std::vector<std::shared_ptr<HybridTextInput>> focusedInputs();
  /**
   Tests only: setText lays the window out at once (UpdateLayout), as WinUI builds do where a TextBox whose line count
   changes lays itself out (EN_REQUESTRESIZE). setText from a React effect then runs a layout pass inside the commit.
   UI thread.
   */
  static void setLaysOutOnSetText(bool laysOut);

  // XAML event handlers (TextInput.cpp). UI thread.
  /** Returns whether to cancel the edit to `proposed` (the full text it would leave, with `\n` line breaks). */
  bool beforeTextChanging(const std::string& proposed);
  void textChanging();
  void textChanged();
  void selectionChanged();
  void compositionStarted(int32_t start, int32_t length);
  void compositionChanged(int32_t start, int32_t length);
  void compositionEnded();

protected:
  void frameChanged() override;

private:
  template <typename T>
  using Listeners = std::shared_ptr<std::map<int, T>>;

  static NLSize measure(void* context, float width, NLConstraintMode widthMode, float height, NLConstraintMode heightMode);
  void attachHandlers();
  /** Sets the TextBox text without running the edit filter or emitting a change, keeping the selection in bounds. */
  void replaceText(const std::string& text, std::optional<int32_t> caret = std::nullopt);
  /** Runs the edit filter on `proposed` (the full text). Returns the text to keep, or nullopt to accept `proposed`. */
  std::optional<std::string> filter(const std::string& before, const std::string& proposed);
  TextInputChange snapshot();
  void emitText();
  void emitSelection();
  /** The text or placeholder changed what the input measures: it lays itself out and tells the layout listeners. */
  void contentSizeChanged();
  /**
   Holds a multiline TextBox at its frame's height. A multiline TextBox animates its own height to its text (a dependent
   animation that outranks any height set on it), so without this it would trail its frame for a few frames with part of
   its text scrolled out of view. Its minimum and maximum height outrank that animation.
   */
  void holdHeightToFrame();
  template <typename T>
  ListenerSubscription addListener(const Listeners<T>& listeners, const T& listener);

  bool _multiline;
  /** The TextBox's own minimum height (its style's), before holdHeightToFrame replaced it. */
  std::optional<double> _ownMinHeight;
  std::optional<std::string> _placeholder;
  std::optional<BeforeTextChange> _onBeforeTextChange;
  Listeners<ChangeListener> _textListeners = std::make_shared<std::map<int, ChangeListener>>();
  Listeners<ChangeListener> _selectionListeners = std::make_shared<std::map<int, ChangeListener>>();
  Listeners<LayoutListener> _layoutListeners = std::make_shared<std::map<int, LayoutListener>>();
  int _nextListener = 1;
  /** The text JS last saw: set by setText or emitted. A TextChanged that leaves it equal is not reported. */
  std::string _knownText;
  std::optional<TextRange> _knownSelection;
  std::optional<TextRange> _knownMarked;
  /** Programmatic replacements in progress: the TextBox events they raise are not user edits. */
  int _programmatic = 0;
  bool _composing = false;
  int32_t _compositionStart = 0;
  int32_t _compositionLength = 0;
  /**
   The text before the composition began, the `text` of the edit the filter sees when it is confirmed. Kept until the
   filter ran, from the first of several compositions when an input method starts the next one before that. Not set once
   setText replaced the text: its value does not go through the filter.
   */
  std::optional<std::string> _textBeforeComposition;
  /** A setText that arrived during composition, applied when it ends. */
  std::optional<std::string> _pendingText;
  /**
   A text change during a composition not reported yet: it waits for the TextCompositionChanged that carries its marked
   range, or for a UI-thread task (of this generation) if none comes.
   */
  bool _compositionTextPending = false;
  uint64_t _compositionGeneration = 0;
  /** Reports a pending composition text change (emitTextAndSelection). */
  void flushCompositionText();
  /** Text listeners hear of the current change, then selection listeners if their ranges changed, as on iOS. */
  void emitTextAndSelection();
  /** The filter's transformation of the edit in progress, applied in TextChanging (before it renders). */
  std::optional<std::string> _transform;
};

} // namespace margelo::nitro::renderer
