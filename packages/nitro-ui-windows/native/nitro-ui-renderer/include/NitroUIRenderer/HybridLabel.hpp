#pragma once
#include <NitroUIRenderer/HybridFonts.hpp>
#include <NitroUIRenderer/HybridLabelStub.hpp>
#include <NitroUIRenderer/WinView.hpp>

namespace margelo::nitro::renderer {

/** A TextBlock. Starlight measures it through a measure callback. */
class HybridLabel final : public HybridLabelStub, public WinView {
public:
  explicit HybridLabel(const std::optional<IOSTextRenderer>& iosRenderer);

  std::optional<std::string> getText() override;
  void setText(const std::optional<std::string>& text) override;
  double getColor() override;
  void setColor(double color) override;
  double getFontSize() override;
  void setFontSize(double fontSize) override;
  FontWeight getFontWeight() override;
  void setFontWeight(FontWeight fontWeight) override;
  std::optional<std::string> getFont() override;
  void setFont(const std::optional<std::string>& font) override;
  /** The font the label waits for was registered, or rejected: shows it, or reports why it never came. UI thread. */
  void fontSettled();
  std::optional<double> getLineHeight() override;
  void setLineHeight(const std::optional<double>& lineHeight) override;
  std::optional<TextAlignment> getTextAlign() override;
  void setTextAlign(const std::optional<TextAlignment>& textAlign) override;
  double getNumberOfLines() override;
  void setNumberOfLines(double numberOfLines) override;
  EllipsizeMode getEllipsizeMode() override;
  void setEllipsizeMode(EllipsizeMode ellipsizeMode) override;
  IOSTextRenderer getIosRenderer() override;
  double getLineCount() override;

  std::string ownText() const override {
    return _text.value_or("");
  }
  const char* typeName() const override {
    return "Label";
  }

private:
  static NLSize measure(void* context, float width, NLConstraintMode widthMode, float height, NLConstraintMode heightMode);
  void textChanged();

  std::optional<std::string> _text;
  double _color = 0x000000ff;
  double _fontSize = 17;
  FontWeight _fontWeight = FontWeight::REGULAR;
  std::optional<std::string> _font;
  /** The system font stands in: `_font` is still on its way (HybridFonts::expectFont). */
  bool _fontPending = false;
  void showSystemFont();
  void showFont(const HybridFonts::Face& face);
  std::optional<double> _lineHeight;
  std::optional<TextAlignment> _textAlign;
  double _numberOfLines = 0;
  EllipsizeMode _ellipsizeMode = EllipsizeMode::TAIL;
  IOSTextRenderer _iosRenderer;
};

} // namespace margelo::nitro::renderer
