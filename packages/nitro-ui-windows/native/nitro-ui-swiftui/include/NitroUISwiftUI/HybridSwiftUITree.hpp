#pragma once
#include <NitroUISwiftUI/HybridSwiftUITreeStub.hpp>
#include <variant>
#include <vector>

namespace margelo::nitro::swiftui {

using SwiftUINode = std::variant<SwiftUIStackNode, SwiftUITextNode, SwiftUIDateNode, SwiftUIImageNode, SwiftUISpacerNode, SwiftUIControlNode>;

/** Holds a view tree that JavaScript described. `drawTree` (TreePicture.hpp) draws it. */
class HybridSwiftUITree final : public HybridSwiftUITreeStub {
public:
  /** Throws std::invalid_argument unless every node's children come before it, which also rules out cycles. */
  HybridSwiftUITree(std::vector<SwiftUINode> nodes, double root);

  std::vector<SwiftUINode> getNodes() override {
    return _nodes;
  }
  double getRoot() override {
    return static_cast<double>(_root);
  }

private:
  std::vector<SwiftUINode> _nodes;
  size_t _root;
};

} // namespace margelo::nitro::swiftui
