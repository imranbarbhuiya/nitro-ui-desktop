#pragma once
#include <NitroLinks/HybridLinkingStub.hpp>
#include <string>

namespace margelo::nitro::links {

/** Opens URLs with the app Windows associates with their scheme (`ShellExecuteW`), such as the browser for https. */
class HybridLinking final : public HybridLinkingStub {
public:
  HybridLinking() = delete;
  static Promise<void> openURL(const std::string& url);
};

} // namespace margelo::nitro::links
