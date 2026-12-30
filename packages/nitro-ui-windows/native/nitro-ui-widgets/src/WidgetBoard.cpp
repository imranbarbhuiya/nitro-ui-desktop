#include "WinUI.hpp"
#include "WidgetBoard.hpp"
#include <NitroWidgets/TapAreas.hpp>
#include <algorithm>
#include <cmath>
#include <utility>
#include <winrt/Windows.Data.Json.h>
#include <winrt/Windows.Security.Cryptography.h>

namespace margelo::nitro::widgets::board {
namespace {

using swiftui::TreePicture;
using winrt::Windows::Data::Json::JsonArray;
using winrt::Windows::Data::Json::JsonObject;
using winrt::Windows::Data::Json::JsonValue;
namespace images = renderer::images;

// Sharp on displays up to 200%. The board scales the picture for the others.
constexpr double kScale = 2;

JsonValue text(std::wstring_view value) {
  return JsonValue::CreateStringValue(winrt::hstring(value));
}

std::wstring pngUri(const images::Pixels& pixels) {
  using winrt::Windows::Security::Cryptography::CryptographicBuffer;
  const auto bytes = images::encode(pixels, renderer::ImageFormat::PNG, 100);
  return L"data:image/png;base64," + std::wstring(CryptographicBuffer::EncodeToBase64String(CryptographicBuffer::CreateFromByteArray(bytes)));
}

/**
 The card's data, and the template expressions that read it. Everything the widget brings goes in here, because the
 template would evaluate a `${…}` in it.
 */
class CardData {
public:
  std::wstring add(std::wstring_view value) {
    const std::wstring name = L"v" + std::to_wstring(_count++);
    _data.Insert(name, text(value));
    return L"${" + name + L"}";
  }

  /** A picture, one for each theme when they differ. */
  std::wstring add(const images::Pixels& light, const images::Pixels& dark) {
    if (light.data == dark.data) return add(pngUri(light));
    const std::wstring name = L"v" + std::to_wstring(_count++);
    _data.Insert(name + L"l", text(pngUri(light)));
    _data.Insert(name + L"d", text(pngUri(dark)));
    return L"${if($host.hostTheme == 'dark', " + name + L"d, " + name + L"l)}";
  }

  std::string json() const {
    return winrt::to_string(_data.Stringify());
  }

private:
  JsonObject _data;
  size_t _count = 0;
};

/** The action of a tap: web links open in the browser, everything else goes through the provider. */
JsonObject tapAction(const std::string& url, CardData& values) {
  JsonObject action;
  if (url.starts_with("https://") || url.starts_with("http://")) {
    action.Insert(L"type", text(L"Action.OpenUrl"));
    action.Insert(L"url", text(values.add(renderer::toHString(url))));
    return action;
  }
  action.Insert(L"type", text(L"Action.Execute"));
  action.Insert(L"verb", text(kOpenVerb));
  JsonObject data;
  if (!url.empty()) data.Insert(L"url", text(values.add(renderer::toHString(url))));
  action.Insert(L"data", data);
  return action;
}

uint32_t pixels(double points) {
  return static_cast<uint32_t>(std::lround(std::max(0.0, points) * kScale));
}

std::wstring length(uint32_t pixels) {
  return std::to_wstring(std::lround(pixels / kScale)) + L"px";
}

/** Builds the card's elements for a drawn widget. */
struct CardBody {
  const images::Pixels& light;
  const images::Pixels& dark;
  /** For screen readers. The first picture carries it, so they read it once. */
  std::string description;
  CardData& values;

