#include "WinUI.hpp"
#include <NitroUISwiftUI/TreePicture.hpp>
#include "DateLabel.hpp"
#include "SymbolGlyphs.hpp"
#include <NitroModules/NitroLogger.hpp>
#include <NitroUISwiftUI/HybridSwiftUITree.hpp>
#include <algorithm>
#include <array>
#include <cmath>
#include <d2d1_3.h>
#include <dwrite_3.h>
#include <limits>
#include <map>
#include <stdexcept>
#include <tuple>

namespace margelo::nitro::swiftui {
namespace {

// More than any widget needs. Infinity itself would turn into NaN when two are subtracted.
constexpr float kUnbounded = 1e6F;
// SwiftUI's own spacing for a stack that sets none.
constexpr float kDefaultSpacing = 8;
constexpr float kBodySize = 14;

struct Size {
  float width = 0;
  float height = 0;
};

/** What a parent offers. An unset side asks for the child's ideal size. */
struct Proposal {
  std::optional<float> width;
  std::optional<float> height;
  auto operator<=>(const Proposal&) const = default;
};

struct Placement {
  size_t node = 0;
  Proposal proposal;
  float x = 0;
  float y = 0;
  Size size;
};

struct StackLayout {
  Size size;
  std::vector<Placement> children;
};

struct Text {
  std::wstring text;
  std::wstring family;
  float fontSize = kBodySize;
  DWRITE_FONT_WEIGHT weight = DWRITE_FONT_WEIGHT_NORMAL;
  bool strikethrough = false;
  std::optional<size_t> lineLimit;
};

struct FittedText {
  winrt::com_ptr<IDWriteTextLayout> layout;
  Size size;
  /** The heights of the lines it shows. */
  std::vector<float> lines;
};

float positive(double value) {
  return std::isfinite(value) ? static_cast<float>(std::clamp(value, 0.0, static_cast<double>(kUnbounded))) : value > 0 ? kUnbounded : 0;
}

std::optional<float> positive(const std::optional<double>& value) {
  return value.has_value() ? std::optional(positive(*value)) : std::nullopt;
}

float horizontal(SwiftUIAlignment alignment) {
  switch (alignment) {
    case SwiftUIAlignment::TOPLEADING:
    case SwiftUIAlignment::LEADING:
    case SwiftUIAlignment::BOTTOMLEADING:
      return 0;
    case SwiftUIAlignment::TOPTRAILING:
    case SwiftUIAlignment::TRAILING:
    case SwiftUIAlignment::BOTTOMTRAILING:
      return 1;
    default:
      return 0.5F;
  }
}

float vertical(SwiftUIAlignment alignment) {
  switch (alignment) {
    case SwiftUIAlignment::TOPLEADING:
    case SwiftUIAlignment::TOP:
    case SwiftUIAlignment::TOPTRAILING:
      return 0;
    case SwiftUIAlignment::BOTTOMLEADING:
    case SwiftUIAlignment::BOTTOM:
    case SwiftUIAlignment::BOTTOMTRAILING:
      return 1;
    default:
      return 0.5F;
  }
}

D2D1_COLOR_F toD2D(uint32_t rgba) {
  const auto channel = [rgba](int shift) { return static_cast<float>((rgba >> shift) & 0xff) / 255; };
  return D2D1::ColorF(channel(24), channel(16), channel(8), channel(0));
}

IDWriteFactory5& directWrite() {
  // Shared by the process and kept until it ends.
  static IDWriteFactory5* const factory = [] {
    IDWriteFactory5* created = nullptr;
    winrt::check_hresult(DWriteCreateFactory(DWRITE_FACTORY_TYPE_SHARED, __uuidof(IDWriteFactory5), reinterpret_cast<IUnknown**>(&created)));
    return created;
  }();
  return *factory;
}

/** The first of `families` that is installed, or the last one. */
std::wstring installedFamily(std::initializer_list<const wchar_t*> families) {
  winrt::com_ptr<IDWriteFontCollection> collection;
  winrt::check_hresult(directWrite().GetSystemFontCollection(collection.put()));
  for (const wchar_t* family : families) {
    UINT32 index = 0;
    BOOL exists = FALSE;
    if (SUCCEEDED(collection->FindFamilyName(family, &index, &exists)) && exists) return family;
  }
  return *(families.end() - 1);
}

std::pair<float, DWRITE_FONT_WEIGHT> styleFont(SwiftUITextStyle style) {
  // Windows 11's type ramp where it has a matching style.
  switch (style) {
    case SwiftUITextStyle::LARGETITLE:
      return {28, DWRITE_FONT_WEIGHT_NORMAL};
    case SwiftUITextStyle::TITLE:
      return {24, DWRITE_FONT_WEIGHT_NORMAL};
    case SwiftUITextStyle::TITLE2:
      return {20, DWRITE_FONT_WEIGHT_NORMAL};
    case SwiftUITextStyle::TITLE3:
      return {18, DWRITE_FONT_WEIGHT_NORMAL};
    case SwiftUITextStyle::HEADLINE:
      return {kBodySize, DWRITE_FONT_WEIGHT_SEMI_BOLD};
    case SwiftUITextStyle::CALLOUT:
      return {13, DWRITE_FONT_WEIGHT_NORMAL};
    case SwiftUITextStyle::SUBHEADLINE:
    case SwiftUITextStyle::FOOTNOTE:
    case SwiftUITextStyle::CAPTION:
      return {12, DWRITE_FONT_WEIGHT_NORMAL};
    case SwiftUITextStyle::CAPTION2:
      return {11, DWRITE_FONT_WEIGHT_NORMAL};
    default:
      return {kBodySize, DWRITE_FONT_WEIGHT_NORMAL};
  }
}

DWRITE_FONT_WEIGHT fontWeight(SwiftUIFontWeight weight) {
  switch (weight) {
    case SwiftUIFontWeight::ULTRALIGHT:
      return DWRITE_FONT_WEIGHT_EXTRA_LIGHT;
    case SwiftUIFontWeight::THIN:
      return DWRITE_FONT_WEIGHT_THIN;
    case SwiftUIFontWeight::LIGHT:
      return DWRITE_FONT_WEIGHT_LIGHT;
    case SwiftUIFontWeight::MEDIUM:
      return DWRITE_FONT_WEIGHT_MEDIUM;
    case SwiftUIFontWeight::SEMIBOLD:
      return DWRITE_FONT_WEIGHT_SEMI_BOLD;
    case SwiftUIFontWeight::BOLD:
      return DWRITE_FONT_WEIGHT_BOLD;
    case SwiftUIFontWeight::HEAVY:
      return DWRITE_FONT_WEIGHT_EXTRA_BOLD;
    case SwiftUIFontWeight::BLACK:
      return DWRITE_FONT_WEIGHT_BLACK;
    default:
      return DWRITE_FONT_WEIGHT_NORMAL;
  }
}

std::wstring fontFamily(SwiftUIFontDesign design, float size) {
  static const std::wstring display = installedFamily({L"Segoe UI Variable Display", L"Segoe UI"});
  static const std::wstring text = installedFamily({L"Segoe UI Variable Text", L"Segoe UI"});
  static const std::wstring monospaced = installedFamily({L"Cascadia Mono", L"Consolas"});
  switch (design) {
    case SwiftUIFontDesign::MONOSPACED:
      return monospaced;
    case SwiftUIFontDesign::SERIF:
      return L"Georgia";
    default:
      return size >= 20 ? display : text;
  }
}

void setFont(Text& text, const SwiftUIFont& font) {
  const auto [size, weight] = styleFont(font.style.value_or(SwiftUITextStyle::BODY));
  // A fixed size replaces the style, with its weight.
  text.fontSize = font.size.has_value() ? std::max(1.0F, positive(*font.size)) : size;
  text.weight = font.weight.has_value() ? fontWeight(*font.weight) : font.size.has_value() ? DWRITE_FONT_WEIGHT_NORMAL : weight;
  text.family = fontFamily(font.design.value_or(SwiftUIFontDesign::DEFAULT), text.fontSize);
}

const SwiftUIModifiers* modifiersOf(const SwiftUINode& node) {
  return std::visit(
      [](const auto& value) -> const SwiftUIModifiers* {
        if constexpr (std::is_same_v<std::decay_t<decltype(value)>, SwiftUISpacerNode>) {
          return nullptr;
        } else {
          return &value.modifiers;
        }
      },
      node);
}

/** SF Symbols' flame, which Segoe Fluent Icons lacks, in a square of 24 units. */
winrt::com_ptr<ID2D1PathGeometry> flameGeometry(ID2D1Factory& factory) {
  winrt::com_ptr<ID2D1PathGeometry> path;
  winrt::check_hresult(factory.CreatePathGeometry(path.put()));
  winrt::com_ptr<ID2D1GeometrySink> sink;
  winrt::check_hresult(path->Open(sink.put()));
  sink->BeginFigure({12.6F, 1.5F}, D2D1_FIGURE_BEGIN_FILLED);
  sink->AddBezier({{12.9F, 6.2F}, {18.9F, 8.6F}, {18.9F, 14.9F}});
  sink->AddBezier({{18.9F, 19.2F}, {15.8F, 22.5F}, {12, 22.5F}});
  sink->AddBezier({{8, 22.5F}, {5.1F, 19.5F}, {5.1F, 15.6F}});
  sink->AddBezier({{5.1F, 12.6F}, {6.8F, 10.6F}, {8.2F, 8.7F}});
  sink->AddBezier({{8.5F, 10.4F}, {9.1F, 11.4F}, {10.2F, 12}});
  sink->AddBezier({{10.1F, 8.2F}, {10.6F, 4.4F}, {12.6F, 1.5F}});
  sink->EndFigure(D2D1_FIGURE_END_CLOSED);
  winrt::check_hresult(sink->Close());
  return path;
}

bool isFlame(const std::string& name) {
  return name == "flame" || name == "flame.fill";
}

class Painter {
public:
  Painter(std::vector<SwiftUINode> nodes, const PictureOptions& options) : _nodes(std::move(nodes)), _options(options) {}

