#include "NativeElement.hpp"
#include <NitroModules/GlobalErrorHandler.hpp>
#include <NitroUIRenderer/HybridLabel.hpp>
#include <NitroUIRenderer/HybridTapGestureRecognizer.hpp>
#include <cmath>
#include <limits>

namespace margelo::nitro::renderer {

using winrt::Windows::Foundation::Size;
namespace media = mux::Media;

// ------------------------------------------------------------------------------------------- Tap
void HybridTapGestureRecognizer::fire(const std::shared_ptr<WinView>& view) {
  auto self = std::dynamic_pointer_cast<HybridTapGestureRecognizerSpec>(shared_from_this());
  if (_shouldBegin.has_value() && !_shouldBegin->callSync(self, view)) {
    // Declined: nothing fires, and the recognizer is ready for the next tap.
    return;
  }
  _state = GestureRecognizerState::ENDED;
  if (_onTap.has_value()) {
    _onTap->callSync(self, view);
  }
  _state = GestureRecognizerState::POSSIBLE;
}

// ------------------------------------------------------------------------------------------- Label
HybridLabel::HybridLabel(const std::optional<IOSTextRenderer>& iosRenderer)
    : WinView(Kind::Label), _iosRenderer(iosRenderer.value_or(IOSTextRenderer::LABEL)) {
  NLSetMeasureCallback(node(), this, &HybridLabel::measure);
  auto text = _native->text;
  text.FontSize(_fontSize);
  text.Foreground(toBrush(_color));
  text.TextWrapping(mux::TextWrapping::Wrap);
  text.TextTrimming(mux::TextTrimming::CharacterEllipsis);
}

NLSize HybridLabel::measure(void* context, float width, NLConstraintMode widthMode, float height, NLConstraintMode heightMode) {
  auto* self = static_cast<HybridLabel*>(context);
  constexpr float infinity = std::numeric_limits<float>::infinity();
  const float availableWidth = widthMode == NLMeasureUndefined || !std::isfinite(width) ? infinity : width;
  const float availableHeight = heightMode == NLMeasureUndefined || !std::isfinite(height) ? infinity : height;
  auto text = self->_native->text;
  text.Measure(Size{availableWidth, availableHeight});
  const auto desired = text.DesiredSize();
  float resultWidth = desired.Width;
  float resultHeight = desired.Height;
  if (widthMode == NLMeasureExactly) {
    resultWidth = width;
  } else if (widthMode == NLMeasureAtMost && std::isfinite(width)) {
    resultWidth = std::min(resultWidth, width);
  }
  if (heightMode == NLMeasureExactly) {
    resultHeight = height;
  } else if (heightMode == NLMeasureAtMost && std::isfinite(height)) {
    resultHeight = std::min(resultHeight, height);
  }
  return NLSize{resultWidth, resultHeight};
}

void HybridLabel::textChanged() {
  NLMarkDirty(node());
}

std::optional<std::string> HybridLabel::getText() {
  return _text;
}
void HybridLabel::setText(const std::optional<std::string>& text) {
  if (_text == text) {
    return;
  }
  _text = text;
  _native->text.Text(toHString(text.value_or("")));
  textChanged();
  accessibleTextChanged();
}
double HybridLabel::getColor() {
  return _color;
}
void HybridLabel::setColor(double color) {
  _color = color;
  _native->text.Foreground(toBrush(color));
}
double HybridLabel::getFontSize() {
  return _fontSize;
}
void HybridLabel::setFontSize(double fontSize) {
  _fontSize = fontSize;
  _native->text.FontSize(fontSize);
  textChanged();
}
FontWeight HybridLabel::getFontWeight() {
  return _fontWeight;
}
void HybridLabel::setFontWeight(FontWeight fontWeight) {
  _fontWeight = fontWeight;
  using winrt::Microsoft::UI::Text::FontWeights;
  switch (fontWeight) {
    case FontWeight::REGULAR:
      _native->text.FontWeight(FontWeights::Normal());
      break;
    case FontWeight::MEDIUM:
      _native->text.FontWeight(FontWeights::Medium());
      break;
    case FontWeight::SEMIBOLD:
      _native->text.FontWeight(FontWeights::SemiBold());
      break;
    case FontWeight::BOLD:
      _native->text.FontWeight(FontWeights::Bold());
      break;
  }
  textChanged();
}
std::optional<std::string> HybridLabel::getFont() {
  return _font;
}
void HybridLabel::setFont(const std::optional<std::string>& font) {
  if (font.has_value()) {
    windows::notImplemented("Label.font");
  }
  _font = font;
}
std::optional<double> HybridLabel::getLineHeight() {
  return _lineHeight;
}
void HybridLabel::setLineHeight(const std::optional<double>& lineHeight) {
  _lineHeight = lineHeight;
  _native->text.LineHeight(lineHeight.value_or(0));
  textChanged();
}
std::optional<TextAlignment> HybridLabel::getTextAlign() {
  return _textAlign;
}
void HybridLabel::setTextAlign(const std::optional<TextAlignment>& textAlign) {
  _textAlign = textAlign;
  auto alignment = mux::TextAlignment::Left;
  if (textAlign.has_value()) {
    switch (*textAlign) {
      case TextAlignment::CENTER:
        alignment = mux::TextAlignment::Center;
        break;
      case TextAlignment::START:
        alignment = mux::TextAlignment::Left;
        break;
      case TextAlignment::END:
        alignment = mux::TextAlignment::Right;
        break;
      case TextAlignment::JUSTIFY:
        alignment = mux::TextAlignment::Justify;
        break;
    }
  }
  _native->text.TextAlignment(alignment);
}
double HybridLabel::getNumberOfLines() {
  return _numberOfLines;
}
void HybridLabel::setNumberOfLines(double numberOfLines) {
  _numberOfLines = numberOfLines;
  _native->text.MaxLines(static_cast<int32_t>(numberOfLines));
  _native->text.TextWrapping(numberOfLines == 1 ? mux::TextWrapping::NoWrap : mux::TextWrapping::Wrap);
  textChanged();
}
EllipsizeMode HybridLabel::getEllipsizeMode() {
  return _ellipsizeMode;
}
void HybridLabel::setEllipsizeMode(EllipsizeMode ellipsizeMode) {
  _ellipsizeMode = ellipsizeMode;
  _native->text.TextTrimming(ellipsizeMode == EllipsizeMode::TAIL ? mux::TextTrimming::CharacterEllipsis : mux::TextTrimming::Clip);
}
IOSTextRenderer HybridLabel::getIosRenderer() {
  return _iosRenderer;
}
double HybridLabel::getLineCount() {
  windows::notImplemented("Label.lineCount");
}

} // namespace margelo::nitro::renderer
