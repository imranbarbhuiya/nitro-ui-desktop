#include <NitroWidgets/TapAreas.hpp>
#include <algorithm>
#include <utility>

namespace margelo::nitro::widgets {
namespace {

uint32_t& start(TapArea& area, bool across) {
  return across ? area.left : area.top;
}

uint32_t& end(TapArea& area, bool across) {
  return across ? area.right : area.bottom;
}

bool covers(const TapArea& link, const TapArea& area) {
  return link.left <= area.left && link.top <= area.top && link.right >= area.right && link.bottom >= area.bottom;
}

/** `turned` when cutting the other way already failed. */
TapArea cut(TapArea area, std::vector<TapArea> links, bool across, bool turned) {
  if (links.empty()) return area;
  if (links.size() == 1 && covers(links.front(), area)) {
    area.url = links.front().url;
    return area;
  }
  const std::string first = links.front().url;
  std::stable_sort(links.begin(), links.end(), [across](TapArea a, TapArea b) { return start(a, across) < start(b, across); });
  // Links that overlap along this axis stay together, and are cut along the other one.
  std::vector<std::pair<TapArea, std::vector<TapArea>>> groups;
  for (auto& link : links) {
    if (groups.empty() || start(link, across) >= end(groups.back().first, across)) {
      TapArea part = area;
      start(part, across) = start(link, across);
      end(part, across) = end(link, across);
      groups.push_back({std::move(part), {}});
    }
    auto& [part, members] = groups.back();
    end(part, across) = std::max(end(part, across), end(link, across));
    members.push_back(std::move(link));
  }
  if (groups.size() == 1 && start(groups.front().first, across) == start(area, across) && end(groups.front().first, across) == end(area, across)) {
    if (!turned) return cut(std::move(area), std::move(groups.front().second), !across, true);
    area.url = first;
    return area;
  }
  TapArea result = area;
  result.across = across;
  uint32_t at = start(area, across);
  const auto plain = [&](uint32_t until) {
    if (until <= at) return;
    TapArea part = area;
    start(part, across) = at;
    end(part, across) = until;
    result.parts.push_back(std::move(part));
  };
  for (auto& [part, members] : groups) {
    plain(start(part, across));
    at = end(part, across);
    result.parts.push_back(cut(std::move(part), std::move(members), !across, false));
  }
  plain(end(area, across));
  return result;
}

} // namespace

TapArea cutTapAreas(TapArea whole, const std::vector<TapArea>& links) {
  std::vector<TapArea> inside;
  for (auto link : links) {
    link.left = std::max(link.left, whole.left);
    link.top = std::max(link.top, whole.top);
    link.right = std::min(link.right, whole.right);
    link.bottom = std::min(link.bottom, whole.bottom);
    if (link.right > link.left && link.bottom > link.top) inside.push_back(std::move(link));
  }
  return cut(std::move(whole), std::move(inside), false, false);
}

} // namespace margelo::nitro::widgets