  TreePicture paint(size_t root) {
    const Proposal whole{positive(_options.width), positive(_options.height)};
    const auto pixels = [this](double points) { return static_cast<uint32_t>(std::max(1L, std::lround(points * _options.scale))); };
    _picture.pixels = renderer::images::drawn(pixels(_options.width), pixels(_options.height), [&](ID2D1DeviceContext5& context) {
      _context = &context;
      const auto scale = static_cast<float>(_options.scale);
      context.SetTransform(D2D1::Matrix3x2F::Scale(scale, scale));
      context.SetTextAntialiasMode(D2D1_TEXT_ANTIALIAS_MODE_GRAYSCALE);
      // Centred, as WidgetKit places a view smaller than the widget.
      const Size size = measure(root, whole);
      draw(root, (*whole.width - size.width) / 2, (*whole.height - size.height) / 2, whole, color("primary"));
    });
    return std::move(_picture);
  }

private:
  uint32_t color(const std::string& name) {
    return resolveColor(name, _options.dark, _picture.themed);
  }

  winrt::com_ptr<ID2D1SolidColorBrush> brush(uint32_t rgba) {
    winrt::com_ptr<ID2D1SolidColorBrush> result;
    winrt::check_hresult(_context->CreateSolidColorBrush(toD2D(rgba), result.put()));
    return result;
  }

