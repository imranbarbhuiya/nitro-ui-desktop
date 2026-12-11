// Decoded images for Image, ImageFactory, ImageLoader and ImageView: Windows Imaging Component (WIC) decodes, encodes
// and transforms bitmaps, and Direct2D renders SVG documents, rotations and compositions. Every function here runs on
// any thread (the loaders call them on Nitro's thread pool): it initializes COM for the call where needed, and the
// pixels it returns are immutable.
#pragma once

#include <NitroUIRenderer/ImageFormat.hpp>
#include <NitroUIRenderer/PixelFormat.hpp>
#include <cstdint>
#include <filesystem>
#include <memory>
#include <optional>
#include <string>
#include <vector>

namespace margelo::nitro::renderer::images {

/**
 The limits that keep an image from a server or a file from exhausting memory. Upstream sets none of its own: iOS and
 Android decode whatever the system decoders accept, at the view's size when a view asks (ImageIO thumbnails on iOS,
 `inSampleSize` on Android) and at full size otherwise, so a huge image fails there by running out of memory, and
 Android refuses to draw a bitmap over 100 MB. Here:
 - every bitmap made or decoded has at most `kMaxSide` pixels a side and `kMaxPixels` pixels (256 MiB);
 - a bitmap's header is read before its pixels, and one that claims more than `kMaxSourcePixels` is refused; between
   `kMaxPixels` and that, it is decoded only at a view's (smaller) size;
 - encoded data over `kMaxEncodedBytes`, and SVG documents over `kMaxSvgBytes`, are refused; an SVG document renders
   at most `kMaxPixels` large whatever size it claims.
*/
constexpr uint32_t kMaxSide = 32768;
constexpr uint64_t kMaxPixels = 64ull * 1024 * 1024;
constexpr uint64_t kMaxSourcePixels = 128ull * 1024 * 1024;
constexpr size_t kMaxEncodedBytes = 256u * 1024 * 1024;
constexpr size_t kMaxSvgBytes = 16u * 1024 * 1024;

/** 32-bit BGRA pixels with premultiplied alpha, `width * 4` bytes a row. */
struct Pixels {
  uint32_t width = 0;
  uint32_t height = 0;
  std::vector<uint8_t> data;
};
using SharedPixels = std::shared_ptr<const Pixels>;

/**
 A decoded image and its pixel density: `scale` pixels per point (2 for a bundled `@2x` variant, 1 for decoded bytes),
 so the image is `width / scale` by `height / scale` points.
 */
struct Bitmap {
  SharedPixels pixels;
  double scale = 1;
  double pointWidth() const {
    return pixels->width / scale;
  }
  double pointHeight() const {
    return pixels->height / scale;
  }
};

/**
 The pixel size to decode for: a view's size in pixels and its resize mode. A bitmap larger than the target along the
 axis that decides is decoded smaller (`contain`: it fits inside, otherwise it covers the target); a smaller bitmap
 keeps its size. An SVG document is rendered at that size, larger too.
 */
struct DecodeTarget {
  double width = 0;
  double height = 0;
  bool contain = false;
  bool operator==(const DecodeTarget&) const = default;
};

/** Whether `bytes` hold an SVG document rather than a bitmap (its first non-space character is `<`). */
bool isSvg(const uint8_t* bytes, size_t size);

/**
 Decodes PNG, JPEG, GIF (first frame), BMP, TIFF, ICO, WebP and HEIF (where Windows has a codec) and SVG, applying a
 photo's EXIF orientation. An SVG document without a target renders at its own size (`width` and `height`, or its
 view box) times `svgScale`. Throws std::invalid_argument for data that is not an image.
 */
Bitmap decode(const uint8_t* bytes, size_t size, const std::optional<DecodeTarget>& target, double svgScale);

/** A copy of `bitmap` scaled down to `target`, or `bitmap` itself when it is not larger. */
Bitmap fitted(const Bitmap& bitmap, const DecodeTarget& target);

/** Encodes as PNG, JPEG (quality 0 to 100, on black where transparent) or HEIF (where Windows has an encoder). */
std::vector<uint8_t> encode(const Pixels& pixels, ImageFormat format, double quality);

/** Checks a quality argument: a number from 0 to 100 (100 when absent), rounded. Throws std::invalid_argument. */
double checkedQuality(const std::optional<double>& quality);

SharedPixels blank(uint32_t width, uint32_t height, bool alpha, double red, double green, double blue, double opacity);
SharedPixels scaled(const Pixels& pixels, uint32_t width, uint32_t height);
/** Rotated by `degrees` clockwise into its bounding box, which is transparent around it. */
SharedPixels rotated(const Pixels& pixels, double degrees);
/** The pixels from (`left`, `top`) up to (`right`, `bottom`), clamped to the image. */
SharedPixels cropped(const Pixels& pixels, uint32_t left, uint32_t top, uint32_t right, uint32_t bottom);
SharedPixels mirrored(const Pixels& pixels);
/** `base` with `top` drawn over it into the rectangle at (`x`, `y`) of `width` by `height` pixels. */
SharedPixels composited(const Pixels& base, const Pixels& top, double x, double y, double width, double height);
/** Every pixel painted `rgba` (0xRRGGBBAA), keeping its alpha (times the color's). */
SharedPixels tinted(const Pixels& pixels, uint32_t rgba);
/**
 Pixels from raw bytes of `width` by `height` in `format` (3 or 4 bytes a pixel, no row padding, alpha premultiplied).
 Throws std::invalid_argument for a size, format or buffer that do not match.
 */
SharedPixels fromRaw(const uint8_t* bytes, size_t size, double width, double height, PixelFormat format);

// ------------------------------------------------------------------------------------------- Files
/** The folder of the executable. */
std::filesystem::path appDirectory();

/** Whether a file name names a device (`CON`, `nul.png`, `COM1`), which Windows opens instead of a file. */
bool isDeviceName(std::wstring name);

/**
 Where JavaScript may read and write image files: the folder of the executable (and everything under it), and the
 app's own temporary folder (`temporaryDirectory()`). Upstream's iOS and Android implementations take any path the
 app's sandbox allows; a Windows desktop app has no sandbox, so a path outside these folders is refused.
 */
std::filesystem::path temporaryDirectory();

/**
 The bytes of the file `path` names: absolute, or relative to the executable's folder; not a `file://` URL, a device or
 UNC path, an alternate data stream or a reserved device name. Its final path (after links and junctions), read from
 the open file, must be inside the folders above. Throws std::invalid_argument naming the refusal.
 */
std::vector<uint8_t> readFile(const std::string& path);

/**
 Writes `bytes` to `path`, under the same rules; missing folders are created inside the allowed ones. An existing file
 that is a link or junction is refused, and so is a folder on the way whose final path leads outside. Throws
 std::invalid_argument for a refused path and std::runtime_error when writing fails.
 */
void writeFile(const std::string& path, const std::vector<uint8_t>& bytes);

} // namespace margelo::nitro::renderer::images
