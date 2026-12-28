#pragma once
#include <cstdint>
#include <string>
#include <vector>

namespace margelo::nitro::widgets {

/** A part of a widget's picture, in pixels: one tap target, or `parts` that fill it. */
struct TapArea {
  uint32_t left = 0;
  uint32_t top = 0;
  uint32_t right = 0;
  uint32_t bottom = 0;
  /** Where a tap leads, or empty for the app. */
  std::string url;
  /** Side by side when `across`, otherwise one below the other. */
  std::vector<TapArea> parts;
  bool across = false;
};

/**
 Cuts `whole` where `links` begin and end, because a card cannot lay a tap target over a picture. What no link covers
 keeps the URL of `whole`. Links that no straight cut separates share the first one's URL.
 */
TapArea cutTapAreas(TapArea whole, const std::vector<TapArea>& links);

} // namespace margelo::nitro::widgets