  bool isSpacer(size_t node) const {
    return std::holds_alternative<SwiftUISpacerNode>(_nodes[node]);
  }

  // ----------------------------------------------------------------------------------------- Layout
  Size measure(size_t node, const Proposal& proposal) {
    const auto key = std::make_pair(node, proposal);
    if (const auto found = _sizes.find(key); found != _sizes.end()) return found->second;
    const Size size = flexibleSize(node, proposal);
    _sizes.emplace(key, size);
    return size;
  }

  const SwiftUIFrame* frameOf(size_t node) const {
    const auto* modifiers = modifiersOf(_nodes[node]);
    return modifiers != nullptr && modifiers->frame.has_value() ? &*modifiers->frame : nullptr;
  }

  float paddingOf(size_t node) const {
    const auto* modifiers = modifiersOf(_nodes[node]);
    return modifiers == nullptr ? 0 : positive(modifiers->padding.value_or(0));
  }

  /** What `.frame(maxWidth:maxHeight:)` proposes to the view inside it. */
  Proposal insideFlexible(size_t node, Proposal proposal) const {
    const auto* frame = frameOf(node);
    if (frame == nullptr) return proposal;
    if (const auto width = positive(frame->maxWidth); width && proposal.width) proposal.width = std::min(*proposal.width, *width);
    if (const auto height = positive(frame->maxHeight); height && proposal.height) proposal.height = std::min(*proposal.height, *height);
    return proposal;
  }

