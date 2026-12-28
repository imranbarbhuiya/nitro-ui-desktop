#include <NitroUISwiftUI/HybridSwiftUITree.hpp>
#include <stdexcept>
#include <string>
#include <utility>

namespace margelo::nitro::swiftui {
namespace {

/** `value` as an index below `count`, or `count`. */
size_t indexBelow(double value, size_t count) {
  if (!(value >= 0) || value >= static_cast<double>(count)) return count;
  const auto index = static_cast<size_t>(value);
  return static_cast<double>(index) == value ? index : count;
}

const std::vector<double>* childrenOf(const SwiftUINode& node) {
  if (const auto* stack = std::get_if<SwiftUIStackNode>(&node)) return &stack->children;
  if (const auto* control = std::get_if<SwiftUIControlNode>(&node)) return &control->children;
  return nullptr;
}

} // namespace

HybridSwiftUITree::HybridSwiftUITree(std::vector<SwiftUINode> nodes, double root) : _nodes(std::move(nodes)), _root(indexBelow(root, _nodes.size())) {
  for (size_t index = 0; index < _nodes.size(); ++index) {
    const auto* children = childrenOf(_nodes[index]);
    if (children == nullptr) continue;
    for (const double child : *children) {
      if (indexBelow(child, index) == index) {
        throw std::invalid_argument("SwiftUI node " + std::to_string(index) + " refers to child " + std::to_string(child) + ", which is not before it.");
      }
    }
  }
  if (_root == _nodes.size()) {
    throw std::invalid_argument("The SwiftUI tree's root " + std::to_string(root) + " is not one of its " + std::to_string(_nodes.size()) + " nodes.");
  }
}

} // namespace margelo::nitro::swiftui
