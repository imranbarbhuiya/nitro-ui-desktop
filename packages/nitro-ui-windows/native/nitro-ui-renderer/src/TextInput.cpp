#include "NativeElement.hpp"
#include <NitroUIErrors/UncaughtErrorReporter.hpp>
#include <NitroModules/WindowsUIThread.hpp>
#include <NitroUIRenderer/HybridKeyboard.hpp>
#include <NitroUIRenderer/HybridTextInput.hpp>
#include <algorithm>
#include <cmath>
#include <limits>
#include <stdexcept>
#include <string_view>

namespace margelo::nitro::renderer {

namespace controls = mux::Controls;

namespace {

/** HybridTextInput::setLaysOutOnSetText. UI thread only. */
bool laysOutOnSetText = false;

/** `\r\n` and lone `\r` as `\n`: the line breaks JS sees. Each stays one UTF-16 unit, so ranges line up. */
std::string normalized(std::string text) {
  std::string out;
  out.reserve(text.size());
  for (size_t index = 0; index < text.size(); ++index) {
    if (text[index] == '\r') {
      if (index + 1 < text.size() && text[index + 1] == '\n') {
        continue;
      }
      out += '\n';
    } else {
      out += text[index];
    }
  }
  return out;
}

/**
 Centers a single-line TextBox's text and placeholder in a field taller than one line, as UITextField does. The TextBox
 template ignores VerticalContentAlignment, so this sets the template parts themselves once they exist.
 */
void centerTextParts(const mux::DependencyObject& parent) {
  const int32_t count = mux::Media::VisualTreeHelper::GetChildrenCount(parent);
  for (int32_t index = 0; index < count; ++index) {
    const auto child = mux::Media::VisualTreeHelper::GetChild(parent, index);
    if (const auto element = child.try_as<mux::FrameworkElement>()) {
      const auto name = element.Name();
      if (name == L"ContentElement" || name == L"PlaceholderTextContentPresenter") {
        element.VerticalAlignment(mux::VerticalAlignment::Center);
        continue;
      }
    }
    centerTextParts(child);
  }
}

/** The template part of a TextBox with this name, once its template is applied; null before. */
mux::FrameworkElement templatePart(const mux::DependencyObject& parent, std::wstring_view name) {
  const int32_t count = mux::Media::VisualTreeHelper::GetChildrenCount(parent);
  for (int32_t index = 0; index < count; ++index) {
    const auto child = mux::Media::VisualTreeHelper::GetChild(parent, index);
    if (const auto element = child.try_as<mux::FrameworkElement>(); element != nullptr && element.Name() == name) {
      return element;
    }
    if (auto found = templatePart(child, name)) {
      return found;
    }
  }
  return nullptr;
}

/**
 Keeps a multiline input's placeholder on one line, cut with an ellipsis, as iOS draws it (a one-line label over the
 text view) and measures it (one line). WinUI wraps it with the text, and a wrapped placeholder taller than the empty
 input would be clipped.
 */
void placeholderOnOneLine(const controls::TextBox& box) {
  const auto part = templatePart(box, L"PlaceholderTextContentPresenter");
  if (const auto text = part.try_as<controls::TextBlock>()) {
    text.TextWrapping(mux::TextWrapping::NoWrap);
    text.TextTrimming(mux::TextTrimming::CharacterEllipsis);
  } else if (const auto presenter = part.try_as<controls::ContentPresenter>()) {
    presenter.TextWrapping(mux::TextWrapping::NoWrap);
  }
}

/** The TextBox's scroll area (template part ContentElement), once its template is applied; null before. */
controls::ScrollViewer contentElement(const mux::DependencyObject& parent) {
  const int32_t count = mux::Media::VisualTreeHelper::GetChildrenCount(parent);
  for (int32_t index = 0; index < count; ++index) {
    const auto child = mux::Media::VisualTreeHelper::GetChild(parent, index);
    if (const auto scroller = child.try_as<controls::ScrollViewer>(); scroller != nullptr && scroller.Name() == L"ContentElement") {
      return scroller;
    }
    if (auto found = contentElement(child)) {
      return found;
    }
  }
  return nullptr;
}

/** The TextBox's text as JS sees it: the TextBox stores each line break as `\r`. */
std::string fromBox(const winrt::hstring& text) {
  auto utf8 = toUtf8(text);
  std::replace(utf8.begin(), utf8.end(), '\r', '\n');
  return utf8;
}

int32_t utf16Length(const std::string& text) {
  return static_cast<int32_t>(toHString(text).size());
}

void report() {
  nitroui::UncaughtErrorReporter::report(ErrorSource::UICallback, std::current_exception());
}

/** The TextBox's event registrations, released with the rest of the XAML on the UI thread. */
struct TextHandlers {
  controls::TextBox::BeforeTextChanging_revoker before;
  controls::TextBox::TextChanging_revoker changing;
  controls::TextBox::TextChanged_revoker changed;
  controls::TextBox::SelectionChanged_revoker selection;
  controls::TextBox::TextCompositionStarted_revoker compositionStarted;
  controls::TextBox::TextCompositionChanged_revoker compositionChanged;
  controls::TextBox::TextCompositionEnded_revoker compositionEnded;
  /**
   A multiline input's scroll area, whose text the input measures (measure), and its callbacks: ExtentHeight asks for a
   pass when the text grows past the height held, ViewportWidth when the text area gets a new width (measure).
   */
  mux::FrameworkElement::Loaded_revoker loaded;
  controls::ScrollViewer content{nullptr};
  int64_t extentCallback = 0;
  int64_t viewportCallback = 0;

