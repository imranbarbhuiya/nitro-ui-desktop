#pragma once
#include <NitroUIRenderer/HybridImageSpec.hpp>
#include <memory>

namespace margelo::nitro::renderer {

namespace images {
struct Pixels;
}

/**
 A decoded image: premultiplied BGRA pixels in memory, which it never changes (every operation makes a new image), and
 their density. `width` and `height` are in points: the pixel size divided by the density (2 for a bundled `@2x`
 variant, 1 for decoded bytes and files), as on iOS. Any thread.
 */
class HybridImage final : public HybridImageSpec {
public:
  HybridImage(std::shared_ptr<const images::Pixels> pixels, double scale);

  /** The Windows image behind `image`. Throws for an image some other module made. */
  static std::shared_ptr<HybridImage> from(const std::shared_ptr<HybridImageSpec>& image);

  const std::shared_ptr<const images::Pixels>& pixels() const {
    return _pixels;
  }
  double scale() const {
    return _scale;
  }

  double getWidth() override;
  double getHeight() override;
  RawPixelData toRawPixelData(const std::optional<bool>& allowGpu) override;
  Promise<RawPixelData> toRawPixelDataAsync(const std::optional<bool>& allowGpu) override;
  EncodedImageData toEncodedImageData(ImageFormat format, const std::optional<double>& quality) override;
  Promise<EncodedImageData> toEncodedImageDataAsync(ImageFormat format, const std::optional<double>& quality) override;
  Promise<std::string> toBase64Async(ImageFormat format, const std::optional<double>& quality) override;
  std::shared_ptr<HybridImageSpec> resize(double width, double height) override;
  Promise<std::shared_ptr<HybridImageSpec>> resizeAsync(double width, double height) override;
  std::shared_ptr<HybridImageSpec> rotate(double degrees, const std::optional<bool>& allowFastFlagRotation) override;
  Promise<std::shared_ptr<HybridImageSpec>> rotateAsync(double degrees, const std::optional<bool>& allowFastFlagRotation) override;
  std::shared_ptr<HybridImageSpec> crop(double startX, double startY, double endX, double endY) override;
  Promise<std::shared_ptr<HybridImageSpec>> cropAsync(double startX, double startY, double endX, double endY) override;
  std::shared_ptr<HybridImageSpec> mirrorHorizontally() override;
  Promise<std::shared_ptr<HybridImageSpec>> mirrorHorizontallyAsync() override;
  Promise<void> saveToFileAsync(const std::string& path, ImageFormat format, const std::optional<double>& quality) override;
  Promise<std::string> saveToTemporaryFileAsync(ImageFormat format, const std::optional<double>& quality) override;
  std::shared_ptr<HybridImageSpec> renderInto(const std::shared_ptr<HybridImageSpec>& image, double x, double y, double width, double height) override;
  Promise<std::shared_ptr<HybridImageSpec>> renderIntoAsync(const std::shared_ptr<HybridImageSpec>& image, double x, double y, double width,
                                                            double height) override;

  size_t getExternalMemorySize() noexcept override;

private:
  std::shared_ptr<const images::Pixels> _pixels;
  double _scale;
};

} // namespace margelo::nitro::renderer
