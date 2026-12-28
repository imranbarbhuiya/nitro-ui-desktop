// Decoded images for Image, ImageFactory, ImageLoader and ImageView: Windows Imaging Component (WIC) decodes, encodes
// and transforms bitmaps, and Direct2D renders SVG documents, rotations and compositions. Every function here runs on
// any thread (the loaders call them on Nitro's thread pool): it initializes COM for the call where needed, and the
// pixels it returns are immutable.
#pragma once

#include <NitroUIRenderer/ImageFormat.hpp>
#include <NitroUIRenderer/PixelFormat.hpp>
#include <cstdint>
#include <filesystem>
#include <functional>
#include <memory>
#include <optional>
#include <stdexcept>
#include <string>
#include <vector>

struct ID2D1DeviceContext5;

namespace margelo::nitro::renderer::images {

/**
 The limits that keep an image from a server or a file from exhausting memory. Upstream sets none of its own: iOS and
 Android decode whatever the system decoders accept, at the view's size when a view asks (ImageIO thumbnails on iOS,
 `inSampleSize` on Android) and at full size otherwise, so a huge image fails there by running out of memory, and
 Android refuses to draw a bitmap over 100 MB. Here:
 - every bitmap made or decoded has at most `kMaxSide` pixels a side and `kMaxPixels` pixels (so at most 256 MiB of
   BGRA pixels);
 - a bitmap's header is read before its pixels: one that claims more than `kMaxPixels` pixels, or more than
   `kMaxSourceBytes` in its own pixel format (a 16-bit RGBA PNG has 8 bytes a pixel), is refused, whatever size a view
   would decode it at;
 - every decode first reserves what it may need while it runs (its source pixels, twice for any JPEG, whose decoder
   may keep every coefficient, and its output) from `kDecodeBudgetBytes` shared by all decodes, waiting in turn (first
   come, first served) while others hold it: a few large images decode one after another instead of all at once. A
   decode of at most 16 MiB, or one on the UI thread (a synchronous `ImageFactory` call), goes ahead of the turns as
   soon as it fits. A waiting decode holds its thread (a pool thread, or the UI thread for a synchronous call);
 - encoded data over `kMaxEncodedBytes` is refused; SVG renders only from the app's bundled images (as upstream, which
   never parses SVG from data), at most `kMaxPixels` large whatever size the document claims, and WebP decodes only
   from bundled images too: its WIC decoder comes from the Microsoft Store's WebP Image Extension, not from Windows.
*/
constexpr uint32_t kMaxSide = 32768;
constexpr uint64_t kMaxPixels = 64ull * 1024 * 1024;
constexpr uint64_t kMaxSourceBytes = 256ull * 1024 * 1024;
constexpr uint64_t kDecodeBudgetBytes = 1024ull * 1024 * 1024;
constexpr size_t kMaxEncodedBytes = 256u * 1024 * 1024;
constexpr size_t kMaxSvgBytes = 16u * 1024 * 1024;

/**
 The decodes' generation: a runtime teardown (a reload or the exit) moves it on (`nextGeneration`, from a teardown hook
 registered the first time the generation is read), and a decode started for an earlier one stops waiting for memory
 and throws `Abandoned`. Any thread.
 */
uint64_t generation();
void nextGeneration();
struct Abandoned : std::runtime_error {
  Abandoned() : std::runtime_error("The image decode was abandoned: its JavaScript runtime was torn down.") {}
};

/** How many decodes waited for memory another decode held (for the self-test). */
size_t budgetWaits();

/** The decode budget now, for the self-test: bytes reserved, decodes holding a reservation, waiting, and abandoned while they waited. */
struct BudgetState {
  uint64_t reservedBytes = 0;
  size_t holding = 0;
  size_t waiting = 0;
  size_t abandoned = 0;
  /** Decodes that asked the budget for memory so far. */
  size_t asked = 0;
  /** Whether a decode (or a loader) made the budget yet, which registers its teardown hook; reading it does not. */
  bool made = false;
};
BudgetState budgetState();

/** Where the bytes of an image come from: data (a server, a file, memory) or the app's bundled images. */
enum class Origin { Data, Bundled, BundledSvg };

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

/** Whether `bytes` look like an SVG (or other XML) document rather than a bitmap: the first non-space character is `<`. */
bool isSvg(const uint8_t* bytes, size_t size);

/**
 Decodes PNG, JPEG, GIF (first frame), BMP, TIFF and ICO (first image) with Windows' own codecs, chosen by the data's
 first bytes (no other codec installed on the machine is reached), applying a JPEG's or TIFF's EXIF orientation (read
 here, not by a WIC metadata reader); WebP when `origin` is bundled (with the WebP Image Extension's decoder, where it
 is installed); and SVG when `origin` is `BundledSvg`. An SVG document without a target renders at its own size
 (`width` and `height`, or its view box) times `svgScale`. `generation` is `generation()` when the decode was asked for.
 Throws std::invalid_argument for data that is not an image or is refused, and `Abandoned`.
 */
Bitmap decode(const uint8_t* bytes, size_t size, const std::optional<DecodeTarget>& target, double svgScale, Origin origin, uint64_t generation);

/** A JPEG's or TIFF's EXIF orientation (1 to 8), read from its bytes with every offset checked, or 1. */
uint16_t exifOrientation(const uint8_t* bytes, size_t size);

/** A copy of `bitmap` scaled down to `target`, or `bitmap` itself when it is not larger. */
Bitmap fitted(const Bitmap& bitmap, const DecodeTarget& target);

/** Encodes as PNG, JPEG (quality 0 to 100, on black where transparent) or HEIF (where Windows has an encoder). */
std::vector<uint8_t> encode(const Pixels& pixels, ImageFormat format, double quality);

/** Checks a quality argument: a number from 0 to 100 (100 when absent), rounded. Throws std::invalid_argument. */
double checkedQuality(const std::optional<double>& quality);

SharedPixels blank(uint32_t width, uint32_t height, bool alpha, double red, double green, double blue, double opacity);
/** What `draw` draws with Direct2D, from transparent. One unit is one pixel until `draw` sets a transform. */
SharedPixels drawn(uint32_t width, uint32_t height, const std::function<void(ID2D1DeviceContext5&)>& draw);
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
 app's own temporary folder, `NitroUI\<executable name>-<hash of its path>\images` in the user's temporary folder
 (`GetTempPath2W`). Upstream's iOS and Android implementations take any path the app's sandbox allows; a Windows
 desktop app has no sandbox, so a path outside these folders is refused. The temporary folder counts only while its
 three folders are real folders in the user's temporary folder: a link or junction at any of them (which another
 process of the user could plant) makes the folder refused, as anything a link leads to is.
 */
std::filesystem::path temporaryDirectory();

/**
 The bytes of the file `path` names: absolute, or relative to the executable's folder; not a `file://` URL, a device or
 UNC path, an alternate data stream or a reserved device name. Its final path (after links and junctions), read from
 the open file, must be inside the folders above, and it must be a file on a disk (not a pipe or a device), at most
 `kMaxEncodedBytes` long. `Folders::AppOnly` (the bundled images) allows only the app's folder: a link among the assets
 that leads to the temporary folder must not make bytes JavaScript wrote count as bundled. Throws std::invalid_argument
 naming the refusal.
 */
enum class Folders { AppAndTemporary, AppOnly };
std::vector<uint8_t> readFile(const std::string& path, Folders folders = Folders::AppAndTemporary);

/**
 Writes `bytes` to `path`, under the same rules; missing folders are created inside the allowed ones. An existing file
 that is a link or junction is refused, and so is a folder on the way whose final path leads outside. Throws
 std::invalid_argument for a refused path and std::runtime_error when writing fails.
 */
void writeFile(const std::string& path, const std::vector<uint8_t>& bytes);

} // namespace margelo::nitro::renderer::images
