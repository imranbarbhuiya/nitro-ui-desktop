#pragma once
#include <NitroUIRenderer/HybridImageLoaderStub.hpp>
#include <NitroUIRenderer/HybridImageSpec.hpp>
#include <memory>
#include <variant>

namespace margelo::nitro::renderer {

/**
 Loads an image source for image views: a bundled resource (`{ resourceName }`, from the app's `assets/` directory next
 to the executable) or encoded bytes. `Image` objects and `loadImage()` are not implemented yet.
 */
class HybridImageLoader final : public HybridImageLoaderStub {
public:
  using Source = std::variant<std::shared_ptr<HybridImageSpec>, ArrayBuffer, ImageResource>;
  using Load = Callback<Promise<Source>()>;

  HybridImageLoader(const Load& load, const std::optional<ImageLoaderOptions>& options);

  Promise<std::shared_ptr<HybridImageSpec>> loadImage() override;
  void requestImage(const std::shared_ptr<HybridImageViewSpec>& forView) override;
  void dropImage(const std::shared_ptr<HybridImageViewSpec>& forView) override;

  /** `assets/<name>.imageset/` (or `<name>.dataset`) next to the executable, for a bundled resource name. */
  static std::vector<uint8_t> readResource(const std::string& name);

private:
  Load _load;
  bool _allowCaching = true;
  std::shared_ptr<std::vector<uint8_t>> _cached;
};

} // namespace margelo::nitro::renderer