  /** What `.frame(width:height:)` proposes to the view inside it. */
  Proposal insideFixed(size_t node, Proposal proposal) const {
    const auto* frame = frameOf(node);
    if (frame == nullptr) return proposal;
    if (const auto width = positive(frame->width)) proposal.width = width;
    if (const auto height = positive(frame->height)) proposal.height = height;
    return proposal;
  }

  Proposal insidePadding(size_t node, Proposal proposal) const {
    const float both = paddingOf(node) * 2;
    if (proposal.width) proposal.width = std::max(0.0F, *proposal.width - both);
    if (proposal.height) proposal.height = std::max(0.0F, *proposal.height - both);
    return proposal;
  }

  Size flexibleSize(size_t node, const Proposal& proposal) {
    Size size = fixedSize(node, insideFlexible(node, proposal));
    const auto* frame = frameOf(node);
    if (frame == nullptr) return size;
    // Fills what it is offered up to the maximum, and is never smaller than what is inside.
    const auto fill = [](float inner, const std::optional<float>& maximum, const std::optional<float>& offered) {
      return maximum ? std::min(std::max(inner, offered.value_or(0)), *maximum) : inner;
    };
    size.width = fill(size.width, positive(frame->maxWidth), proposal.width);
    size.height = fill(size.height, positive(frame->maxHeight), proposal.height);
    return size;
  }

  Size fixedSize(size_t node, const Proposal& proposal) {
    Size size = paddedSize(node, insideFixed(node, proposal));
    if (const auto* frame = frameOf(node)) {
      size.width = positive(frame->width).value_or(size.width);
      size.height = positive(frame->height).value_or(size.height);
    }
    return size;
  }

  Size paddedSize(size_t node, const Proposal& proposal) {
    const float both = paddingOf(node) * 2;
    const Size size = contentSize(node, insidePadding(node, proposal));
    return {size.width + both, size.height + both};
  }

  Size contentSize(size_t node, const Proposal& proposal) {
    const auto& value = _nodes[node];
    if (const auto* stack = std::get_if<SwiftUIStackNode>(&value)) return layOut(*stack, proposal).size;
    if (const auto* control = std::get_if<SwiftUIControlNode>(&value)) return layered(control->children, SwiftUIAlignment::CENTER, proposal).size;
    if (const auto* image = std::get_if<SwiftUIImageNode>(&value)) {
      const float side = symbolSide(*image);
      return {side, side};
    }
    if (std::holds_alternative<SwiftUISpacerNode>(value)) return {};
    return fit(textOf(value), proposal).size;
  }

  StackLayout layOut(const SwiftUIStackNode& stack, const Proposal& proposal) {
    if (stack.axis == SwiftUIStackAxis::LAYERED) return layered(stack.children, stack.alignment, proposal);
    return linear(stack, proposal, stack.axis == SwiftUIStackAxis::VERTICAL);
  }

  StackLayout layered(const std::vector<double>& children, SwiftUIAlignment alignment, const Proposal& proposal) {
    StackLayout layout;
    for (const double child : children) {
      const auto node = static_cast<size_t>(child);
      const Size size = measure(node, proposal);
      layout.size.width = std::max(layout.size.width, size.width);
      layout.size.height = std::max(layout.size.height, size.height);
      layout.children.push_back({node, proposal, 0, 0, size});
    }
    for (auto& child : layout.children) {
      child.x = (layout.size.width - child.size.width) * horizontal(alignment);
      child.y = (layout.size.height - child.size.height) * vertical(alignment);
    }
    return layout;
  }

