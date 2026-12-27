// Image and ImageFactory: images in memory, made and transformed with ImagePixels.
#include "ImagePixels.hpp"
#include "NativeElement.hpp"
#include <NitroModules/ArrayBuffer.hpp>
#include <NitroUIRenderer/HybridImage.hpp>
#include <NitroUIRenderer/HybridImageFactory.hpp>
#include <NitroUIRenderer/HybridImageLoader.hpp>
#include <NitroUIRenderer/WinView.hpp>
#include <cmath>
#include <stdexcept>

namespace margelo::nitro::renderer {

namespace {

std::shared_ptr<HybridImageSpec> made(images::SharedPixels pixels, double scale) {
  return std::make_shared<HybridImage>(std::move(pixels), scale);
}

uint32_t pixelSide(double points, double scale, const char* what) {
  const double pixels = points * scale;
  if (!std::isfinite(pixels) || pixels <= 0) {
    throw std::invalid_argument(std::string("Invalid ") + what + " " + std::to_string(points) + ": expected a positive number.");
  }
  // Clamped before the conversion (a double past uint32_t's range has no defined conversion): one past the limit is
  // refused by the size check with the size asked for.
  const double side = std::min(std::max(1.0, std::ceil(pixels - 0.001)), static_cast<double>(images::kMaxSide) + 1);
  if (side > images::kMaxSide) {
    throw std::invalid_argument(std::string("Invalid ") + what + " " + std::to_string(points) + ": an image is at most " + std::to_string(images::kMaxSide) +
                                " pixels a side.");
  }
  return static_cast<uint32_t>(side);
}

std::string base64(const std::vector<uint8_t>& bytes) {
  static constexpr char alphabet[] = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
  std::string text;
  text.reserve((bytes.size() + 2) / 3 * 4);
  for (size_t index = 0; index < bytes.size(); index += 3) {
    const uint32_t chunk = (bytes[index] << 16) | (index + 1 < bytes.size() ? bytes[index + 1] << 8 : 0) | (index + 2 < bytes.size() ? bytes[index + 2] : 0);
    text += alphabet[(chunk >> 18) & 63];
    text += alphabet[(chunk >> 12) & 63];
    text += index + 1 < bytes.size() ? alphabet[(chunk >> 6) & 63] : '=';
    text += index + 2 < bytes.size() ? alphabet[chunk & 63] : '=';
  }
  return text;
}

const char* extension(ImageFormat format) {
  switch (format) {
    case ImageFormat::JPG:
      return "jpg";
    case ImageFormat::PNG:
      return "png";
    case ImageFormat::HEIC:
      return "heic";
  }
  return "img";
}

std::string uniqueName() {
  GUID guid{};
  if (FAILED(CoCreateGuid(&guid))) {
    throw std::runtime_error("Cannot make a temporary file name.");
  }
  char text[40];
  std::snprintf(text, sizeof(text), "%08lx%04x%04x%02x%02x%02x%02x%02x%02x%02x%02x", guid.Data1, guid.Data2, guid.Data3, guid.Data4[0], guid.Data4[1],
                guid.Data4[2], guid.Data4[3], guid.Data4[4], guid.Data4[5], guid.Data4[6], guid.Data4[7]);
  return text;
}

/** The display scale for an SVG resource rendered without a view: read on the UI thread, where it is kept. */
double displayScale() {
  return WinContext::scale() > 0 ? WinContext::scale() : 1.0;
}

std::shared_ptr<HybridImageSpec> resourceImage(const std::string& name, double scale, uint64_t generation) {
  auto resource = HybridImageLoader::readResource(name, scale);
  // A bundled SVG renders at its own size at the display's density; a bitmap variant keeps the density of its file.
  auto bitmap = images::decode(resource.bytes.data(), resource.bytes.size(), std::nullopt, scale,
                               resource.vector ? images::Origin::BundledSvg : images::Origin::Bundled, generation);
  return made(std::move(bitmap.pixels), resource.vector ? bitmap.scale : resource.scale);
}

} // namespace

// ------------------------------------------------------------------------------------------- Image
HybridImage::HybridImage(std::shared_ptr<const images::Pixels> pixels, double scale) : _pixels(std::move(pixels)), _scale(scale > 0 ? scale : 1) {}

std::shared_ptr<HybridImage> HybridImage::from(const std::shared_ptr<HybridImageSpec>& image) {
  auto native = std::dynamic_pointer_cast<HybridImage>(image);
  if (native == nullptr) {
    throw std::invalid_argument("This Image was not made by nitro-ui-windows, so its pixels cannot be read.");
  }
  return native;
}

double HybridImage::getWidth() {
  return _pixels->width / _scale;
}
double HybridImage::getHeight() {
  return _pixels->height / _scale;
}

size_t HybridImage::getExternalMemorySize() noexcept {
  return _pixels->data.size();
}

RawPixelData HybridImage::toRawPixelData(const std::optional<bool>&) {
  // A copy: the buffer is JavaScript's to change.
  return RawPixelData(ArrayBuffer::copy(_pixels->data), _pixels->width, _pixels->height, PixelFormat::BGRA);
}
Promise<RawPixelData> HybridImage::toRawPixelDataAsync(const std::optional<bool>& allowGpu) {
  auto self = std::dynamic_pointer_cast<HybridImage>(shared_from_this());
  return Promise<RawPixelData>::async([self, allowGpu] { return self->toRawPixelData(allowGpu); });
}

EncodedImageData HybridImage::toEncodedImageData(ImageFormat format, const std::optional<double>& quality) {
  const double checked = images::checkedQuality(quality);
  return EncodedImageData(ArrayBuffer::move(images::encode(*_pixels, format, checked)), _pixels->width, _pixels->height, format);
}
Promise<EncodedImageData> HybridImage::toEncodedImageDataAsync(ImageFormat format, const std::optional<double>& quality) {
  const double checked = images::checkedQuality(quality);
  auto pixels = _pixels;
  return Promise<EncodedImageData>::async([pixels, format, checked] {
    return EncodedImageData(ArrayBuffer::move(images::encode(*pixels, format, checked)), pixels->width, pixels->height, format);
  });
}
Promise<std::string> HybridImage::toBase64Async(ImageFormat format, const std::optional<double>& quality) {
  const double checked = images::checkedQuality(quality);
  auto pixels = _pixels;
  return Promise<std::string>::async([pixels, format, checked] { return base64(images::encode(*pixels, format, checked)); });
}

std::shared_ptr<HybridImageSpec> HybridImage::resize(double width, double height) {
  // As on iOS: the new image is `width` by `height` pixels, at density 1.
  return made(images::scaled(*_pixels, pixelSide(width, 1, "width"), pixelSide(height, 1, "height")), 1);
}
Promise<std::shared_ptr<HybridImageSpec>> HybridImage::resizeAsync(double width, double height) {
  const uint32_t pixelWidth = pixelSide(width, 1, "width");
  const uint32_t pixelHeight = pixelSide(height, 1, "height");
  auto pixels = _pixels;
  return Promise<std::shared_ptr<HybridImageSpec>>::async([pixels, pixelWidth, pixelHeight] { return made(images::scaled(*pixels, pixelWidth, pixelHeight), 1); });
}

std::shared_ptr<HybridImageSpec> HybridImage::rotate(double degrees, const std::optional<bool>&) {
  // Always the pixels: a rotation flag (allowFastFlagRotation) would be lost by every consumer that reads them.
  return made(images::rotated(*_pixels, degrees), _scale);
}
Promise<std::shared_ptr<HybridImageSpec>> HybridImage::rotateAsync(double degrees, const std::optional<bool>&) {
  auto pixels = _pixels;
  const double scale = _scale;
  return Promise<std::shared_ptr<HybridImageSpec>>::async([pixels, scale, degrees] { return made(images::rotated(*pixels, degrees), scale); });
}

namespace {
images::SharedPixels cropPoints(const images::Pixels& pixels, double scale, double startX, double startY, double endX, double endY) {
  if (!std::isfinite(startX) || !std::isfinite(startY) || !std::isfinite(endX) || !std::isfinite(endY)) {
    throw std::invalid_argument("Invalid crop: expected finite numbers.");
  }
  if (endX - startX <= 0) {
    throw std::invalid_argument("Width cannot be less than 0! (startX: " + std::to_string(startX) + " - endX: " + std::to_string(endX) + ")");
  }
  if (endY - startY <= 0) {
    throw std::invalid_argument("Height cannot be less than 0! (startY: " + std::to_string(startY) + " - endY: " + std::to_string(endY) + ")");
  }
  const auto pixel = [scale](double points) { return static_cast<uint32_t>(std::clamp(std::round(points * scale), 0.0, 1e9)); };
  return images::cropped(pixels, pixel(startX), pixel(startY), pixel(endX), pixel(endY));
}
} // namespace

std::shared_ptr<HybridImageSpec> HybridImage::crop(double startX, double startY, double endX, double endY) {
  return made(cropPoints(*_pixels, _scale, startX, startY, endX, endY), _scale);
}
Promise<std::shared_ptr<HybridImageSpec>> HybridImage::cropAsync(double startX, double startY, double endX, double endY) {
  auto pixels = _pixels;
  const double scale = _scale;
  return Promise<std::shared_ptr<HybridImageSpec>>::async(
      [pixels, scale, startX, startY, endX, endY] { return made(cropPoints(*pixels, scale, startX, startY, endX, endY), scale); });
}

std::shared_ptr<HybridImageSpec> HybridImage::mirrorHorizontally() {
  return made(images::mirrored(*_pixels), _scale);
}
Promise<std::shared_ptr<HybridImageSpec>> HybridImage::mirrorHorizontallyAsync() {
  auto pixels = _pixels;
  const double scale = _scale;
  return Promise<std::shared_ptr<HybridImageSpec>>::async([pixels, scale] { return made(images::mirrored(*pixels), scale); });
}

Promise<void> HybridImage::saveToFileAsync(const std::string& path, ImageFormat format, const std::optional<double>& quality) {
  const double checked = images::checkedQuality(quality);
  auto pixels = _pixels;
  return Promise<void>::async([pixels, path, format, checked] { images::writeFile(path, images::encode(*pixels, format, checked)); });
}
Promise<std::string> HybridImage::saveToTemporaryFileAsync(ImageFormat format, const std::optional<double>& quality) {
  const double checked = images::checkedQuality(quality);
  auto pixels = _pixels;
  return Promise<std::string>::async([pixels, format, checked] {
    const auto path = images::temporaryDirectory() / winrt::to_hstring(uniqueName() + "." + extension(format)).c_str();
    const std::string text = winrt::to_string(path.native());
    images::writeFile(text, images::encode(*pixels, format, checked));
    return text;
  });
}

std::shared_ptr<HybridImageSpec> HybridImage::renderInto(const std::shared_ptr<HybridImageSpec>& image, double x, double y, double width, double height) {
  auto top = from(image);
  return made(images::composited(*_pixels, *top->_pixels, x * _scale, y * _scale, width * _scale, height * _scale), _scale);
}
Promise<std::shared_ptr<HybridImageSpec>> HybridImage::renderIntoAsync(const std::shared_ptr<HybridImageSpec>& image, double x, double y, double width,
                                                                       double height) {
  auto top = from(image)->_pixels;
  auto pixels = _pixels;
  const double scale = _scale;
  return Promise<std::shared_ptr<HybridImageSpec>>::async([pixels, top, scale, x, y, width, height] {
    return made(images::composited(*pixels, *top, x * scale, y * scale, width * scale, height * scale), scale);
  });
}

// ------------------------------------------------------------------------------------------- ImageFactory
namespace {
images::SharedPixels blankPixels(double width, double height, bool enableAlpha, const std::optional<Color>& fill) {
  const uint32_t pixelWidth = pixelSide(width, 1, "width");
  const uint32_t pixelHeight = pixelSide(height, 1, "height");
  if (!fill.has_value()) {
    // Transparent, or black without an alpha channel.
    return images::blank(pixelWidth, pixelHeight, enableAlpha, 0, 0, 0, 0);
  }
  return images::blank(pixelWidth, pixelHeight, enableAlpha, fill->r, fill->g, fill->b, fill->a.value_or(1));
}

std::vector<uint8_t> copyBytes(const ArrayBuffer& data) {
  const auto* bytes = data.data();
  if (bytes == nullptr || data.size() == 0) {
    throw std::invalid_argument("The ArrayBuffer is empty.");
  }
  return std::vector<uint8_t>(bytes, bytes + data.size());
}

/** Decodes data from JavaScript or a file: bitmaps only (SVG renders only from bundled images). */
std::shared_ptr<HybridImageSpec> decoded(const std::vector<uint8_t>& bytes, double scale, uint64_t generation) {
  auto bitmap = images::decode(bytes.data(), bytes.size(), std::nullopt, scale, images::Origin::Data, generation);
  return made(std::move(bitmap.pixels), bitmap.scale);
}
} // namespace

std::shared_ptr<HybridImageSpec> HybridImageFactory::createBlankImage(double width, double height, bool enableAlpha, const std::optional<Color>& fill) {
  return made(blankPixels(width, height, enableAlpha, fill), 1);
}
Promise<std::shared_ptr<HybridImageSpec>> HybridImageFactory::createBlankImageAsync(double width, double height, bool enableAlpha,
                                                                                    const std::optional<Color>& fill) {
  return Promise<std::shared_ptr<HybridImageSpec>>::async([width, height, enableAlpha, fill] { return made(blankPixels(width, height, enableAlpha, fill), 1); });
}

std::shared_ptr<HybridImageSpec> HybridImageFactory::loadFromFile(const std::string& filePath) {
  return decoded(images::readFile(filePath), displayScale(), images::generation());
}
Promise<std::shared_ptr<HybridImageSpec>> HybridImageFactory::loadFromFileAsync(const std::string& filePath) {
  const double scale = displayScale();
  const uint64_t generation = images::generation();
  return Promise<std::shared_ptr<HybridImageSpec>>::async([filePath, scale, generation] { return decoded(images::readFile(filePath), scale, generation); });
}

std::shared_ptr<HybridImageSpec> HybridImageFactory::loadFromResources(const std::string& name) {
  return resourceImage(name, displayScale(), images::generation());
}
Promise<std::shared_ptr<HybridImageSpec>> HybridImageFactory::loadFromResourcesAsync(const std::string& name) {
  const double scale = displayScale();
  const uint64_t generation = images::generation();
  return Promise<std::shared_ptr<HybridImageSpec>>::async([name, scale, generation] { return resourceImage(name, scale, generation); });
}
bool HybridImageFactory::hasResource(const std::string& name) {
  return HybridImageLoader::hasResource(name);
}

std::shared_ptr<HybridImageSpec> HybridImageFactory::loadFromSymbol(const std::string&, const std::optional<SymbolOptions>&) {
  // As on Android: SF Symbols are Apple's.
  throw std::runtime_error("SF Symbols are only available on iOS and macOS.");
}

std::shared_ptr<HybridImageSpec> HybridImageFactory::loadFromRawPixelData(const RawPixelData& data, const std::optional<bool>&) {
  return made(images::fromRaw(data.buffer.data(), data.buffer.size(), data.width, data.height, data.pixelFormat), 1);
}
Promise<std::shared_ptr<HybridImageSpec>> HybridImageFactory::loadFromRawPixelDataAsync(const RawPixelData& data, const std::optional<bool>&) {
  // The bytes are read here: a JavaScript buffer is only readable on its thread.
  auto bytes = std::make_shared<std::vector<uint8_t>>(data.buffer.data() == nullptr ? std::vector<uint8_t>{}
                                                                                    : std::vector<uint8_t>(data.buffer.data(), data.buffer.data() + data.buffer.size()));
  const double width = data.width;
  const double height = data.height;
  const PixelFormat format = data.pixelFormat;
  return Promise<std::shared_ptr<HybridImageSpec>>::async(
      [bytes, width, height, format] { return made(images::fromRaw(bytes->data(), bytes->size(), width, height, format), 1); });
}

std::shared_ptr<HybridImageSpec> HybridImageFactory::loadFromEncodedImageData(const ArrayBuffer& data) {
  return decoded(copyBytes(data), displayScale(), images::generation());
}
Promise<std::shared_ptr<HybridImageSpec>> HybridImageFactory::loadFromEncodedImageDataAsync(const ArrayBuffer& data) {
  auto bytes = std::make_shared<std::vector<uint8_t>>(copyBytes(data));
  const double scale = displayScale();
  const uint64_t generation = images::generation();
  return Promise<std::shared_ptr<HybridImageSpec>>::async([bytes, scale, generation] { return decoded(*bytes, scale, generation); });
}

} // namespace margelo::nitro::renderer