  TextHandlers() = default;
  TextHandlers(const TextHandlers&) = delete;
  TextHandlers& operator=(const TextHandlers&) = delete;
  ~TextHandlers() {
    if (content != nullptr) {
      content.UnregisterPropertyChangedCallback(controls::ScrollViewer::ExtentHeightProperty(), extentCallback);
      content.UnregisterPropertyChangedCallback(controls::ScrollViewer::ViewportWidthProperty(), viewportCallback);
    }
  }
};

/** A multiline input's scroll area (the TextBox's template part ContentElement), once found; null otherwise. */
controls::ScrollViewer textArea(const NativeElement& native) {
  const auto* handlers = static_cast<const TextHandlers*>(native.extension.get());
  return handlers != nullptr ? handlers->content : nullptr;
}

/** The text laid out inside a multiline input's scroll area, which the input measures for its height; null until then. */
mux::UIElement textView(const NativeElement& native) {
  const auto area = textArea(native);
  return area == nullptr ? nullptr : area.Content().try_as<mux::UIElement>();
}

} // namespace

HybridTextInput::HybridTextInput(bool multiline) : WinView(Kind::TextInput), _multiline(multiline) {
  NLSetMeasureCallback(node(), this, &HybridTextInput::measure);
  auto box = _native->textBox;
  // Points stay points: the app lays text out itself, as Label does.
  box.IsTextScaleFactorEnabled(false);
  box.AcceptsReturn(multiline);
  box.TextWrapping(multiline ? mux::TextWrapping::Wrap : mux::TextWrapping::NoWrap);
  if (multiline) {
    controls::ScrollViewer::SetVerticalScrollBarVisibility(box, controls::ScrollBarVisibility::Auto);
  } else {
    // Loaded again after reparenting: harmless, the parts are already centered.
    box.Loaded([](const winrt::Windows::Foundation::IInspectable& sender, const mux::RoutedEventArgs&) {
      centerTextParts(sender.as<mux::DependencyObject>());
    });
  }
}

std::vector<std::shared_ptr<HybridTextInput>> HybridTextInput::focusedInputs() {
  // XAML's focus state, not GotFocus and LostFocus: a window that is not active raises LostFocus on its focused text box,
  // which stays focused (FocusState Programmatic) and has the keyboard again once the window is activated.
  std::vector<std::shared_ptr<HybridTextInput>> inputs;
  WinContext::forEachView([&inputs](WinView& view) {
    if (auto* input = dynamic_cast<HybridTextInput*>(&view); input != nullptr && input->_native != nullptr && input->getIsFocused()) {
      if (auto shared = std::dynamic_pointer_cast<HybridTextInput>(input->weak_from_this().lock())) {
        inputs.push_back(std::move(shared));
      }
    }
  });
  return inputs;
}

NLSize HybridTextInput::measure(void* context, float width, NLConstraintMode widthMode, float height, NLConstraintMode heightMode) {
  auto* self = static_cast<HybridTextInput*>(context);
  constexpr float infinity = std::numeric_limits<float>::infinity();
  const float availableWidth = widthMode == NLMeasureUndefined || !std::isfinite(width) ? infinity : width;
  const float availableHeight = heightMode == NLMeasureUndefined || !std::isfinite(height) ? infinity : height;
  auto box = self->_native->textBox;
  box.Measure({availableWidth, availableHeight});
  const auto desired = box.DesiredSize();
  float resultWidth = desired.Width;
  float resultHeight = desired.Height;
  if (widthMode == NLMeasureExactly) {
    resultWidth = width;
  } else if (widthMode == NLMeasureAtMost && std::isfinite(width)) {
    resultWidth = std::min(resultWidth, width);
  }
  if (self->_multiline) {
    // A multiline TextBox animates its height toward its text, so its own measure trails the text by a few frames, and
    // its scroll area's extent is never less than its viewport. The text itself is measured instead, at the width it
    // has on screen, without a height limit. A new width on screen asks for another pass (attachHandlers): the extent
    // alone would not when the text gets shorter, as it stays at the height held.
    if (auto text = textView(*self->_native)) {
      const auto padding = box.Padding();
      const auto border = box.BorderThickness();
      double textWidth = textArea(*self->_native).ViewportWidth();
      if (textWidth <= 0) {
        textWidth = std::isfinite(availableWidth) ? availableWidth - padding.Left - padding.Right - border.Left - border.Right : infinity;
      }
      text.InvalidateMeasure();
      text.Measure({static_cast<float>(std::max(textWidth, 0.0)), infinity});
      const double chrome = padding.Top + padding.Bottom + border.Top + border.Bottom;
      resultHeight = static_cast<float>(std::max(self->_ownMinHeight.value_or(box.MinHeight()), chrome + text.DesiredSize().Height));
    }
  }
  if (heightMode == NLMeasureExactly) {
    resultHeight = height;
  } else if (heightMode == NLMeasureAtMost && std::isfinite(height)) {
    resultHeight = std::min(resultHeight, height);
  }
  return NLSize{resultWidth, resultHeight};
}

// ------------------------------------------------------------------------------------------- state
std::string HybridTextInput::getText() {
  return fromBox(_native->textBox.Text());
}

std::optional<TextRange> HybridTextInput::getSelectedTextRange() {
  const auto start = _native->textBox.SelectionStart();
  return TextRange(start, start + _native->textBox.SelectionLength());
}

std::optional<TextRange> HybridTextInput::getMarkedTextRange() {
  if (!_composing) {
    return std::nullopt;
  }
  return TextRange(_compositionStart, _compositionStart + _compositionLength);
}

void HybridTextInput::setPlaceholder(const std::optional<std::string>& placeholder) {
  _placeholder = placeholder;
  // The TextBox's automation peer names the field after its placeholder when it has no other name.
  _native->textBox.PlaceholderText(toHString(placeholder.value_or("")));
  contentSizeChanged();
}

bool HybridTextInput::getIsFocused() {
  return _native->textBox.FocusState() != mux::FocusState::Unfocused;
}

void HybridTextInput::setIsUserInteractionEnabled(bool enabled) {
  WinView::setIsUserInteractionEnabled(enabled);
  // Not just unclickable: neither the keyboard nor UI Automation edits it either.
  _native->textBox.IsReadOnly(!enabled);
  _native->textBox.IsTabStop(enabled);
}

void HybridTextInput::setBorderWidth(const std::optional<double>& borderWidth) {
  WinView::setBorderWidth(borderWidth);
  // The TextBox's height held to the frame leaves room for the border: a new border alone changes no frame.
  holdHeightToFrame();
}

TextInputChange HybridTextInput::snapshot() {
  return TextInputChange(getText(), getSelectedTextRange(), getMarkedTextRange());
}

// ------------------------------------------------------------------------------------------- programmatic changes
void HybridTextInput::setText(const std::string& text) {
  const auto value = normalized(text);
  if (value == getText()) {
    // Already shown, provisional composition text included (iOS compares its text first too): an app echoing
    // onTextChanged's text back leaves nothing to apply later, and drops a value queued during the composition.
    _pendingText.reset();
    if (!_composing) {
      _knownText = value;
    }
    return;
  }
  if (_composing) {
    // Writing into the TextBox now would cancel the user's composition: apply it once the IME is done.
    _pendingText = value;
    return;
  }
  _pendingText.reset();
  _textBeforeComposition.reset();
  replaceText(value);
  _knownText = value;
  _knownSelection = getSelectedTextRange();
  contentSizeChanged();
  if (laysOutOnSetText) {
    _native->textBox.UpdateLayout();
  }
}

void HybridTextInput::setLaysOutOnSetText(bool laysOut) {
  laysOutOnSetText = laysOut;
}

void HybridTextInput::replaceText(const std::string& text, std::optional<int32_t> caret) {
  auto box = _native->textBox;
  const int32_t length = utf16Length(text);
  int32_t start = caret.value_or(box.SelectionStart());
  int32_t selected = caret.has_value() ? 0 : box.SelectionLength();
  start = std::clamp(start, 0, length);
  selected = std::clamp(selected, 0, length - start);
  _programmatic++;
  try {
    box.Text(toHString(text));
    box.Select(start, selected);
  } catch (...) {
    _programmatic--;
    throw;
  }
  _programmatic--;
}

void HybridTextInput::setOnBeforeTextChange(const std::optional<BeforeTextChange>& callback) {
  _onBeforeTextChange = callback;
  attachHandlers();
}

std::optional<std::string> HybridTextInput::filter(const std::string& before, const std::string& proposed) {
  if (!_onBeforeTextChange.has_value()) {
    return std::nullopt;
  }
  auto callback = *_onBeforeTextChange;
  std::string decided;
  try {
    decided = normalized(callback.callSync(TextInputEdit(before, proposed)));
  } catch (...) {
    // A throwing filter rejects the edit.
    report();
    return before;
  }
  if (decided == proposed) {
    return std::nullopt;
  }
  return decided;
}

// ------------------------------------------------------------------------------------------- focus
bool HybridTextInput::focus() {
  attachHandlers();
  return _native->textBox.Focus(mux::FocusState::Programmatic);
}

bool HybridTextInput::blur() {
  if (!getIsFocused()) {
    return true;
  }
  // XAML has no "unfocus": move focus to the root view's panel, briefly a tab stop, so it stays out of the Tab order.
  std::shared_ptr<WinView> root = sharedView();
  while (auto parent = root->parentView()) {
    root = parent;
  }
  if (auto panel = root->native().panel; panel != nullptr) {
    panel.IsTabStop(true);
    panel.Focus(mux::FocusState::Programmatic);
    panel.IsTabStop(false);
  }
  return !getIsFocused();
}

// ------------------------------------------------------------------------------------------- listeners
template <typename T>
ListenerSubscription HybridTextInput::addListener(const Listeners<T>& listeners, const T& listener) {
  attachHandlers();
  const int id = _nextListener++;
  listeners->insert_or_assign(id, listener);
  std::weak_ptr<std::map<int, T>> weak = listeners;
  return ListenerSubscription(Callback<void()>::make([weak, id] {
    if (auto map = weak.lock()) {
      map->erase(id);
    }
  }));
}

ListenerSubscription HybridTextInput::addOnTextChangedListener(const ChangeListener& listener) {
  return addListener(_textListeners, listener);
}
ListenerSubscription HybridTextInput::addOnSelectionChangedListener(const ChangeListener& listener) {
  return addListener(_selectionListeners, listener);
}
ListenerSubscription HybridTextInput::addOnLayoutInvalidatedListener(const LayoutListener& listener) {
  return addListener(_layoutListeners, listener);
}

void HybridTextInput::emitText() {
  const auto change = snapshot();
  _knownSelection = change.selectedTextRange;
  _knownMarked = change.markedTextRange;
  // Copied: a listener may add or remove listeners, or drop this view.
  auto listeners = *_textListeners;
  for (auto& [id, listener] : listeners) {
    try {
      listener.callSync(change);
    } catch (...) {
      report();
    }
  }
}

void HybridTextInput::emitSelection() {
  const auto change = snapshot();
  const auto same = [](const std::optional<TextRange>& a, const std::optional<TextRange>& b) {
    return a.has_value() == b.has_value() && (!a.has_value() || (a->start == b->start && a->end == b->end));
  };
  if (same(change.selectedTextRange, _knownSelection) && same(change.markedTextRange, _knownMarked)) {
    return;
  }
  _knownSelection = change.selectedTextRange;
  _knownMarked = change.markedTextRange;
  auto listeners = *_selectionListeners;
  for (auto& [id, listener] : listeners) {
    try {
      listener.callSync(change);
    } catch (...) {
      report();
    }
  }
}

void HybridTextInput::contentSizeChanged() {
  // NitroUI 0.6 lays an input out from native code: JS no longer asks for a pass when its listeners fire.
  invalidateLayout();
  auto listeners = *_layoutListeners;
  for (auto& [id, listener] : listeners) {
    try {
      listener.callSync();
    } catch (...) {
      report();
    }
  }
}

// ------------------------------------------------------------------------------------------- native edits
void HybridTextInput::frameChanged() {
  attachHandlers();
  holdHeightToFrame();
}

void HybridTextInput::holdHeightToFrame() {
  // Only once the input measures its text itself (measure): held, the TextBox measures as tall as its frame.
  if (!_multiline || textView(*_native) == nullptr) {
    return;
  }
  auto box = _native->textBox;
  if (!_ownMinHeight.has_value()) {
    _ownMinHeight = box.MinHeight();
  }
  const auto border = _native->surface.BorderThickness();
  const double height = std::max(*_ownMinHeight, static_cast<double>(frame().height) - border.Top - border.Bottom);
  if (box.MinHeight() != height || box.MaxHeight() != height) {
    box.MinHeight(height);
    box.MaxHeight(height);
  }
}

void HybridTextInput::attachHandlers() {
  if (_native->extension != nullptr) {
    return;
  }
  auto handlers = std::make_shared<TextHandlers>();
  // Weak: a view finalized on another thread keeps its XAML until the UI thread releases it, and must not be revived.
  // Each handler holds a strong reference while it runs, so a listener that drops the view cannot free it mid-call.
  std::weak_ptr<WinView> weak = sharedView();
  const auto self = [weak] { return std::dynamic_pointer_cast<HybridTextInput>(weak.lock()); };
  auto box = _native->textBox;
  handlers->before = box.BeforeTextChanging(winrt::auto_revoke, [self](auto&&, controls::TextBoxBeforeTextChangingEventArgs const& args) {
    if (auto input = self()) {
      if (input->beforeTextChanging(fromBox(args.NewText()))) {
        args.Cancel(true);
      }
    }
  });
  handlers->changing = box.TextChanging(winrt::auto_revoke, [self](auto&&, auto&&) {
    if (auto input = self()) {
      input->textChanging();
    }
  });
  handlers->changed = box.TextChanged(winrt::auto_revoke, [self](auto&&, auto&&) {
    if (auto input = self()) {
      input->textChanged();
    }
  });
  if (_multiline) {
    // The text is laid out in XAML's layout pass, after the change that asked for a pass: its height asks again when it
    // changes, in the same layout pass. Not the layout listeners: this can run inside a React commit (a synchronous
    // layout), where JS must not be called.
    std::weak_ptr<TextHandlers> weakHandlers = handlers;
    const auto watch = [self, weakHandlers](const controls::TextBox& box) {
      auto watched = weakHandlers.lock();
      if (watched == nullptr || watched->content != nullptr) {
        return;
      }
      watched->content = contentElement(box);
      if (auto input = self(); input != nullptr && watched->content != nullptr) {
        input->holdHeightToFrame();
      }
      if (watched->content != nullptr) {
        placeholderOnOneLine(box);
        const auto askForPass = [self](auto&&, auto&&) {
          if (auto input = self()) {
            input->invalidateLayout();
          }
        };
        watched->extentCallback = watched->content.RegisterPropertyChangedCallback(controls::ScrollViewer::ExtentHeightProperty(), askForPass);
        watched->viewportCallback = watched->content.RegisterPropertyChangedCallback(controls::ScrollViewer::ViewportWidthProperty(), askForPass);
      }
    };
    handlers->loaded = box.Loaded(winrt::auto_revoke, [watch](const winrt::Windows::Foundation::IInspectable& sender, auto&&) { watch(sender.as<controls::TextBox>()); });
    watch(box);
  }
  handlers->selection = box.SelectionChanged(winrt::auto_revoke, [self](auto&&, auto&&) {
    if (auto input = self()) {
      input->selectionChanged();
    }
  });
  handlers->compositionStarted =
      box.TextCompositionStarted(winrt::auto_revoke, [self](auto&&, controls::TextCompositionStartedEventArgs const& args) {
        if (auto input = self()) {
          input->compositionStarted(args.StartIndex(), args.Length());
        }
      });
  handlers->compositionChanged =
      box.TextCompositionChanged(winrt::auto_revoke, [self](auto&&, controls::TextCompositionChangedEventArgs const& args) {
        if (auto input = self()) {
          input->compositionChanged(args.StartIndex(), args.Length());
        }
      });
  handlers->compositionEnded = box.TextCompositionEnded(winrt::auto_revoke, [self](auto&&, auto&&) {
    if (auto input = self()) {
      input->compositionEnded();
    }
  });
  _native->extension = std::move(handlers);
  _knownText = getText();
  _knownSelection = getSelectedTextRange();
}

bool HybridTextInput::beforeTextChanging(const std::string& proposed) {
  // A transformation decided for an edit that never reached TextChanging is stale.
  _transform.reset();
  // Programmatic changes bypass the filter; provisional composition text is evaluated once confirmed.
  if (_programmatic > 0 || _composing) {
    return false;
  }
  const auto before = getText();
  const auto decided = filter(before, proposed);
  if (!decided.has_value()) {
    return false;
  }
  if (*decided == before) {
    return true;
  }
  // Transformed: let the edit through and replace it in TextChanging, before it renders.
  _transform = decided;
  return false;
}

void HybridTextInput::textChanging() {
  if (!_transform.has_value() || _programmatic > 0) {
    return;
  }
  const auto text = std::move(*_transform);
  _transform.reset();
  // The caret stays where the edit left it, moved by however much the transformation grew or shrank the text.
  const auto proposedLength = utf16Length(getText());
  const auto caret = _native->textBox.SelectionStart() + (utf16Length(text) - proposedLength);
  replaceText(text, caret);
}

void HybridTextInput::textChanged() {
  const auto text = getText();
  if (text == _knownText) {
    // A programmatic replacement (setText), or no change JS has not seen.
    emitSelection();
    return;
  }
  _knownText = text;
  contentSizeChanged();
  if (!_composing) {
    emitText();
    return;
  }
  // During a composition the change is reported once, with the marked range of the same keystroke: when the
  // TextCompositionChanged carrying it comes (in either order with this event), or from a task if none comes.
  if (!_compositionTextPending) {
    _compositionTextPending = true;
    const uint64_t generation = ++_compositionGeneration;
    std::weak_ptr<WinView> weak = sharedView();
    nitro::windows::enqueueOnUIThread([weak, generation] {
      // Only this change's task: a later change has a task of its own.
      if (auto input = std::dynamic_pointer_cast<HybridTextInput>(weak.lock()); input != nullptr && input->_compositionGeneration == generation) {
        input->flushCompositionText();
      }
    });
  }
}

void HybridTextInput::flushCompositionText() {
  if (!_compositionTextPending) {
    return;
  }
  _compositionTextPending = false;
  emitTextAndSelection();
}

void HybridTextInput::emitTextAndSelection() {
  // As on iOS: text listeners hear of the change, then selection listeners, both with its marked range. emitText records
  // the ranges it reported; selection listeners compare with what they last heard.
  const auto selection = _knownSelection;
  const auto marked = _knownMarked;
  emitText();
  _knownSelection = selection;
  _knownMarked = marked;
  emitSelection();
}

void HybridTextInput::selectionChanged() {
  if (_programmatic > 0) {
    return;
  }
  emitSelection();
}

void HybridTextInput::compositionStarted(int32_t start, int32_t length) {
  _composing = true;
  // What the box shows now: _knownText follows TextChanged, which XAML raises later.
  if (!_textBeforeComposition.has_value()) {
    _textBeforeComposition = getText();
  }
  _compositionStart = start;
  _compositionLength = length;
  emitSelection();
}

void HybridTextInput::compositionChanged(int32_t start, int32_t length) {
  const bool moved = start != _compositionStart || length != _compositionLength;
  _compositionStart = start;
  _compositionLength = length;
  if (const auto text = getText(); text != _knownText) {
    // The keystroke's text change, whose TextChanged has not come yet: reported now, with this range; TextChanged then
    // finds nothing new.
    _knownText = text;
    contentSizeChanged();
    _compositionTextPending = true;
  }
  if (_compositionTextPending) {
    flushCompositionText();
    return;
  }
  if (moved) {
    // The marked range changed and the text did not: text and selection listeners both hear of it, as on iOS.
    emitTextAndSelection();
    return;
  }
  emitSelection();
}

void HybridTextInput::compositionEnded() {
  // What listeners hear from now on has no marked range.
  _composing = false;
  if (_compositionTextPending) {
    flushCompositionText();
  } else if (_knownMarked.has_value()) {
    // Committed without a text change (a Korean syllable): the marked range ended, which text listeners hear too, as on iOS.
    emitTextAndSelection();
  } else {
    emitSelection();
  }
  // After the IME's own handling of the end of the composition, not inside it.
  std::weak_ptr<WinView> weak = sharedView();
  nitro::windows::enqueueOnUIThread([weak] {
    auto input = std::dynamic_pointer_cast<HybridTextInput>(weak.lock());
    if (input == nullptr || input->_composing) {
      return;
    }
    try {
      if (const auto before = std::exchange(input->_textBeforeComposition, std::nullopt); before.has_value()) {
        const auto confirmed = input->getText();
        if (const auto decided = input->filter(*before, confirmed); decided.has_value()) {
          const auto caret = input->_native->textBox.SelectionStart() + (utf16Length(*decided) - utf16Length(confirmed));
          input->replaceText(*decided, caret);
          input->textChanged();
        }
      }
      if (auto pending = std::move(input->_pendingText); pending.has_value()) {
        input->_pendingText.reset();
        input->setText(*pending);
      }
    } catch (...) {
      report();
    }
  });
}

// ------------------------------------------------------------------------------------------- Keyboard
Promise<void> HybridKeyboard::dismiss(const std::optional<KeyboardDismissOptions>& options) {
  // There is no docked software keyboard to hide: dismissing ends editing, which also closes the touch keyboard Windows
  // shows for touch input. keepFocus leaves the input focused, as with a hardware keyboard on iOS. Each window keeps a
  // focused element of its own, so editing ends in every window, the ones that are not active included; it resolves once
  // no text input has focus.
  auto promise = Promise<void>::pending();
  try {
    const bool keepFocus = options.has_value() && options->keepFocus.value_or(false);
    if (!keepFocus) {
      for (const auto& input : HybridTextInput::focusedInputs()) {
        if (!input->blur()) {
          throw std::runtime_error("Keyboard.dismiss() could not move keyboard focus out of a text input.");
        }
      }
    }
    promise.resolve();
  } catch (...) {
    promise.reject(std::current_exception());
  }
  return promise;
}

} // namespace margelo::nitro::renderer