  /**
   A VStack or HStack. The least flexible children choose first, each offered an equal share of what is left, and
   spacers get the rest.
   */
  StackLayout linear(const SwiftUIStackNode& stack, const Proposal& proposal, bool column) {
    const auto along = [column](const Size& size) { return column ? size.height : size.width; };
    const auto across = [column](const Size& size) { return column ? size.width : size.height; };
    const auto offer = [column, &proposal](std::optional<float> length) {
      return column ? Proposal{proposal.width, length} : Proposal{length, proposal.height};
    };
    StackLayout layout;
    std::vector<size_t> views;
    size_t spacers = 0;
    float spacerMinimum = 0;
    float gaps = 0;
    std::vector<float> gapBefore;
    for (const double child : stack.children) {
      const auto node = static_cast<size_t>(child);
      const bool spacer = isSpacer(node);
      float gap = 0;
      if (!layout.children.empty()) {
        const bool besideSpacer = spacer || isSpacer(layout.children.back().node);
        gap = positive(stack.spacing.value_or(besideSpacer ? 0 : kDefaultSpacing));
      }
      gaps += gap;
      gapBefore.push_back(gap);
      if (spacer) {
        spacers++;
        spacerMinimum += positive(std::get<SwiftUISpacerNode>(_nodes[node]).minLength);
      } else {
        views.push_back(layout.children.size());
      }
      layout.children.push_back({node, {}, 0, 0, {}});
    }

    const std::optional<float> length = column ? proposal.height : proposal.width;
    float left = 0;
    if (length.has_value()) {
      left = *length - gaps - spacerMinimum;
      std::vector<float> flexibility(layout.children.size());
      for (const size_t index : views) {
        const size_t node = layout.children[index].node;
        flexibility[index] = along(measure(node, offer(kUnbounded))) - along(measure(node, offer(0.0F)));
      }
      std::stable_sort(views.begin(), views.end(), [&flexibility](size_t a, size_t b) { return flexibility[a] < flexibility[b]; });
    }
    for (size_t position = 0; position < views.size(); ++position) {
      auto& child = layout.children[views[position]];
      child.proposal = offer(length.has_value() ? std::optional(std::max(0.0F, left) / static_cast<float>(views.size() - position)) : std::nullopt);
      child.size = measure(child.node, child.proposal);
      left -= along(child.size);
    }
    const float share = spacers == 0 ? 0 : std::max(0.0F, left) / static_cast<float>(spacers);
    float at = 0;
    for (size_t index = 0; index < layout.children.size(); ++index) {
      auto& child = layout.children[index];
      if (isSpacer(child.node)) {
        const float spacer = positive(std::get<SwiftUISpacerNode>(_nodes[child.node]).minLength) + share;
        child.size = column ? Size{0, spacer} : Size{spacer, 0};
      }
      at += gapBefore[index];
      (column ? child.y : child.x) = at;
      at += along(child.size);
      (column ? layout.size.width : layout.size.height) = std::max(across(layout.size), across(child.size));
    }
    (column ? layout.size.height : layout.size.width) = at;
    for (auto& child : layout.children) {
      const float space = across(layout.size) - across(child.size);
      (column ? child.x : child.y) = space * (column ? horizontal(stack.alignment) : vertical(stack.alignment));
    }
    return layout;
  }

  // ----------------------------------------------------------------------------------------- Text and symbols
  Text textOf(const SwiftUINode& node) {
    Text text;
    if (const auto* date = std::get_if<SwiftUIDateNode>(&node)) {
      setFont(text, date->font);
      const auto label = dateLabel(date->date, date->dateStyle, _options.now);
      text.text = label.text;
      if (label.changesAt) _picture.changesAt = std::min(_picture.changesAt.value_or(*label.changesAt), *label.changesAt);
      return text;
    }
    const auto& value = std::get<SwiftUITextNode>(node);
    setFont(text, value.font);
    text.text = std::wstring(renderer::toHString(value.text));
    text.strikethrough = value.strikethrough;
    if (value.lineLimit && *value.lineLimit >= 1 && *value.lineLimit < kUnbounded) text.lineLimit = static_cast<size_t>(*value.lineLimit);
    return text;
  }

  float symbolSide(const SwiftUIImageNode& image) const {
    Text text;
    setFont(text, image.font);
    const auto scale = image.imageScale.value_or(SwiftUIImageScale::MEDIUM);
    const float factor = scale == SwiftUIImageScale::SMALL ? 0.9F : scale == SwiftUIImageScale::LARGE ? 1.45F : 1.15F;
    // An SF Symbol is a little larger than its font's point size, and a Segoe Fluent icon is exactly that size.
    return onPixels(text.fontSize * factor);
  }

