#pragma once
#include <NitroUIRenderer/HybridImageFactorySpec.hpp>
#include <NitroUIRenderer/HybridImageSpec.hpp>
#include <memory>
#include <optional>
#include <string>

namespace margelo::nitro::renderer {

/**
 Makes images: blank, from files inside the app's folders, from bundled resources, from raw pixels and from encoded
 bytes. The `Async` variants decode on Nitro's thread pool; the others on the calling thread.
 */
class HybridImageFactory final : public HybridImageFactorySpec {
public:
  HybridImageFactory() = delete;

  static std::shared_ptr<HybridImageSpec> createBlankImage(double width, double height, bool enableAlpha, const std::optional<Color>& fill);
  static Promise<std::shared_ptr<HybridImageSpec>> createBlankImageAsync(double width, double height, bool enableAlpha, const std::optional<Color>& fill);
  static std::shared_ptr<HybridImageSpec> loadFromFile(const std::string& filePath);
  static Promise<std::shared_ptr<HybridImageSpec>> loadFromFileAsync(const std::string& filePath);
  static std::shared_ptr<HybridImageSpec> loadFromResources(const std::string& name);
  static Promise<std::shared_ptr<HybridImageSpec>> loadFromResourcesAsync(const std::string& name);
  static bool hasResource(const std::string& name);
  static std::shared_ptr<HybridImageSpec> loadFromSymbol(const std::string& symbolName, const std::optional<SymbolOptions>& options);
  static std::shared_ptr<HybridImageSpec> loadFromRawPixelData(const RawPixelData& data, const std::optional<bool>& allowGpu);
  static Promise<std::shared_ptr<HybridImageSpec>> loadFromRawPixelDataAsync(const RawPixelData& data, const std::optional<bool>& allowGpu);
  static std::shared_ptr<HybridImageSpec> loadFromEncodedImageData(const ArrayBuffer& data);
  static Promise<std::shared_ptr<HybridImageSpec>> loadFromEncodedImageDataAsync(const ArrayBuffer& data);
};

} // namespace margelo::nitro::renderer
