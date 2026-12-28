#include "WinUI.hpp"
#include "WidgetBoard.hpp"
#include <algorithm>
#include <cmath>
#include <winrt/Windows.Data.Json.h>
#include <winrt/Windows.Security.Cryptography.h>

namespace margelo::nitro::widgets::board {
namespace {

using swiftui::PictureLink;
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

/** A picture in the card's data, one for each theme when they differ, and the template expression that picks it. */
class Pictures {
public:
  std::wstring add(const images::Pixels& light, const images::Pixels& dark) {
    const std::wstring name = L"p" + std::to_wstring(_count++);
    const std::wstring lightUri = pngUri(light);
    if (light.data == dark.data) {
      _data.Insert(name, text(lightUri));
      return L"${" + name + L"}";
    }
    _data.Insert(name + L"l", text(lightUri));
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
JsonObject tapAction(const std::string& url) {
  JsonObject action;
  const auto target = renderer::toHString(url);
  if (url.starts_with("https://") || url.starts_with("http://")) {
    action.Insert(L"type", text(L"Action.OpenUrl"));
    action.Insert(L"url", text(target));
    return action;
  }
  action.Insert(L"type", text(L"Action.Execute"));
  action.Insert(L"verb", text(kOpenVerb));
  JsonObject data;
  if (!url.empty()) data.Insert(L"url", text(target));
  action.Insert(L"data", data);
  return action;
}

/** A part of the drawn widget with one tap target. */
struct Tile {
  uint32_t left = 0;
  uint32_t top = 0;
  uint32_t right = 0;
  uint32_t bottom = 0;
  std::string url;
};

struct Band {
  uint32_t top = 0;
  uint32_t bottom = 0;
  std::vector<Tile> tiles;
};

uint32_t pixels(double points, uint32_t most) {
  return std::min(most, static_cast<uint32_t>(std::lround(std::max(0.0, points) * kScale)));
}

/**
 Cuts the picture where links begin and end, because a card cannot lay a tap target over a picture. Links beside each
 other share a band. A link that overlaps an earlier one gets only the part to its right.
 */
std::vector<Band> bands(const std::vector<PictureLink>& links, uint32_t width, uint32_t height, const std::string& url) {
  std::vector<Tile> targets;
  for (const auto& link : links) {
    Tile tile{pixels(link.x, width), pixels(link.y, height), pixels(link.x + link.width, width), pixels(link.y + link.height, height), link.url};
    if (tile.right > tile.left && tile.bottom > tile.top) targets.push_back(std::move(tile));
  }
  std::stable_sort(targets.begin(), targets.end(), [](const Tile& a, const Tile& b) { return a.top < b.top; });
  std::vector<Band> result;
  uint32_t at = 0;
  const auto plain = [&](uint32_t bottom) {
    if (bottom > at) result.push_back({at, bottom, {{0, at, width, bottom, url}}});
    at = std::max(at, bottom);
  };
  for (size_t index = 0; index < targets.size();) {
    plain(targets[index].top);
    Band band{at, std::max(at, targets[index].bottom), {}};
    std::vector<Tile> beside;
    for (; index < targets.size() && targets[index].top < band.bottom; ++index) {
      band.bottom = std::max(band.bottom, targets[index].bottom);
      beside.push_back(targets[index]);
    }
    if (band.bottom == band.top) continue;
    std::stable_sort(beside.begin(), beside.end(), [](const Tile& a, const Tile& b) { return a.left < b.left; });
    uint32_t x = 0;
    for (const auto& link : beside) {
      if (link.left > x) band.tiles.push_back({x, band.top, link.left, band.bottom, url});
      x = std::max(x, link.left);
      if (link.right > x) band.tiles.push_back({x, band.top, link.right, band.bottom, link.url});
      x = std::max(x, link.right);
    }
    if (x < width) band.tiles.push_back({x, band.top, width, band.bottom, url});
    at = band.bottom;
    result.push_back(std::move(band));
  }
  plain(height);
  return result;
}

std::wstring length(uint32_t pixels) {
  return std::to_wstring(std::lround(pixels / kScale)) + L"px";
}

JsonObject image(const Tile& tile, Pictures& pictures, const images::Pixels& light, const images::Pixels& dark, const std::string& description) {
  const auto part = [&tile](const images::Pixels& whole) -> images::SharedPixels {
    return images::cropped(whole, tile.left, tile.top, tile.right, tile.bottom);
  };
  JsonObject result;
  result.Insert(L"type", text(L"Image"));
  result.Insert(L"url", text(pictures.add(*part(light), *part(dark))));
  result.Insert(L"width", text(length(tile.right - tile.left)));
  result.Insert(L"height", text(length(tile.bottom - tile.top)));
  result.Insert(L"spacing", text(L"None"));
  result.Insert(L"altText", text(renderer::toHString(description)));
  result.Insert(L"selectAction", tapAction(tile.url));
  return result;
}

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

  Pictures pictures;
  JsonArray body;
  // As on iOS, a small widget is one tap target.
  const auto links = options.family == WidgetFamily::SMALL ? std::vector<PictureLink>() : light.links;
  // The first picture carries the text for screen readers, so they read it once.
  std::string description = light.text.empty() ? "Widget" : light.text;
  for (const auto& band : bands(links, light.pixels->width, light.pixels->height, options.url)) {
    JsonArray columns;
    for (const auto& tile : band.tiles) {
      const auto picture = image(tile, pictures, *light.pixels, *dark.pixels, std::exchange(description, tile.url));
      if (band.tiles.size() == 1) {
        body.Append(picture);
        break;
      }
      JsonObject column;
      column.Insert(L"type", text(L"Column"));
      column.Insert(L"width", text(length(tile.right - tile.left)));
      column.Insert(L"spacing", text(L"None"));
      JsonArray items;
      items.Append(picture);
      column.Insert(L"items", items);
      columns.Append(column);
    }
    if (columns.Size() == 0) continue;
    JsonObject row;
    row.Insert(L"type", text(L"ColumnSet"));
    row.Insert(L"spacing", text(L"None"));
    row.Insert(L"columns", columns);
    body.Append(row);
  }

  JsonObject result;
  result.Insert(L"$schema", text(L"http://adaptivecards.io/schemas/adaptive-card.json"));
  result.Insert(L"type", text(L"AdaptiveCard"));
  result.Insert(L"version", text(L"1.5"));
  result.Insert(L"body", body);
  if (!options.background.empty()) {
    JsonObject background;
    background.Insert(L"url", text(pictures.add(*backdrop(options, false), *backdrop(options, true))));
    background.Insert(L"fillMode", text(L"Cover"));
    result.Insert(L"backgroundImage", background);
  }
  return {winrt::to_string(result.Stringify()), pictures.json(), light.changesAt};
}

} // namespace margelo::nitro::widgets::board