  winrt::com_ptr<IDWriteTextLayout> layoutOf(const Text& text, float width) const {
    winrt::com_ptr<IDWriteTextFormat> format;
    winrt::check_hresult(directWrite().CreateTextFormat(text.family.c_str(), nullptr, text.weight, DWRITE_FONT_STYLE_NORMAL, DWRITE_FONT_STRETCH_NORMAL,
                                                        text.fontSize, L"", format.put()));
    winrt::com_ptr<IDWriteTextLayout> layout;
    const auto length = static_cast<UINT32>(text.text.size());
    winrt::check_hresult(directWrite().CreateTextLayout(text.text.c_str(), length, format.get(), width, kUnbounded, layout.put()));
    if (text.strikethrough) winrt::check_hresult(layout->SetStrikethrough(TRUE, {0, length}));
    return layout;
  }

  static std::vector<DWRITE_LINE_METRICS> linesOf(IDWriteTextLayout& layout) {
    UINT32 count = 0;
    layout.GetLineMetrics(nullptr, 0, &count);
    std::vector<DWRITE_LINE_METRICS> lines(count);
    winrt::check_hresult(layout.GetLineMetrics(lines.data(), count, &count));
    return lines;
  }

  /** `text` in as many lines as fit, the last one cut with an ellipsis when some do not. */
  FittedText fit(const Text& text, const Proposal& proposal) const {
    FittedText fitted;
    const float width = std::max(1.0F, proposal.width.value_or(kUnbounded));
    fitted.layout = layoutOf(text, width);
    const auto lines = linesOf(*fitted.layout);
    size_t shown = 0;
    float height = 0;
    for (const auto& line : lines) {
      if (shown > 0 && ((text.lineLimit && shown >= *text.lineLimit) || (proposal.height && height + line.height > *proposal.height + 0.5F))) break;
      height += line.height;
      fitted.lines.push_back(line.height);
      shown++;
    }
    if (shown < lines.size()) {
      if (shown == 1) winrt::check_hresult(fitted.layout->SetWordWrapping(DWRITE_WORD_WRAPPING_NO_WRAP));
      // Just above the shown lines, so rounding does not drop the last one.
      winrt::check_hresult(fitted.layout->SetMaxHeight(height + 0.25F));
      winrt::com_ptr<IDWriteInlineObject> ellipsis;
      winrt::check_hresult(directWrite().CreateEllipsisTrimmingSign(fitted.layout.get(), ellipsis.put()));
      const DWRITE_TRIMMING trimming{DWRITE_TRIMMING_GRANULARITY_CHARACTER, 0, 0};
      winrt::check_hresult(fitted.layout->SetTrimming(&trimming, ellipsis.get()));
    }
    DWRITE_TEXT_METRICS metrics{};
    winrt::check_hresult(fitted.layout->GetMetrics(&metrics));
    fitted.size = {std::min(upToPixel(metrics.widthIncludingTrailingWhitespace), width), upToPixel(height)};
    return fitted;
  }

  float onPixels(float value) const {
    const auto scale = static_cast<float>(_options.scale);
    return std::round(value * scale) / scale;
  }

  float upToPixel(float value) const {
    const auto scale = static_cast<float>(_options.scale);
    return std::ceil(value * scale - 0.01F) / scale;
  }

  // ----------------------------------------------------------------------------------------- Drawing
  D2D1_RECT_F rect(float x, float y, const Size& size) const {
    return D2D1::RectF(onPixels(x), onPixels(y), onPixels(x + size.width), onPixels(y + size.height));
  }

