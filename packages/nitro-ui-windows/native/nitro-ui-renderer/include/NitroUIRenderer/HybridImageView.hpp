#pragma once
#include <NitroUIRenderer/HybridImageViewStub.hpp>
#include <NitroUIRenderer/WinView.hpp>
#include <cstdint>
#include <memory>

namespace margelo::nitro::renderer {

namespace images {
struct Bitmap;
struct Pixels;
}

/**
 A XAML Image in a Grid (for background, border and corner radius) showing an `Image` or what an `ImageLoader` loads,
 tinted and with drop shadows. As on iOS, a loader is asked for the image while the view is in a window (and again when
 its size or the display scale changes), and the view lets go of the image when it leaves the window.
 */
class HybridImageView final : public HybridImageViewStub, public WinView {
public:
  HybridImageView();
  ~HybridImageView() override;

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
  void afterUpdate() override;
  /**
   React deleted the view (the reconciler disposes deleted Image views: it reads `Platform` as iOS on Windows too). It
   asks its loader for nothing more. One still in the tree, such as on a screen that animates out, keeps its bitmap
   until it leaves it; any other lets go of it now, on a hidden screen too.
   */
  void dispose() override;

  const char* typeName() const override {
    return "ImageView";
  }

  // Windows side. UI thread.
  /** Shows a decoded image (tinted, if a tint is set). */
  void show(const images::Bitmap& bitmap);
  /** Shows nothing. */
  void clearImage();
  /** Whether the view is in a window (its XAML is loaded): only then does it ask its loader for the image. */
  bool isAttached();
  /** Starts a new request for the image, which makes any earlier one stale. */
  uint64_t beginRequest() {
    return ++_request;
  }
  uint64_t currentRequest() const {
    return _request;
  }
  /** The latest request failed. */
  void requestFailed();
  /**
   Asks again for the images in `shown` whose latest request failed, as iOS does when their screen comes back into the
   window: a navigator only collapses a screen it hides.
   */
  static void retryFailed(WinView& shown);
  /** Whether an image is showing (tinted, if a tint is set), for tests. */
  bool hasLoadedImage() const {
    return _loaded;
  }
  /** The size in pixels of the bitmap showing, or 0 by 0, for tests. */
  std::pair<uint32_t, uint32_t> shownPixelSize() const {
    return {_shownWidth, _shownHeight};
  }
  /** The number of drop shadows drawn, for tests. */
  size_t shadowCount() const;
  /**
   For tests, from native code only (neither JS nor the environment reaches it, as with the linking test hook): makes
   the next `count` image views fail to put their bitmap on screen (it throws). In Release too, where the self-test runs.
   */
  static void failNextPutsForTesting(size_t count);
  /** The most pixels a side a view puts on screen: Direct3D's largest texture. A larger image is scaled down to it. */
  static constexpr uint32_t kMaxShownSide = 16384;

protected:
  void frameChanged() override;
  void scaleChanged() override;

private:
  void updateImage();
  /** Asks the loader again: the size the view decodes at changed. */
  void requestAgain();
  void present();
  void put(const std::shared_ptr<const images::Pixels>& pixels);
  void applyResizeMode();
  void updateShadows();
  void watchWindow();

  std::optional<ImageSource> _image;
  std::shared_ptr<HybridImageLoaderSpec> _loader;
  std::optional<ResizeMode> _resizeMode;
  std::optional<ImageDecodeSize> _decodeSize;
  std::optional<bool> _androidEnableHardwareBitmap;
  std::optional<std::string> _recyclingKey;
  std::optional<uint32_t> _tint;
  std::vector<DropShadowOptions> _shadows;
  /** The image showing, before tinting. */
  std::shared_ptr<images::Bitmap> _shown;
  bool _needsImageUpdate = false;
  /** Disposed while in the tree: the bitmap goes when the view leaves it. */
  bool _releasesWhenUnloaded = false;
  bool _resetImageBeforeLoad = false;
  bool _watchingWindow = false;
  bool _requestQueued = false;
  uint32_t _shownWidth = 0;
  uint32_t _shownHeight = 0;
  uint64_t _request = 0;
  uint64_t _presentation = 0;
  bool _loaded = false;
};

} // namespace margelo::nitro::renderer
