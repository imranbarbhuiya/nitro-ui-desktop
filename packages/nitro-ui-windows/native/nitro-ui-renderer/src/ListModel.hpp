#pragma once
#include <NitroUIRenderer/ListItemDescriptor.hpp>
#include <algorithm>
#include <cmath>
#include <cstdint>
#include <optional>
#include <string>
#include <string_view>
#include <unordered_map>
#include <vector>

namespace margelo::nitro::renderer::list {

/**
 The rows of a snapshot in columns, as macOS keeps them: repeated types interned, and no per-row width or height when
 every row has the same one. The id to index map is built on the first lookup, keyed by views of the ids it holds (JS
 already keeps ids unique; a repeated id maps to its first row).
 */
class Snapshot {
public:
  explicit Snapshot(const std::vector<ListItemDescriptor>& items) : _count(items.size()) {
    _ids.reserve(_count);
    _versions.reserve(_count);
    if (_count == 0) {
      return;
    }
    const auto& first = items.front();
    bool sameType = true;
    for (const auto& item : items) {
      _ids.push_back(item.id);
      _versions.push_back(item.version);
      sameType = sameType && item.type == first.type;
      _uniformWidth = _uniformWidth && item.width == first.width;
      _uniformHeight = _uniformHeight && item.height == first.height;
    }
    _types.push_back(first.type);
    if (!sameType) {
      std::unordered_map<std::string, uint32_t> palette{{first.type, 0}};
      _typeIndices.reserve(_count);
      for (const auto& item : items) {
        auto [found, added] = palette.try_emplace(item.type, static_cast<uint32_t>(_types.size()));
        if (added) {
          _types.push_back(item.type);
        }
        _typeIndices.push_back(found->second);
      }
    }
    if (_uniformWidth) {
      _width = first.width;
    } else {
      _widths.reserve(_count);
      for (const auto& item : items) {
        _widths.push_back(item.width.value_or(NAN));
      }
    }
    if (_uniformHeight) {
      _height = first.height;
    } else {
      _heights.reserve(_count);
      for (const auto& item : items) {
        _heights.push_back(item.height.value_or(NAN));
      }
    }
  }

  size_t count() const {
    return _count;
  }
  bool empty() const {
    return _count == 0;
  }
  const std::string& id(size_t index) const {
    return _ids[index];
  }
  double version(size_t index) const {
    return _versions[index];
  }
  const std::string& type(size_t index) const {
    return _typeIndices.empty() ? _types.front() : _types[_typeIndices[index]];
  }
  std::optional<double> width(size_t index) const {
    return _uniformWidth ? _width : optional(_widths[index]);
  }
  std::optional<double> height(size_t index) const {
    return _uniformHeight ? _height : optional(_heights[index]);
  }
  std::optional<double> explicitMainExtent(size_t index, bool horizontal) const {
    return horizontal ? width(index) : height(index);
  }
  /** Whether every row has the same explicit (or no) extent along the axis, and that extent. */
  bool uniformMainExtent(bool horizontal, std::optional<double>& value) const {
    value = horizontal ? _width : _height;
    return horizontal ? _uniformWidth : _uniformHeight;
  }
  /** Whether row `index` has an explicit extent of 0 along the axis: it shows nothing, and gets no cell. */
  bool collapsed(size_t index, bool horizontal) const {
    const auto extent = explicitMainExtent(index, horizontal);
    return extent.has_value() && *extent <= 0;
  }
  /** The index of `id`, checking `hint` first. */
  std::optional<size_t> indexOf(const std::string& id, std::optional<size_t> hint = std::nullopt) const {
    if (hint.has_value() && *hint < _count && _ids[*hint] == id) {
      return hint;
    }
    if (_indices.empty() && _count > 0) {
      _indices.reserve(_count);
      for (size_t index = 0; index < _count; ++index) {
        _indices.try_emplace(std::string_view(_ids[index]), index);
      }
    }
    const auto found = _indices.find(std::string_view(id));
    if (found == _indices.end()) {
      return std::nullopt;
    }
    return found->second;
  }

private:
  static std::optional<double> optional(double value) {
    return std::isnan(value) ? std::nullopt : std::optional<double>(value);
  }