  void draw(size_t node, float x, float y, const Proposal& proposal, uint32_t foreground) {
    const auto* modifiers = modifiersOf(_nodes[node]);
    if (modifiers == nullptr) return;
    const Size size = measure(node, proposal);
    const auto bounds = rect(x, y, size);
    if (modifiers->foregroundStyle) foreground = color(*modifiers->foregroundStyle);
    const float opacity = std::clamp(static_cast<float>(modifiers->opacity.value_or(1)), 0.0F, 1.0F);
    const float radius = std::min({positive(modifiers->cornerRadius.value_or(0)), (bounds.right - bounds.left) / 2, (bounds.bottom - bounds.top) / 2});
    const auto rounded = D2D1::RoundedRect(bounds, radius, radius);
    int layers = 0;
    if (opacity < 1) {
      _context->PushLayer(D2D1::LayerParameters(D2D1::InfiniteRect(), nullptr, D2D1_ANTIALIAS_MODE_PER_PRIMITIVE, D2D1::IdentityMatrix(), opacity), nullptr);
      layers++;
    }
    if (modifiers->background) _context->FillRoundedRectangle(rounded, brush(color(*modifiers->background)).get());
    if (modifiers->cornerRadius) {
      winrt::com_ptr<ID2D1Factory> factory;
      _context->GetFactory(factory.put());
      winrt::com_ptr<ID2D1RoundedRectangleGeometry> clip;
      winrt::check_hresult(factory->CreateRoundedRectangleGeometry(rounded, clip.put()));
      _context->PushLayer(D2D1::LayerParameters(D2D1::InfiniteRect(), clip.get()), nullptr);
      layers++;
    }

    // Inwards through the frames and the padding, each aligned in the one around it.
    const auto* frame = frameOf(node);
    const auto alignment = frame == nullptr ? SwiftUIAlignment::CENTER : frame->alignment.value_or(SwiftUIAlignment::CENTER);
    const auto align = [&x, &y, alignment](const Size& outer, const Size& inner) {
      x += (outer.width - inner.width) * horizontal(alignment);
      y += (outer.height - inner.height) * vertical(alignment);
    };
    Proposal inner = insideFlexible(node, proposal);
    const Size fixed = fixedSize(node, inner);
    align(size, fixed);
    inner = insideFixed(node, inner);
    align(fixed, paddedSize(node, inner));
    drawContent(_nodes[node], x + paddingOf(node), y + paddingOf(node), insidePadding(node, inner), foreground);

    for (; layers > 0; --layers) _context->PopLayer();
    if (const auto* control = std::get_if<SwiftUIControlNode>(&_nodes[node]); control != nullptr && control->control == SwiftUIControlKind::LINK && control->url) {
      _picture.links.push_back({bounds.left, bounds.top, bounds.right - bounds.left, bounds.bottom - bounds.top, *control->url});
    }
  }

  void drawContent(const SwiftUINode& node, float x, float y, const Proposal& proposal, uint32_t foreground) {
    if (const auto* image = std::get_if<SwiftUIImageNode>(&node)) return drawSymbol(*image, x, y, foreground);
    const auto* stack = std::get_if<SwiftUIStackNode>(&node);
    const auto* control = std::get_if<SwiftUIControlNode>(&node);
    if (stack == nullptr && control == nullptr) return drawText(textOf(node), x, y, proposal, foreground);
    const auto layout = stack != nullptr ? layOut(*stack, proposal) : layered(control->children, SwiftUIAlignment::CENTER, proposal);
    for (const auto& child : layout.children) draw(child.node, x + child.x, y + child.y, child.proposal, foreground);
  }

  /** Stands for text or a symbol in a placeholder, in a faint shade of its color. */
  void drawBar(float x, float y, float width, float height, uint32_t foreground) {
    const float radius = std::min(4.0F, height / 2);
    const uint32_t alpha = (foreground & 0xff) * 18 / 100;
    _context->FillRoundedRectangle(D2D1::RoundedRect(rect(x, y, {width, height}), radius, radius), brush((foreground & 0xffffff00) | alpha).get());
  }

  void drawText(const Text& text, float x, float y, const Proposal& proposal, uint32_t foreground) {
    const auto fitted = fit(text, proposal);
    if (_options.redacted) {
      for (const float height : fitted.lines) {
        drawBar(x, y + height * 0.15F, fitted.size.width, height * 0.7F, foreground);
        y += height;
      }
      return;
    }
    if (!text.text.empty()) _picture.text += (_picture.text.empty() ? "" : ", ") + winrt::to_string(text.text);
    _context->DrawTextLayout({onPixels(x), onPixels(y)}, fitted.layout.get(), brush(foreground).get(), D2D1_DRAW_TEXT_OPTIONS_ENABLE_COLOR_FONT);
  }