  void append(const TapArea& area, JsonArray& elements) {
    if (area.parts.empty()) return elements.Append(image(area));
    if (!area.across) {
      for (const auto& part : area.parts) append(part, elements);
      return;
    }
    JsonArray columns;
    for (const auto& part : area.parts) {
      JsonArray items;
      append(part, items);
      JsonObject column;
      column.Insert(L"type", text(L"Column"));
      column.Insert(L"width", text(length(part.right - part.left)));
      column.Insert(L"spacing", text(L"None"));
      column.Insert(L"items", items);
      columns.Append(column);
    }
    JsonObject row;
    row.Insert(L"type", text(L"ColumnSet"));
    row.Insert(L"spacing", text(L"None"));
    row.Insert(L"columns", columns);
    elements.Append(row);
  }

private:
  JsonObject image(const TapArea& area) {
    const auto part = [&area](const images::Pixels& whole) { return images::cropped(whole, area.left, area.top, area.right, area.bottom); };
    JsonObject result;
    result.Insert(L"type", text(L"Image"));
    result.Insert(L"url", text(values.add(*part(light), *part(dark))));
    result.Insert(L"width", text(length(area.right - area.left)));
    result.Insert(L"height", text(length(area.bottom - area.top)));
    result.Insert(L"spacing", text(L"None"));
    result.Insert(L"altText", text(values.add(renderer::toHString(description.empty() ? area.url : std::exchange(description, {})))));
    result.Insert(L"selectAction", tapAction(area.url, values));
    return result;
  }
};

double luminance(uint32_t color) {
  const auto linear = [color](int shift) {
    const double channel = ((color >> shift) & 0xff) / 255.0;
    return channel <= 0.04045 ? channel / 12.92 : std::pow((channel + 0.055) / 1.055, 2.4);
  };
  return 0.2126 * linear(24) + 0.7152 * linear(16) + 0.0722 * linear(8);
}

/**
 The widget's background. It reaches under the title bar, where the board writes the widget's name in black or white to
 match the theme. On a background that would hide it, the title bar keeps the color of the board's own widgets.
 */
images::SharedPixels backdrop(const CardOptions& options, bool dark) {
  bool themed = false;
  const uint32_t color = swiftui::resolveColor(options.background, dark, themed);
  const auto filled = [](double width, double height, uint32_t rgba) {
    const auto channel = [rgba](int shift) { return ((rgba >> shift) & 0xff) / 255.0; };
    return images::blank(static_cast<uint32_t>(width * kScale), static_cast<uint32_t>(height * kScale), true, channel(24), channel(16), channel(8), channel(0));
  };
  const double contrast = dark ? 1.05 / (luminance(color) + 0.05) : (luminance(color) + 0.05) / 0.05;
  if (contrast >= 3) return filled(4, 4, color);
  // The card's shape, so the board fills the widget with it without cropping.
  const auto size = boardSize(options.family);
  const auto bar = filled(size.width, kTitleBar, dark ? 0x2D2D2DFF : 0xFBFBFBFF);
  return images::composited(*filled(size.width, size.height, color), *bar, 0, 0, bar->width, bar->height);
}

} // namespace

Placed placed(const provider::WidgetContext& context) {
  using winrt::Microsoft::Windows::Widgets::WidgetSize;
  const auto size = context.Size();
  const auto family = size == WidgetSize::Small ? WidgetFamily::SMALL : size == WidgetSize::Medium ? WidgetFamily::MEDIUM : WidgetFamily::LARGE;
  return {context.Id(), renderer::toUtf8(context.DefinitionId()), family, context.IsActive()};
}

std::vector<Placed> placedWidgets() {
  std::vector<Placed> widgets;
  for (const auto& info : provider::WidgetManager::GetDefault().GetWidgetInfos()) widgets.push_back(placed(info.WidgetContext()));
  return widgets;
}

WidgetSize contentSize(WidgetFamily family) {
  switch (family) {
    case WidgetFamily::SMALL:
      return WidgetSize(268, 96);
    case WidgetFamily::MEDIUM:
      return WidgetSize(268, 254);
    default:
      return WidgetSize(268, 412);
  }
}

WidgetSize boardSize(WidgetFamily family) {
  const auto content = contentSize(family);
  return WidgetSize(content.width + 2 * kMargin, content.height + kTitleBar + kMargin);
}

WidgetContext context(WidgetFamily family, bool isPreview) {
  const auto content = contentSize(family);
  return WidgetContext(family, WidgetSize(content.width + 2 * kMargin, content.height + 2 * kMargin), isPreview);
}

Card card(swiftui::HybridSwiftUITreeSpec& tree, const CardOptions& options) {
  const auto size = contentSize(options.family);
  swiftui::PictureOptions drawing{size.width, size.height, kScale, false, options.redacted, options.now};
  const TreePicture light = swiftui::drawTree(tree, drawing);
  drawing.dark = true;
  const TreePicture dark = light.themed ? swiftui::drawTree(tree, drawing) : light;

  CardData values;
  std::vector<TapArea> links;
  // As on iOS, a small widget is one tap target.
  if (options.family != WidgetFamily::SMALL) {
    for (const auto& link : light.links) {
      links.push_back({pixels(link.x), pixels(link.y), pixels(link.x + link.width), pixels(link.y + link.height), link.url});
    }
  }
  JsonArray body;
  CardBody{*light.pixels, *dark.pixels, light.text.empty() ? "Widget" : light.text, values}.append(
      cutTapAreas({0, 0, light.pixels->width, light.pixels->height, options.url}, links), body);

  JsonObject result;
  result.Insert(L"$schema", text(L"http://adaptivecards.io/schemas/adaptive-card.json"));
  result.Insert(L"type", text(L"AdaptiveCard"));
  result.Insert(L"version", text(L"1.5"));
  result.Insert(L"body", body);
  if (!options.background.empty()) {
    JsonObject background;
    background.Insert(L"url", text(values.add(*backdrop(options, false), *backdrop(options, true))));
    background.Insert(L"fillMode", text(L"Cover"));
    result.Insert(L"backgroundImage", background);
  }
  return {winrt::to_string(result.Stringify()), values.json(), light.changesAt};
}

} // namespace margelo::nitro::widgets::board