  size_t _count;
  std::vector<std::string> _ids;
  std::vector<double> _versions;
  std::vector<std::string> _types;
  std::vector<uint32_t> _typeIndices;
  bool _uniformWidth = true;
  bool _uniformHeight = true;
  std::optional<double> _width;
  std::optional<double> _height;
  std::vector<double> _widths;
  std::vector<double> _heights;
  /** Views into `_ids`, which never changes once built. */
  mutable std::unordered_map<std::string_view, size_t> _indices;
};

/**
 The rows' extents along the scroll axis in a Fenwick tree: offsets, prefix sums and updates in O(log n) over 100,000
 rows and more. Uniform (O(1), no arrays) until a row gets an extent of its own, as on macOS.
 */
class Extents {
public:
  Extents() = default;
  Extents(size_t count, double uniform) : _uniformCount(count), _uniformExtent(std::max(0.0, uniform)) {
    _total = static_cast<double>(count) * _uniformExtent;
  }
  explicit Extents(std::vector<double> values) {
    if (values.empty()) {
      return;
    }
    const double first = std::max(0.0, values.front());
    if (std::all_of(values.begin(), values.end(), [first](double value) { return std::max(0.0, value) == first; })) {
      _uniformCount = values.size();
      _uniformExtent = first;
      _total = static_cast<double>(values.size()) * first;
      return;
    }
    _uniform = false;
    _values = std::move(values);
    build();
  }

  size_t count() const {
    return _uniform ? _uniformCount : _values.size();
  }
  double total() const {
    return _total;
  }
  double extent(size_t index) const {
    return _uniform ? _uniformExtent : _values[index];
  }
  void set(size_t index, double value) {
    if (index >= count()) {
      return;
    }
    const double next = std::max(0.0, value);
    if (_uniform) {
      if (next == _uniformExtent) {
        return;
      }
      _values.assign(_uniformCount, _uniformExtent);
      _uniform = false;
      build();
    }
    const double delta = next - _values[index];
    if (delta == 0) {
      return;
    }
    _values[index] = next;
    _total += delta;
    for (size_t at = index + 1; at <= _values.size(); at += at & (~at + 1)) {
      _tree[at] += delta;
    }
  }
  /** The sum of the extents before `index`. */
  double prefixSum(size_t index) const {
    const size_t clamped = std::min(index, count());
    if (_uniform) {
      return static_cast<double>(clamped) * _uniformExtent;
    }
    double sum = 0;
    for (size_t at = clamped; at > 0; at -= at & (~at + 1)) {
      sum += _tree[at];
    }
    return sum;
  }
  /** The first row whose far edge is past `offset` (the last one at or past the end), or nothing when empty. */
  std::optional<size_t> indexAt(double offset) const {
    const size_t n = count();
    if (n == 0) {
      return std::nullopt;
    }
    if (offset <= 0) {
      return size_t{0};
    }
    if (offset >= _total) {
      return n - 1;
    }
    if (_uniform) {
      if (_uniformExtent <= 0) {
        return n - 1;
      }
      auto index = static_cast<size_t>(std::min(static_cast<double>(n - 1), std::floor(offset / _uniformExtent)));
      while (index + 1 < n && static_cast<double>(index + 1) * _uniformExtent <= offset) {
        ++index;
      }
      while (index > 0 && static_cast<double>(index) * _uniformExtent > offset) {
        --index;
      }
      return index;
    }
    size_t index = 0;
    size_t bit = 1;
    while ((bit << 1) <= n) {
      bit <<= 1;
    }
    double remaining = offset;
    for (; bit > 0; bit >>= 1) {
      const size_t next = index + bit;
      if (next <= n && _tree[next] <= remaining) {
        remaining -= _tree[next];
        index = next;
      }
    }
    return std::min(index, n - 1);
  }

private:
  void build() {
    const size_t n = _values.size();
    _tree.assign(n + 1, 0);
    _total = 0;
    for (size_t at = 1; at <= n; ++at) {
      const double value = std::max(0.0, _values[at - 1]);
      _values[at - 1] = value;
      _total += value;
      _tree[at] += value;
      const size_t parent = at + (at & (~at + 1));
      if (parent <= n) {
        _tree[parent] += _tree[at];
      }
    }
  }

  bool _uniform = true;
  size_t _uniformCount = 0;
  double _uniformExtent = 0;
  std::vector<double> _values;
  std::vector<double> _tree;
  double _total = 0;
};

} // namespace margelo::nitro::renderer::list