  void drawSymbol(const SwiftUIImageNode& image, float x, float y, uint32_t foreground) {
    const float side = symbolSide(image);
    if (_options.redacted) return drawBar(x, y, side, side, foreground);
    if (isFlame(image.systemName)) {
      winrt::com_ptr<ID2D1Factory> factory;
      _context->GetFactory(factory.put());
      D2D1::Matrix3x2F before;
      _context->GetTransform(&before);
      _context->SetTransform(D2D1::Matrix3x2F::Scale(side / 24, side / 24) * D2D1::Matrix3x2F::Translation(onPixels(x), onPixels(y)) * before);
      _context->FillGeometry(flameGeometry(*factory).get(), brush(foreground).get());
      _context->SetTransform(before);
      return;
    }
    const wchar_t glyph = renderer::symbolGlyph(image.systemName);
    if (glyph == 0) {
      Logger::log(LogLevel::Warning, "Widgets", "The SF Symbol \"%s\" has no Segoe Fluent icon on Windows, so it is left blank.", image.systemName.c_str());
      return;
    }
    static const std::wstring icons = installedFamily({L"Segoe Fluent Icons", L"Segoe MDL2 Assets"});
    Text text;
    text.text = glyph;
    text.family = icons;
    text.fontSize = side;
    _context->DrawTextLayout({onPixels(x), onPixels(y)}, layoutOf(text, kUnbounded).get(), brush(foreground).get());
  }

  std::vector<SwiftUINode> _nodes;
  PictureOptions _options;
  TreePicture _picture;
  ID2D1DeviceContext5* _context = nullptr;
  std::map<std::pair<size_t, Proposal>, Size> _sizes;
};

/** The system accent color, in the shade Windows uses for text on the theme's background. */
uint32_t accentColor(bool dark) {
  using winrt::Windows::UI::ViewManagement::UIColorType;
  const auto color = winrt::Windows::UI::ViewManagement::UISettings().GetColorValue(dark ? UIColorType::AccentLight2 : UIColorType::AccentDark1);
  return static_cast<uint32_t>(color.R) << 24 | static_cast<uint32_t>(color.G) << 16 | static_cast<uint32_t>(color.B) << 8 | 0xff;
}

} // namespace

TreePicture drawTree(HybridSwiftUITreeSpec& tree, const PictureOptions& options) {
  return Painter(tree.getNodes(), options).paint(static_cast<size_t>(tree.getRoot()));
}

uint32_t resolveColor(const std::string& name, bool dark, bool& themed) {
  if (name.starts_with("#") && (name.size() == 7 || name.size() == 9) && name.find_first_not_of("0123456789abcdefABCDEF", 1) == std::string::npos) {
    const auto value = static_cast<uint32_t>(std::stoul(name.substr(1), nullptr, 16));
    return name.size() == 9 ? value : value << 8 | 0xff;
  }
  if (name == "white") return 0xFFFFFFFF;
  if (name == "black") return 0x000000FF;
  if (name == "accent") {
    themed = true;
    return accentColor(dark);
  }
  struct Shades {
    uint32_t light;
    uint32_t dark;
  };
  // The text and background colors are Windows', the named ones Apple's.
  static const std::map<std::string, Shades> colors{
      {"primary", {0x000000E4, 0xFFFFFFFF}},   {"secondary", {0x0000009E, 0xFFFFFFC5}}, {"tertiary", {0x00000072, 0xFFFFFF87}},
      {"background", {0xFFFFFFFF, 0x2C2C2CFF}}, {"red", {0xFF3B30FF, 0xFF453AFF}},       {"orange", {0xFF9500FF, 0xFF9F0AFF}},
      {"yellow", {0xFFCC00FF, 0xFFD60AFF}},    {"green", {0x34C759FF, 0x30D158FF}},     {"mint", {0x00C7BEFF, 0x63E6E2FF}},
      {"teal", {0x30B0C7FF, 0x40C8E0FF}},      {"blue", {0x007AFFFF, 0x0A84FFFF}},      {"indigo", {0x5856D6FF, 0x5E5CE6FF}},
      {"purple", {0xAF52DEFF, 0xBF5AF2FF}},    {"pink", {0xFF2D55FF, 0xFF375FFF}},      {"gray", {0x8E8E93FF, 0x98989DFF}},
  };
  const auto found = colors.find(name);
  if (found == colors.end()) return 0;
  themed = true;
  return dark ? found->second.dark : found->second.light;
}

} // namespace margelo::nitro::swiftui
