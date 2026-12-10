#pragma once
#include <NitroUIRenderer/HybridImageViewStub.hpp>
#include <NitroUIRenderer/WinView.hpp>

namespace margelo::nitro::renderer {

/** A XAML Image in a Grid (for background, border and corner radius), fed by an ImageLoader. */
class HybridImageView final : public HybridImageViewStub, public WinView {
public:
  HybridImageView() : WinView(Kind::Image) {}

  using ImageSource = std::variant<std::shared_ptr<HybridImageSpec>, std::shared_ptr<HybridImageLoaderSpec>>;
  std::optional<ImageSource> getImage() override;
  void setImage(const std::optional<ImageSource>& image) override;
  std::optional<ResizeMode> getResizeMode() override;
  void setResizeMode(const std::optional<ResizeMode>& resizeMode) override;
  std::optional<ImageDecodeSize> getDecodeSize() override;
  void setDecodeSize(const std::optional<ImageDecodeSize>& decodeSize) override;
  std::optional<bool> getAndroidEnableHardwareBitmap() override;
  void setAndroidEnableHardwareBitmap(const std::optional<bool>& enable) override;
  std::optional<std::string> getRecyclingKey() override;
  void setRecyclingKey(const std::optional<std::string>& recyclingKey) override;
  void setDropShadows(const std::vector<DropShadowOptions>& shadows) override;
  void setTintColor(const std::optional<double>& color) override;

  const char* typeName() const override {
    return "ImageView";
  }
  /** Shows encoded image bytes (SVG, PNG, JPEG, ...). UI thread. */
  void showEncoded(std::vector<uint8_t> bytes);
  void clearImage();
  /** Whether a source is set and finished decoding, for tests. */
  bool hasLoadedImage() const {
    return _loaded;
  }

private:
  std::optional<ImageSource> _image;
  std::optional<ResizeMode> _resizeMode;
  std::optional<ImageDecodeSize> _decodeSize;
  std::optional<bool> _androidEnableHardwareBitmap;
  std::optional<std::string> _recyclingKey;
  uint64_t _generation = 0;
  bool _loaded = false;
};

} // namespace margelo::nitro::renderer
