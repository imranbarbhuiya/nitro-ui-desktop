#include "WinUI.hpp"
#include "ImagePixels.hpp"
#include <NitroModules/WindowsUIThread.hpp>
#include <algorithm>
#include <array>
#include <atomic>
#include <cmath>
#include <condition_variable>
#include <cstring>
#include <cwctype>
#include <deque>
#include <d2d1_3.h>
#include <functional>
#include <mutex>
#include <shlwapi.h>
#include <stdexcept>
#include <wincodec.h>

#pragma comment(lib, "windowscodecs.lib")
#pragma comment(lib, "d2d1.lib")
#pragma comment(lib, "shlwapi.lib")

namespace margelo::nitro::renderer::images {

namespace {

/** COM for the calling thread, for this call: a pool thread has none. A thread that has it keeps its apartment. */
class ComScope {
public:
  ComScope() : _initialized(SUCCEEDED(CoInitializeEx(nullptr, COINIT_MULTITHREADED))) {}
  ~ComScope() {
    if (_initialized) {
      CoUninitialize();
    }
  }
  ComScope(const ComScope&) = delete;
  ComScope& operator=(const ComScope&) = delete;

private:
  bool _initialized;
};

std::string hresultText(HRESULT result) {
  char text[16];
  std::snprintf(text, sizeof(text), "0x%08lx", static_cast<unsigned long>(result));
  return text;
}

void check(HRESULT result, const char* what) {
  if (FAILED(result)) {
    throw std::runtime_error(std::string(what) + " failed (" + hresultText(result) + ").");
  }
}

winrt::com_ptr<IWICImagingFactory2> wic() {
  winrt::com_ptr<IWICImagingFactory2> factory;
  check(CoCreateInstance(CLSID_WICImagingFactory2, nullptr, CLSCTX_INPROC_SERVER, IID_PPV_ARGS(factory.put())), "Creating the WIC factory");
  return factory;
}

/** The process's Direct2D factory: multithreaded, so any thread may use it. Kept until the process ends. */
ID2D1Factory1* d2d() {
  static ID2D1Factory1* const factory = [] {
    ID2D1Factory1* created = nullptr;
    D2D1_FACTORY_OPTIONS options{};
    check(D2D1CreateFactory(D2D1_FACTORY_TYPE_MULTI_THREADED, __uuidof(ID2D1Factory1), &options, reinterpret_cast<void**>(&created)),
          "Creating the Direct2D factory");
    return created;
  }();
  return factory;
}

uint32_t stride(uint32_t width) {
  return width * 4;
}

std::string sizeText(uint64_t width, uint64_t height) {
  return std::to_string(width) + " by " + std::to_string(height) + " pixels";
}

/** Throws unless a bitmap of `width` by `height` is within the size limits. Allocates nothing. */
void checkSize(uint64_t width, uint64_t height) {
  if (width == 0 || height == 0 || width > kMaxSide || height > kMaxSide) {
    throw std::invalid_argument("An image must be 1 to " + std::to_string(kMaxSide) + " pixels wide and high, not " + sizeText(width, height) + ".");
  }
  if (width * height > kMaxPixels) {
    throw std::invalid_argument("An image of " + sizeText(width, height) + " is larger than the " + std::to_string(kMaxPixels) + " pixels (" +
                                std::to_string(kMaxPixels * 4 / (1024 * 1024)) + " MiB of BGRA pixels) an image may have.");
  }
}

std::shared_ptr<Pixels> allocate(uint32_t width, uint32_t height) {
  checkSize(width, height);
  auto pixels = std::make_shared<Pixels>();
  pixels->width = width;
  pixels->height = height;
  pixels->data.resize(static_cast<size_t>(stride(width)) * height);
  return pixels;
}

/** Premultiplied BGRA pixels of any WIC bitmap source. */
SharedPixels copyPixels(IWICImagingFactory2& factory, IWICBitmapSource& source) {
  UINT width = 0;
  UINT height = 0;
  check(source.GetSize(&width, &height), "Reading the image size");
  auto pixels = allocate(width, height);
  WICPixelFormatGUID format{};
  check(source.GetPixelFormat(&format), "Reading the pixel format");
  winrt::com_ptr<IWICBitmapSource> converted;
  if (format == GUID_WICPixelFormat32bppPBGRA) {
    converted.copy_from(&source);
  } else {
    winrt::com_ptr<IWICFormatConverter> converter;
    check(factory.CreateFormatConverter(converter.put()), "Creating a format converter");
    check(converter->Initialize(&source, GUID_WICPixelFormat32bppPBGRA, WICBitmapDitherTypeNone, nullptr, 0, WICBitmapPaletteTypeCustom),
          "Converting the pixels");
    converted = converter.as<IWICBitmapSource>();
  }
  check(converted->CopyPixels(nullptr, stride(width), static_cast<UINT>(pixels->data.size()), pixels->data.data()), "Copying the pixels");
  return pixels;
}

/** A WIC bitmap holding a copy of `pixels`, for WIC transforms and as a Direct2D target. */
winrt::com_ptr<IWICBitmap> wicBitmap(IWICImagingFactory2& factory, const Pixels& pixels) {
  winrt::com_ptr<IWICBitmap> bitmap;
  check(factory.CreateBitmapFromMemory(pixels.width, pixels.height, GUID_WICPixelFormat32bppPBGRA, stride(pixels.width),
                                       static_cast<UINT>(pixels.data.size()), const_cast<BYTE*>(pixels.data.data()), bitmap.put()),
        "Creating a bitmap");
  return bitmap;
}

winrt::com_ptr<IWICBitmap> emptyWicBitmap(IWICImagingFactory2& factory, uint32_t width, uint32_t height) {
  checkSize(width, height);
  winrt::com_ptr<IWICBitmap> bitmap;
  check(factory.CreateBitmap(width, height, GUID_WICPixelFormat32bppPBGRA, WICBitmapCacheOnLoad, bitmap.put()), "Creating a bitmap");
  return bitmap;
}

/** A Direct2D device context drawing into `target` (software rendering). */
winrt::com_ptr<ID2D1DeviceContext5> drawingInto(IWICBitmap& target) {
  const auto properties = D2D1::RenderTargetProperties(D2D1_RENDER_TARGET_TYPE_DEFAULT,
                                                       D2D1::PixelFormat(DXGI_FORMAT_B8G8R8A8_UNORM, D2D1_ALPHA_MODE_PREMULTIPLIED), 96, 96);
  winrt::com_ptr<ID2D1RenderTarget> renderTarget;
  check(d2d()->CreateWicBitmapRenderTarget(&target, properties, renderTarget.put()), "Creating a Direct2D render target");
  auto context = renderTarget.try_as<ID2D1DeviceContext5>();
  if (context == nullptr) {
    throw std::runtime_error("This version of Windows has no Direct2D device context for drawing into bitmaps.");
  }
  return context;
}

void endDraw(ID2D1DeviceContext5& context) {
  check(context.EndDraw(), "Drawing");
}

// ------------------------------------------------------------------------------------------- Orientation
uint16_t read16(const uint8_t* at, bool littleEndian) {
  return static_cast<uint16_t>(littleEndian ? at[0] | (at[1] << 8) : (at[0] << 8) | at[1]);
}

uint32_t read32(const uint8_t* at, bool littleEndian) {
  return littleEndian ? static_cast<uint32_t>(at[0]) | (static_cast<uint32_t>(at[1]) << 8) | (static_cast<uint32_t>(at[2]) << 16) |
                            (static_cast<uint32_t>(at[3]) << 24)
                      : (static_cast<uint32_t>(at[0]) << 24) | (static_cast<uint32_t>(at[1]) << 16) | (static_cast<uint32_t>(at[2]) << 8) |
                            static_cast<uint32_t>(at[3]);
}

/**
 The Orientation tag (274, a SHORT) of the first image file directory of the TIFF structure `tiff` (`size` bytes: a
 TIFF file, or the body of a JPEG's Exif segment), in either byte order, or 1. Every offset is checked against `size`.
 */
uint16_t tiffOrientation(const uint8_t* tiff, size_t size) {
  if (size < 8) {
    return 1;
  }
  bool littleEndian = false;
  if (tiff[0] == 'I' && tiff[1] == 'I') {
    littleEndian = true;
  } else if (tiff[0] != 'M' || tiff[1] != 'M') {
    return 1;
  }
  if (read16(tiff + 2, littleEndian) != 42) {
    return 1;
  }
  const uint64_t directory = read32(tiff + 4, littleEndian);
  if (directory + 2 > size) {
    return 1;
  }
  const uint16_t entries = read16(tiff + directory, littleEndian);
  for (uint64_t index = 0; index < entries; index++) {
    const uint64_t entry = directory + 2 + index * 12;
    if (entry + 12 > size) {
      return 1;
    }
    if (read16(tiff + entry, littleEndian) != 274) {
      continue;
    }
    // Type SHORT (3), one value, kept in the entry itself.
    if (read16(tiff + entry + 2, littleEndian) != 3 || read32(tiff + entry + 4, littleEndian) != 1) {
      return 1;
    }
    const uint16_t value = read16(tiff + entry + 8, littleEndian);
    return value >= 1 && value <= 8 ? value : 1;
  }
  return 1;
}

/**
 `pixels` turned and mirrored as EXIF `orientation` (2 to 8) says, in memory: WIC's flip-rotator reads its source a
 pixel at a time, which makes a codec that delivers rows decode the image once for every column.
 */
SharedPixels oriented(const Pixels& pixels, uint16_t orientation) {
  const uint32_t width = pixels.width;
  const uint32_t height = pixels.height;
  const bool swapsAxes = orientation >= 5;
  auto result = allocate(swapsAxes ? height : width, swapsAxes ? width : height);
  const auto* from = reinterpret_cast<const uint32_t*>(pixels.data.data());
  auto* to = reinterpret_cast<uint32_t*>(result->data.data());
  // Where the pixel shown at (x, y) is in the stored image.
  const auto source = [&](uint32_t x, uint32_t y) -> size_t {
    switch (orientation) {
      case 2: return static_cast<size_t>(y) * width + (width - 1 - x);                      // mirrored
      case 3: return static_cast<size_t>(height - 1 - y) * width + (width - 1 - x);         // turned 180 degrees
      case 4: return static_cast<size_t>(height - 1 - y) * width + x;                       // flipped
      case 5: return static_cast<size_t>(x) * width + y;                                    // transposed
      case 6: return static_cast<size_t>(height - 1 - x) * width + y;                       // turned 90 degrees clockwise
      case 7: return static_cast<size_t>(height - 1 - x) * width + (width - 1 - y);         // transversed
      case 8: return static_cast<size_t>(x) * width + (width - 1 - y);                      // turned 90 degrees counterclockwise
      default: return static_cast<size_t>(y) * width + x;
    }
  };
  // In tiles, so the reads that cross rows stay in the cache.
  constexpr uint32_t kTile = 64;
  for (uint32_t tileY = 0; tileY < result->height; tileY += kTile) {
    for (uint32_t tileX = 0; tileX < result->width; tileX += kTile) {
      for (uint32_t y = tileY; y < std::min(tileY + kTile, result->height); y++) {
        for (uint32_t x = tileX; x < std::min(tileX + kTile, result->width); x++) {
          to[static_cast<size_t>(y) * result->width + x] = from[source(x, y)];
        }
      }
    }
  }
  return result;
}

/** The factor that fits `width` by `height` to `target`: below 1 when it is larger. */
double fitFactor(double width, double height, const DecodeTarget& target) {
  const double horizontal = target.width / width;
  const double vertical = target.height / height;
  return target.contain ? std::min(horizontal, vertical) : std::max(horizontal, vertical);
}

uint32_t ceilSide(double value) {
  const double rounded = std::round(value);
  // 99.9999 from floating-point noise is 100, not 101 (as upstream does for rotations).
  return static_cast<uint32_t>(std::max(1.0, std::abs(value - rounded) < 0.001 ? rounded : std::ceil(value)));
}

/** `factor`, made smaller where `width * factor` by `height * factor` would pass the size limits. */
double limitedFactor(double width, double height, double factor) {
  factor = std::min({factor, kMaxSide / width, kMaxSide / height});
  if (width * factor * height * factor > static_cast<double>(kMaxPixels)) {
    factor = std::sqrt(static_cast<double>(kMaxPixels) / (width * height));
  }
  // Rounding a side up must not pass a limit either.
  while (factor > 0 && (static_cast<uint64_t>(ceilSide(width * factor)) * ceilSide(height * factor) > kMaxPixels || ceilSide(width * factor) > kMaxSide ||
                        ceilSide(height * factor) > kMaxSide)) {
    factor *= 0.999;
  }
  return factor;
}

// ------------------------------------------------------------------------------------------- SVG
struct SvgSize {
  float width;
  float height;
  bool hasViewBox;
};

/** The document's own size: `width` and `height` when both are plain numbers, else its view box, else 300 by 150. */
SvgSize svgSize(ID2D1SvgDocument& document) {
  winrt::com_ptr<ID2D1SvgElement> root;
  document.GetRoot(root.put());
  SvgSize size{300, 150, false};
  if (root == nullptr) {
    return size;
  }
  D2D1_SVG_VIEWBOX viewBox{};
  if (root->IsAttributeSpecified(L"viewBox") &&
      SUCCEEDED(root->GetAttributeValue(L"viewBox", D2D1_SVG_ATTRIBUTE_POD_TYPE_VIEWBOX, &viewBox, sizeof(viewBox))) && viewBox.width > 0 &&
      viewBox.height > 0) {
    size = {viewBox.width, viewBox.height, true};
  }
  D2D1_SVG_LENGTH width{};
  D2D1_SVG_LENGTH height{};
  if (root->IsAttributeSpecified(L"width") && root->IsAttributeSpecified(L"height") &&
      SUCCEEDED(root->GetAttributeValue(L"width", D2D1_SVG_ATTRIBUTE_POD_TYPE_LENGTH, &width, sizeof(width))) &&
      SUCCEEDED(root->GetAttributeValue(L"height", D2D1_SVG_ATTRIBUTE_POD_TYPE_LENGTH, &height, sizeof(height))) &&
      width.units == D2D1_SVG_LENGTH_UNITS_NUMBER && height.units == D2D1_SVG_LENGTH_UNITS_NUMBER && width.value > 0 && height.value > 0) {
    size.width = width.value;
    size.height = height.value;
  }
  return size;
}

winrt::com_ptr<ID2D1SvgDocument> parseSvg(ID2D1DeviceContext5& context, const uint8_t* bytes, size_t size, D2D1_SIZE_F viewport) {
  winrt::com_ptr<IStream> stream;
  stream.attach(SHCreateMemStream(bytes, static_cast<UINT>(size)));
  if (stream == nullptr) {
    throw std::runtime_error("Out of memory reading the SVG document.");
  }
  winrt::com_ptr<ID2D1SvgDocument> document;
  const HRESULT result = context.CreateSvgDocument(stream.get(), viewport, document.put());
  if (FAILED(result)) {
    throw std::invalid_argument("The SVG document could not be read (" + hresultText(result) + ").");
  }
  return document;
}

Bitmap renderSvg(IWICImagingFactory2& factory, const uint8_t* bytes, size_t size, const std::optional<DecodeTarget>& target, double svgScale,
                 const std::function<std::shared_ptr<void>(uint64_t)>& reserve) {
  if (size > kMaxSvgBytes) {
    throw std::invalid_argument("The SVG document has " + std::to_string(size) + " bytes; at most " + std::to_string(kMaxSvgBytes) + " are read.");
  }
  // Read its size on a scratch target first: a document belongs to the context that parsed it.
  SvgSize own{};
  {
    auto scratch = emptyWicBitmap(factory, 1, 1);
    auto context = drawingInto(*scratch);
    own = svgSize(*parseSvg(*context, bytes, size, D2D1::SizeF(1, 1)));
  }
  // A document may claim any size: it renders smaller where that size would pass the limits.
  const double factor = limitedFactor(own.width, own.height, target.has_value() ? fitFactor(own.width, own.height, *target) : svgScale);
  const uint32_t width = ceilSide(own.width * factor);
  const uint32_t height = ceilSide(own.height * factor);
  // The bitmap drawn into and its copy.
  const auto reservation = reserve(static_cast<uint64_t>(width) * height * 4 * 2);
  auto bitmap = emptyWicBitmap(factory, width, height);
  auto context = drawingInto(*bitmap);
  auto document = parseSvg(*context, bytes, size, D2D1::SizeF(static_cast<float>(width), static_cast<float>(height)));
  winrt::com_ptr<ID2D1SvgElement> root;
  document->GetRoot(root.put());
  if (root != nullptr) {
    // Drawn scaled to the bitmap: the view box maps the document's own size onto the new width and height.
    if (!own.hasViewBox) {
      const D2D1_SVG_VIEWBOX viewBox{0, 0, own.width, own.height};
      root->SetAttributeValue(L"viewBox", D2D1_SVG_ATTRIBUTE_POD_TYPE_VIEWBOX, &viewBox, sizeof(viewBox));
    }
    const D2D1_SVG_LENGTH newWidth{static_cast<float>(width), D2D1_SVG_LENGTH_UNITS_NUMBER};
    const D2D1_SVG_LENGTH newHeight{static_cast<float>(height), D2D1_SVG_LENGTH_UNITS_NUMBER};
    root->SetAttributeValue(L"width", D2D1_SVG_ATTRIBUTE_POD_TYPE_LENGTH, &newWidth, sizeof(newWidth));
    root->SetAttributeValue(L"height", D2D1_SVG_ATTRIBUTE_POD_TYPE_LENGTH, &newHeight, sizeof(newHeight));
  }
  context->BeginDraw();
  context->Clear(D2D1::ColorF(0, 0, 0, 0));
  context->DrawSvgDocument(document.get());
  endDraw(*context);
  return {copyPixels(factory, *bitmap), width / static_cast<double>(own.width)};
}

} // namespace

// ------------------------------------------------------------------------------------------- Decoding
namespace {

/** The working memory decodes reserve while they run, the decodes waiting for it in turn, and the generation that abandons them. */
struct Budget {
  std::mutex mutex;
  std::condition_variable changed;
  uint64_t used = 0;
  uint64_t generation = 0;
  size_t waits = 0;
  size_t holding = 0;
  /** Decodes abandoned while they waited for memory. */
  size_t abandoned = 0;
  /** Decodes that asked for memory, whether they had to wait or not. */
  size_t asked = 0;
  /** The turns of the large decodes waiting, oldest first. */
  std::deque<uint64_t> queue;
  /** Small or UI-thread decodes waiting for room, outside the turns. */
  size_t waitingAhead = 0;
  uint64_t nextTurn = 0;
};

/** The budget once a decode (or a loader) made it; the self-test's reads do not make it. */
std::atomic<Budget*> madeBudget{nullptr};

Budget& budget() {
  static Budget* const shared = [] {
    // Every runtime teardown abandons the decodes started for it, whichever API started them (a loader, or ImageFactory).
    windows::addRuntimeTeardownHook([] { nextGeneration(); });
    auto* made = new Budget();  // never destroyed: pool threads may use it while the process exits
    madeBudget.store(made);
    return made;
  }();
  return *shared;
}

/** A decode reserving at most this goes ahead of the turns when it fits. */
constexpr uint64_t kSmallDecodeBytes = 16ull * 1024 * 1024;

/**
 `bytes` reserved from the budget until it goes out of scope. Large decodes that must wait take turns in the order they
 asked, so a stream of other large decodes cannot keep one waiting. A small decode, or one on the UI thread (a
 synchronous `ImageFactory` call, which blocks the app while it waits), goes as soon as it fits instead of queueing
 behind every large one.
 */
class Reservation {
public:
  Reservation(uint64_t bytes, uint64_t generation) : _bytes(bytes) {
    auto& shared = budget();
    std::unique_lock lock(shared.mutex);
    shared.asked++;
    const auto room = [&] { return shared.used == 0 || shared.used + bytes <= kDecodeBudgetBytes; };
    const bool ahead = bytes <= kSmallDecodeBytes || (windows::uiThreadId() != 0 && GetCurrentThreadId() == windows::uiThreadId());
    if (shared.generation == generation && ahead && !room()) {
      shared.waitingAhead++;
      shared.waits++;
      shared.changed.wait(lock, [&] { return shared.generation != generation || room(); });
      shared.waitingAhead--;
      if (shared.generation != generation) {
        shared.abandoned++;
      }
    } else if (shared.generation == generation && !ahead && (!shared.queue.empty() || !room())) {
      const uint64_t turn = shared.nextTurn++;
      shared.queue.push_back(turn);
      shared.waits++;
      shared.changed.wait(lock, [&] { return shared.generation != generation || (shared.queue.front() == turn && room()); });
      shared.queue.erase(std::find(shared.queue.begin(), shared.queue.end(), turn));
      if (shared.generation != generation) {
        shared.abandoned++;
      }
      // The next in turn may fit too.
      shared.changed.notify_all();
    }
    if (shared.generation != generation) {
      throw Abandoned();
    }
    shared.used += bytes;
    shared.holding++;
  }
  ~Reservation() {
    auto& shared = budget();
    {
      std::scoped_lock lock(shared.mutex);
      shared.used -= _bytes;
      shared.holding--;
    }
    shared.changed.notify_all();
  }
  Reservation(const Reservation&) = delete;
  Reservation& operator=(const Reservation&) = delete;

private:
  uint64_t _bytes;
};

/** The built-in WIC decoder for data that starts as `bytes` do, or nothing. */
std::optional<CLSID> builtInDecoder(const uint8_t* bytes, size_t size) {
  const auto startsWith = [&](std::initializer_list<uint8_t> prefix, size_t offset = 0) {
    return size >= offset + prefix.size() && std::equal(prefix.begin(), prefix.end(), bytes + offset);
  };
  if (startsWith({0x89, 'P', 'N', 'G', 0x0d, 0x0a, 0x1a, 0x0a})) {
    return CLSID_WICPngDecoder2;
  }
  if (startsWith({0xff, 0xd8, 0xff})) {
    return CLSID_WICJpegDecoder;
  }
  if (startsWith({'G', 'I', 'F', '8', '7', 'a'}) || startsWith({'G', 'I', 'F', '8', '9', 'a'})) {
    return CLSID_WICGifDecoder;
  }
  if (startsWith({'B', 'M'})) {
    return CLSID_WICBmpDecoder;
  }
  if (startsWith({'I', 'I', 0x2a, 0x00}) || startsWith({'M', 'M', 0x00, 0x2a})) {
    return CLSID_WICTiffDecoder;
  }
  if (startsWith({0x00, 0x00, 0x01, 0x00})) {
    return CLSID_WICIcoDecoder;
  }
  // WebP: bundled images only (see `decode`).
  if (startsWith({'R', 'I', 'F', 'F'}) && startsWith({'W', 'E', 'B', 'P'}, 8)) {
    return CLSID_WICWebpDecoder;
  }
  return std::nullopt;
}

/** The bits a pixel takes in WIC pixel format `format`, or 128 (the most any has) when Windows does not say. */
uint32_t bitsPerPixel(IWICImagingFactory2& factory, const WICPixelFormatGUID& format) {
  winrt::com_ptr<IWICComponentInfo> info;
  if (FAILED(factory.CreateComponentInfo(format, info.put())) || info == nullptr) {
    return 128;
  }
  auto pixelInfo = info.try_as<IWICPixelFormatInfo>();
  UINT bits = 0;
  if (pixelInfo == nullptr || FAILED(pixelInfo->GetBitsPerPixel(&bits)) || bits == 0) {
    return 128;
  }
  return bits;
}

std::string mebibytes(uint64_t bytes) {
  return std::to_string((bytes + 1024 * 1024 - 1) / (1024 * 1024)) + " MiB";
}

/**
 Refuses an ICO whose first image (the frame WIC decodes) is larger than an icon can be, 256 a side, read from that
 image's own header: a PNG's IHDR or a BMP's BITMAPINFOHEADER. The directory keeps a side in one byte (0 for 256), so
 it cannot say, and what WIC reports for an embedded PNG's size and pixel format is not the inner decoder's need.
 */
void checkIcoImage(const uint8_t* bytes, size_t size) {
  constexpr uint32_t kMaxIconSide = 256;
  // ICONDIR (6 bytes), then the first ICONDIRENTRY (16): its size at 8 and its offset at 12.
  if (size < 6 + 16 || read16(bytes + 4, true) == 0) {
    return;  // WIC refuses it
  }
  const uint64_t offset = read32(bytes + 6 + 12, true);
  if (offset >= size) {
    return;  // WIC refuses it
  }
  const uint8_t* image = bytes + offset;
  const uint64_t available = size - offset;
  const auto refuse = [&](const std::string& kind, uint64_t width, uint64_t height) {
    throw std::invalid_argument("The icon's first image is a " + kind + " of " + std::to_string(width) + "x" + std::to_string(height) +
                                "; an icon's images are at most " + std::to_string(kMaxIconSide) + " a side.");
  };
  static constexpr uint8_t kPng[8] = {0x89, 'P', 'N', 'G', 0x0d, 0x0a, 0x1a, 0x0a};
  if (available >= 8 && std::equal(std::begin(kPng), std::end(kPng), image)) {
    // The signature, then the IHDR chunk: length (13), type, width and height (big-endian).
    if (available < 8 + 8 + 8 || std::memcmp(image + 12, "IHDR", 4) != 0) {
      throw std::invalid_argument("The icon's first image is a PNG without a readable header.");
    }
    const uint32_t width = read32(image + 16, false);
    const uint32_t height = read32(image + 20, false);
    if (width > kMaxIconSide || height > kMaxIconSide) {
      refuse("PNG", width, height);
    }
    return;
  }
  // A BITMAPINFOHEADER (or later) without the file header; its height counts the colour and the mask rows.
  if (available >= 12 && read32(image, true) >= 12) {
    const bool core = read32(image, true) == 12;
    const uint64_t width = core ? read16(image + 4, true) : static_cast<uint64_t>(std::abs(static_cast<int64_t>(static_cast<int32_t>(read32(image + 4, true)))));
    const uint64_t rows = core ? read16(image + 6, true) : static_cast<uint64_t>(std::abs(static_cast<int64_t>(static_cast<int32_t>(read32(image + 8, true)))));
    if (width > kMaxIconSide || rows / 2 > kMaxIconSide) {
      refuse("bitmap", width, rows / 2);
    }
  }
}

} // namespace

uint64_t generation() {
  auto& shared = budget();
  std::scoped_lock lock(shared.mutex);
  return shared.generation;
}

void nextGeneration() {
  auto& shared = budget();
  {
    std::scoped_lock lock(shared.mutex);
    shared.generation++;
  }
  shared.changed.notify_all();
}

size_t budgetWaits() {
  auto* shared = madeBudget.load();
  if (shared == nullptr) {
    return 0;
  }
  std::scoped_lock lock(shared->mutex);
  return shared->waits;
}

BudgetState budgetState() {
  auto* shared = madeBudget.load();
  if (shared == nullptr) {
    return {};
  }
  std::scoped_lock lock(shared->mutex);
  return {shared->used, shared->holding, shared->queue.size() + shared->waitingAhead, shared->abandoned, shared->asked, true};
}

uint16_t exifOrientation(const uint8_t* bytes, size_t size) {
  if (size >= 4 && ((bytes[0] == 'I' && bytes[1] == 'I' && bytes[2] == 0x2a && bytes[3] == 0) || (bytes[0] == 'M' && bytes[1] == 'M' && bytes[2] == 0 && bytes[3] == 0x2a))) {
    return tiffOrientation(bytes, size);
  }
  if (size < 4 || bytes[0] != 0xff || bytes[1] != 0xd8) {
    return 1;
  }
  // The JPEG's segments up to its first scan; the first APP1 segment that holds Exif data decides.
  size_t at = 2;
  while (at + 4 <= size) {
    if (bytes[at] != 0xff) {
      at++;  // a stray byte, which decoders skip too
      continue;
    }
    const uint8_t marker = bytes[at + 1];
    if (marker == 0xff) {
      at++;  // fill byte
      continue;
    }
    if (marker == 0x01 || (marker >= 0xd0 && marker <= 0xd8)) {
      at += 2;  // markers without a length
      continue;
    }
    if (marker == 0xda || marker == 0xd9) {
      return 1;
    }
    const size_t length = (static_cast<size_t>(bytes[at + 2]) << 8) | bytes[at + 3];
    if (length < 2) {
      return 1;
    }
    if (marker == 0xe1 && length >= 8 && at + 10 <= size && std::memcmp(bytes + at + 4, "Exif\0\0", 6) == 0) {
      const size_t end = std::min(size, at + 2 + length);
      return tiffOrientation(bytes + at + 10, end - (at + 10));
    }
    at += 2 + length;
  }
  return 1;
}

bool isSvg(const uint8_t* bytes, size_t size) {
  size_t index = 0;
  if (size >= 3 && bytes[0] == 0xef && bytes[1] == 0xbb && bytes[2] == 0xbf) {
    index = 3;
  }
  while (index < size && (bytes[index] == ' ' || bytes[index] == '\t' || bytes[index] == '\r' || bytes[index] == '\n')) {
    index++;
  }
  return index < size && bytes[index] == '<';
}

Bitmap decode(const uint8_t* bytes, size_t size, const std::optional<DecodeTarget>& target, double svgScale, Origin origin, uint64_t generation) {
  if (bytes == nullptr || size == 0) {
    throw std::invalid_argument("The image data is empty.");
  }
  if (size > kMaxEncodedBytes) {
    throw std::invalid_argument("The image data has " + std::to_string(size) + " bytes; at most " + std::to_string(kMaxEncodedBytes) + " are decoded.");
  }
  ComScope com;
  auto factory = wic();
  if (isSvg(bytes, size)) {
    if (origin != Origin::BundledSvg) {
      throw std::invalid_argument("SVG documents render only from the app's bundled images; SVG data from a server, a file or memory is refused "
                                  "(as on iOS and Android, which decode only bitmaps from data).");
    }
    // An SVG of the app's own may claim any size: it renders within kMaxPixels, its memory reserved like a decode's.
    return renderSvg(*factory, bytes, size, target, svgScale,
                     [generation](uint64_t reserved) -> std::shared_ptr<void> { return std::make_shared<Reservation>(reserved, generation); });
  }
  const auto decoderClass = builtInDecoder(bytes, size);
  if (!decoderClass.has_value()) {
    throw std::invalid_argument("The data is not an image Windows can decode: expected PNG, JPEG, GIF, BMP, TIFF or ICO.");
  }
  if (*decoderClass == CLSID_WICWebpDecoder && origin == Origin::Data) {
    // WIC's WebP decoder is the Microsoft Store's WebP Image Extension (windowscodecs.dll loads it from the extension's
    // package): not part of Windows, updated apart from it, and absent on Windows Server and LTSC. Bytes from a server, a
    // file or memory do not reach it, as SVG data does not reach Direct2D's parser.
    throw std::invalid_argument("WebP decodes only from the app's bundled images: Windows' WebP decoder is the WebP Image Extension from the "
                                "Microsoft Store, which WebP data from a server, a file or memory does not reach.");
  }
  if (*decoderClass == CLSID_WICIcoDecoder) {
    checkIcoImage(bytes, size);
  }
  winrt::com_ptr<IWICStream> stream;
  check(factory->CreateStream(stream.put()), "Creating a stream");
  // The bytes outlive the decoder: this call is synchronous.
  check(stream->InitializeFromMemory(const_cast<BYTE*>(bytes), static_cast<DWORD>(size)), "Reading the image data");
  winrt::com_ptr<IWICBitmapDecoder> decoder;
  if (const HRESULT result = CoCreateInstance(*decoderClass, nullptr, CLSCTX_INPROC_SERVER, IID_PPV_ARGS(decoder.put())); FAILED(result)) {
    throw std::invalid_argument("Windows' own decoder for this image format is not available (" + hresultText(result) + ").");
  }
  if (const HRESULT result = decoder->Initialize(stream.get(), WICDecodeMetadataCacheOnDemand); FAILED(result)) {
    throw std::invalid_argument("The data is not an image Windows can decode (" + hresultText(result) + ").");
  }
  winrt::com_ptr<IWICBitmapFrameDecode> frame;
  if (const HRESULT result = decoder->GetFrame(0, frame.put()); FAILED(result)) {
    throw std::invalid_argument("The image has no frame Windows can decode (" + hresultText(result) + ").");
  }
  UINT width = 0;
  UINT height = 0;
  check(frame->GetSize(&width, &height), "Reading the image size");
  if (width == 0 || height == 0) {
    throw std::invalid_argument("The image has no pixels.");
  }
  // Refused from the header, before any pixel is decoded: a small file can claim a huge image.
  const uint64_t pixels = static_cast<uint64_t>(width) * height;
  if (width > kMaxSide || height > kMaxSide || pixels > kMaxPixels) {
    throw std::invalid_argument("The image is " + sizeText(width, height) + "; at most " + std::to_string(kMaxSide) + " a side and " +
                                std::to_string(kMaxPixels) + " pixels are decoded.");
  }
  WICPixelFormatGUID sourceFormat{};
  check(frame->GetPixelFormat(&sourceFormat), "Reading the pixel format");
  const uint64_t sourceBytes = (pixels * bitsPerPixel(*factory, sourceFormat) + 7) / 8;
  if (sourceBytes > kMaxSourceBytes) {
    throw std::invalid_argument("The image is " + sizeText(width, height) + " of " + std::to_string(bitsPerPixel(*factory, sourceFormat)) +
                                " bits each, " + mebibytes(sourceBytes) + " for the decoder; at most " + mebibytes(kMaxSourceBytes) + " are decoded.");
  }
  const uint16_t orientation = *decoderClass == CLSID_WICJpegDecoder || *decoderClass == CLSID_WICTiffDecoder ? exifOrientation(bytes, size) : 1;
  const bool swapsAxes = orientation >= 5;
  winrt::com_ptr<IWICBitmapSource> source = frame.as<IWICBitmapSource>();
  uint64_t outputPixels = pixels;
  if (target.has_value()) {
    const double factor = limitedFactor(width, height, std::min(1.0, fitFactor(swapsAxes ? height : width, swapsAxes ? width : height, *target)));
    if (factor < 1) {
      const uint32_t scaledWidth = ceilSide(width * factor);
      const uint32_t scaledHeight = ceilSide(height * factor);
      winrt::com_ptr<IWICBitmapScaler> scaler;
      check(factory->CreateBitmapScaler(scaler.put()), "Creating a scaler");
      check(scaler->Initialize(source.get(), scaledWidth, scaledHeight, WICBitmapInterpolationModeHighQualityCubic), "Scaling the image");
      source = scaler.as<IWICBitmapSource>();
      outputPixels = static_cast<uint64_t>(scaledWidth) * scaledHeight;
    }
  }
  // What the decode may hold while it runs: the source pixels (a JPEG decoder may keep a 16-bit coefficient for every
  // sample until its last scan: a progressive one does, and so does a baseline one with a scan per component), the BGRA
  // output, and a turned copy of it.
  const bool jpeg = *decoderClass == CLSID_WICJpegDecoder;
  const uint64_t working = sourceBytes * (jpeg ? 2 : 1) + outputPixels * 4 * (orientation != 1 ? 2 : 1);
  Reservation reservation(working, generation);
  SharedPixels decoded;
  try {
    decoded = copyPixels(*factory, *source);
  } catch (const std::runtime_error& error) {
    // A truncated or corrupt file fails here, when its pixels are read.
    throw std::invalid_argument(std::string("The image data could not be decoded: ") + error.what());
  }
  return {orientation == 1 ? decoded : oriented(*decoded, orientation), 1};
}

Bitmap fitted(const Bitmap& bitmap, const DecodeTarget& target) {
  const double factor = limitedFactor(bitmap.pixels->width, bitmap.pixels->height, fitFactor(bitmap.pixels->width, bitmap.pixels->height, target));
  if (factor >= 1) {
    return bitmap;
  }
  return {scaled(*bitmap.pixels, ceilSide(bitmap.pixels->width * factor), ceilSide(bitmap.pixels->height * factor)), bitmap.scale * factor};
}

// ------------------------------------------------------------------------------------------- Encoding
double checkedQuality(const std::optional<double>& quality) {
  const double value = quality.value_or(100);
  if (!std::isfinite(value) || value < 0 || value > 100) {
    throw std::invalid_argument("Invalid quality " + std::to_string(value) + ": expected a number from 0 to 100.");
  }
  return std::round(value);
}

std::vector<uint8_t> encode(const Pixels& pixels, ImageFormat format, double quality) {
  ComScope com;
  auto factory = wic();
  const GUID container = format == ImageFormat::PNG ? GUID_ContainerFormatPng : format == ImageFormat::JPG ? GUID_ContainerFormatJpeg : GUID_ContainerFormatHeif;
  winrt::com_ptr<IStream> stream;
  check(CreateStreamOnHGlobal(nullptr, TRUE, stream.put()), "Creating a stream");
  winrt::com_ptr<IWICBitmapEncoder> encoder;
  if (const HRESULT result = factory->CreateEncoder(container, nullptr, encoder.put()); FAILED(result)) {
    if (format == ImageFormat::HEIC) {
      throw std::runtime_error("Windows has no HEIC encoder here: it needs the HEIF and HEVC Video Extensions from the Microsoft Store (" +
                               hresultText(result) + ").");
    }
    check(result, "Creating the encoder");
  }
  check(encoder->Initialize(stream.get(), WICBitmapEncoderNoCache), "Starting the encoder");
  winrt::com_ptr<IWICBitmapFrameEncode> frame;
  winrt::com_ptr<IPropertyBag2> options;
  check(encoder->CreateNewFrame(frame.put(), options.put()), "Adding a frame");
  if (format != ImageFormat::PNG && options != nullptr) {
    PROPBAG2 option{};
    option.pstrName = const_cast<LPOLESTR>(L"ImageQuality");
    VARIANT value;
    VariantInit(&value);
    value.vt = VT_R4;
    value.fltVal = static_cast<float>(quality / 100);
    check(options->Write(1, &option, &value), "Setting the quality");
  }
  check(frame->Initialize(options.get()), "Starting the frame");
  check(frame->SetSize(pixels.width, pixels.height), "Setting the size");
  // PNG keeps straight (not premultiplied) alpha; JPEG has none, so transparent pixels come out black.
  WICPixelFormatGUID pixelFormat = format == ImageFormat::JPG ? GUID_WICPixelFormat24bppBGR : GUID_WICPixelFormat32bppBGRA;
  check(frame->SetPixelFormat(&pixelFormat), "Setting the pixel format");
  auto bitmap = wicBitmap(*factory, pixels);
  winrt::com_ptr<IWICFormatConverter> converter;
  check(factory->CreateFormatConverter(converter.put()), "Creating a format converter");
  check(converter->Initialize(bitmap.get(), pixelFormat, WICBitmapDitherTypeNone, nullptr, 0, WICBitmapPaletteTypeCustom), "Converting the pixels");
  check(frame->WriteSource(converter.get(), nullptr), "Encoding the pixels");
  check(frame->Commit(), "Finishing the frame");
  check(encoder->Commit(), "Finishing the image");
  STATSTG stat{};
  check(stream->Stat(&stat, STATFLAG_NONAME), "Measuring the image");
  std::vector<uint8_t> bytes(static_cast<size_t>(stat.cbSize.QuadPart));
  check(stream->Seek({}, STREAM_SEEK_SET, nullptr), "Reading the image");
  ULONG read = 0;
  check(stream->Read(bytes.data(), static_cast<ULONG>(bytes.size()), &read), "Reading the image");
  bytes.resize(read);
  return bytes;
}

// ------------------------------------------------------------------------------------------- Transforms
SharedPixels blank(uint32_t width, uint32_t height, bool alpha, double red, double green, double blue, double opacity) {
  auto pixels = allocate(width, height);
  const auto channel = [](double value) { return std::clamp(value, 0.0, 1.0); };
  const double a = alpha ? channel(opacity) : 1.0;
  const std::array<uint8_t, 4> pixel{static_cast<uint8_t>(std::lround(channel(blue) * a * 255)), static_cast<uint8_t>(std::lround(channel(green) * a * 255)),
                                     static_cast<uint8_t>(std::lround(channel(red) * a * 255)), static_cast<uint8_t>(std::lround(a * 255))};
  for (size_t index = 0; index < pixels->data.size(); index += 4) {
    std::copy(pixel.begin(), pixel.end(), pixels->data.begin() + static_cast<ptrdiff_t>(index));
  }
  return pixels;
}

SharedPixels drawn(uint32_t width, uint32_t height, const std::function<void(ID2D1DeviceContext5&)>& draw) {
  ComScope com;
  auto factory = wic();
  auto target = emptyWicBitmap(*factory, width, height);
  auto context = drawingInto(*target);
  context->BeginDraw();
  context->Clear(D2D1::ColorF(0, 0, 0, 0));
  draw(*context);
  endDraw(*context);
  return copyPixels(*factory, *target);
}

SharedPixels scaled(const Pixels& pixels, uint32_t width, uint32_t height) {
  checkSize(width, height);
  ComScope com;
  auto factory = wic();
  auto bitmap = wicBitmap(*factory, pixels);
  winrt::com_ptr<IWICBitmapScaler> scaler;
  check(factory->CreateBitmapScaler(scaler.put()), "Creating a scaler");
  check(scaler->Initialize(bitmap.get(), width, height, WICBitmapInterpolationModeHighQualityCubic), "Scaling the image");
  return copyPixels(*factory, *scaler);
}

SharedPixels rotated(const Pixels& pixels, double degrees) {
  if (!std::isfinite(degrees)) {
    throw std::invalid_argument("Invalid rotation " + std::to_string(degrees) + ": expected a finite number of degrees.");
  }
  const double radians = degrees * 3.14159265358979323846 / 180;
  const double width = std::abs(pixels.width * std::cos(radians)) + std::abs(pixels.height * std::sin(radians));
  const double height = std::abs(pixels.width * std::sin(radians)) + std::abs(pixels.height * std::cos(radians));
  ComScope com;
  auto factory = wic();
  auto source = wicBitmap(*factory, pixels);
  auto target = emptyWicBitmap(*factory, ceilSide(width), ceilSide(height));
  UINT targetWidth = 0;
  UINT targetHeight = 0;
  target->GetSize(&targetWidth, &targetHeight);
  auto context = drawingInto(*target);
  winrt::com_ptr<ID2D1Bitmap> bitmap;
  check(context->CreateBitmapFromWicBitmap(source.get(), bitmap.put()), "Preparing the image");
  context->BeginDraw();
  context->Clear(D2D1::ColorF(0, 0, 0, 0));
  // Around the centre: clockwise in a y-down space, as upstream rotates.
  context->SetTransform(D2D1::Matrix3x2F::Translation(-(pixels.width / 2.0f), -(pixels.height / 2.0f)) *
                        D2D1::Matrix3x2F::Rotation(static_cast<float>(degrees)) * D2D1::Matrix3x2F::Translation(targetWidth / 2.0f, targetHeight / 2.0f));
  context->DrawBitmap(bitmap.get(), D2D1::RectF(0, 0, static_cast<float>(pixels.width), static_cast<float>(pixels.height)), 1,
                      D2D1_INTERPOLATION_MODE_HIGH_QUALITY_CUBIC);
  endDraw(*context);
  return copyPixels(*factory, *target);
}

SharedPixels cropped(const Pixels& pixels, uint32_t left, uint32_t top, uint32_t right, uint32_t bottom) {
  right = std::min(right, pixels.width);
  bottom = std::min(bottom, pixels.height);
  if (left >= right || top >= bottom) {
    throw std::invalid_argument("The crop rectangle is outside the image.");
  }
  auto result = allocate(right - left, bottom - top);
  for (uint32_t row = 0; row < result->height; row++) {
    const auto* from = pixels.data.data() + static_cast<size_t>(top + row) * stride(pixels.width) + static_cast<size_t>(left) * 4;
    std::copy(from, from + stride(result->width), result->data.data() + static_cast<size_t>(row) * stride(result->width));
  }
  return result;
}

SharedPixels mirrored(const Pixels& pixels) {
  auto result = allocate(pixels.width, pixels.height);
  for (uint32_t row = 0; row < pixels.height; row++) {
    const auto* from = pixels.data.data() + static_cast<size_t>(row) * stride(pixels.width);
    auto* to = result->data.data() + static_cast<size_t>(row) * stride(pixels.width);
    for (uint32_t column = 0; column < pixels.width; column++) {
      std::copy(from + static_cast<size_t>(column) * 4, from + static_cast<size_t>(column) * 4 + 4, to + static_cast<size_t>(pixels.width - 1 - column) * 4);
    }
  }
  return result;
}

SharedPixels composited(const Pixels& base, const Pixels& top, double x, double y, double width, double height) {
  if (!std::isfinite(x) || !std::isfinite(y) || !std::isfinite(width) || !std::isfinite(height) || width <= 0 || height <= 0) {
    throw std::invalid_argument("Invalid rectangle: expected finite numbers and a positive width and height.");
  }
  ComScope com;
  auto factory = wic();
  auto target = wicBitmap(*factory, base);
  auto source = wicBitmap(*factory, top);
  auto context = drawingInto(*target);
  winrt::com_ptr<ID2D1Bitmap> bitmap;
  check(context->CreateBitmapFromWicBitmap(source.get(), bitmap.put()), "Preparing the image");
  context->BeginDraw();
  context->DrawBitmap(bitmap.get(), D2D1::RectF(static_cast<float>(x), static_cast<float>(y), static_cast<float>(x + width), static_cast<float>(y + height)), 1,
                      D2D1_INTERPOLATION_MODE_HIGH_QUALITY_CUBIC);
  endDraw(*context);
  return copyPixels(*factory, *target);
}

SharedPixels tinted(const Pixels& pixels, uint32_t rgba) {
  const double red = ((rgba >> 24) & 0xff) / 255.0;
  const double green = ((rgba >> 16) & 0xff) / 255.0;
  const double blue = ((rgba >> 8) & 0xff) / 255.0;
  const double alpha = (rgba & 0xff) / 255.0;
  auto result = allocate(pixels.width, pixels.height);
  for (size_t index = 0; index < pixels.data.size(); index += 4) {
    const double a = pixels.data[index + 3] / 255.0 * alpha;
    result->data[index] = static_cast<uint8_t>(std::lround(blue * a * 255));
    result->data[index + 1] = static_cast<uint8_t>(std::lround(green * a * 255));
    result->data[index + 2] = static_cast<uint8_t>(std::lround(red * a * 255));
    result->data[index + 3] = static_cast<uint8_t>(std::lround(a * 255));
  }
  return result;
}

SharedPixels fromRaw(const uint8_t* bytes, size_t size, double width, double height, PixelFormat format) {
  if (!std::isfinite(width) || !std::isfinite(height) || width < 1 || height < 1 || width != std::floor(width) || height != std::floor(height) ||
      width > kMaxSide || height > kMaxSide) {
    throw std::invalid_argument("Invalid raw pixel size " + std::to_string(width) + " by " + std::to_string(height) + ": expected whole numbers from 1 to " +
                                std::to_string(kMaxSide) + ".");
  }
  // Where each channel is in a pixel, and its size: B, G, R, A (-1: none, opaque).
  struct Layout {
    int b, g, r, a, size;
  };
  Layout layout{};
  switch (format) {
    case PixelFormat::BGRA: layout = {0, 1, 2, 3, 4}; break;
    case PixelFormat::RGBA: layout = {2, 1, 0, 3, 4}; break;
    case PixelFormat::ARGB: layout = {3, 2, 1, 0, 4}; break;
    case PixelFormat::ABGR: layout = {1, 2, 3, 0, 4}; break;
    case PixelFormat::BGRX: layout = {0, 1, 2, -1, 4}; break;
    case PixelFormat::RGBX: layout = {2, 1, 0, -1, 4}; break;
    case PixelFormat::XRGB: layout = {3, 2, 1, -1, 4}; break;
    case PixelFormat::XBGR: layout = {1, 2, 3, -1, 4}; break;
    case PixelFormat::RGB: layout = {2, 1, 0, -1, 3}; break;
    case PixelFormat::BGR: layout = {0, 1, 2, -1, 3}; break;
    case PixelFormat::UNKNOWN:
      throw std::invalid_argument("Raw pixel data in an unknown pixel format cannot be read.");
  }
  const auto pixelWidth = static_cast<uint32_t>(width);
  const auto pixelHeight = static_cast<uint32_t>(height);
  checkSize(pixelWidth, pixelHeight);
  // The buffer is checked before anything is allocated.
  const size_t count = static_cast<size_t>(pixelWidth) * pixelHeight;
  if (bytes == nullptr || size < count * layout.size) {
    throw std::invalid_argument("The raw pixel buffer has " + std::to_string(size) + " bytes; " + std::to_string(pixelWidth) + " by " +
                                std::to_string(pixelHeight) + " pixels need " + std::to_string(count * layout.size) + ".");
  }
  auto pixels = allocate(pixelWidth, pixelHeight);
  for (size_t index = 0; index < count; index++) {
    const uint8_t* from = bytes + index * layout.size;
    uint8_t* to = pixels->data.data() + index * 4;
    to[0] = from[layout.b];
    to[1] = from[layout.g];
    to[2] = from[layout.r];
    to[3] = layout.a < 0 ? 255 : from[layout.a];
  }
  return pixels;
}

// ------------------------------------------------------------------------------------------- Files
namespace {

std::filesystem::path executableDirectory() {
  std::wstring path(MAX_PATH, L'\0');
  for (;;) {
    const DWORD length = GetModuleFileNameW(nullptr, path.data(), static_cast<DWORD>(path.size()));
    if (length < path.size()) {
      path.resize(length);
      break;
    }
    path.resize(path.size() * 2);
  }
  return std::filesystem::path(path).parent_path();
}

struct Handle {
  HANDLE value = INVALID_HANDLE_VALUE;
  explicit Handle(HANDLE handle) : value(handle) {}
  ~Handle() {
    if (value != INVALID_HANDLE_VALUE) {
      CloseHandle(value);
    }
  }
  Handle(const Handle&) = delete;
  Handle& operator=(const Handle&) = delete;
  bool valid() const {
    return value != INVALID_HANDLE_VALUE;
  }
};

/** The final path of an open file or folder (links and junctions resolved), without the `\\?\` prefix. */
std::wstring finalPath(HANDLE handle) {
  std::wstring path(MAX_PATH, L'\0');
  for (;;) {
    const DWORD length = GetFinalPathNameByHandleW(handle, path.data(), static_cast<DWORD>(path.size()), FILE_NAME_NORMALIZED | VOLUME_NAME_DOS);
    if (length == 0) {
      throw std::runtime_error("Cannot resolve a path (error " + std::to_string(GetLastError()) + ").");
    }
    if (length < path.size()) {
      path.resize(length);
      break;
    }
    path.resize(length + 1);
  }
  if (path.rfind(LR"(\\?\UNC\)", 0) == 0) {
    return LR"(\\)" + path.substr(8);
  }
  if (path.rfind(LR"(\\?\)", 0) == 0) {
    return path.substr(4);
  }
  return path;
}

std::wstring finalFolderPath(const std::filesystem::path& folder) {
  Handle handle(CreateFileW(folder.c_str(), FILE_READ_ATTRIBUTES, FILE_SHARE_READ | FILE_SHARE_WRITE | FILE_SHARE_DELETE, nullptr, OPEN_EXISTING,
                            FILE_FLAG_BACKUP_SEMANTICS, nullptr));
  if (!handle.valid()) {
    throw std::runtime_error("Cannot open the folder " + folder.string() + " (error " + std::to_string(GetLastError()) + ").");
  }
  return finalPath(handle.value);
}

/** Whether `path` is `folder` or inside it, comparing case-insensitively as NTFS does. */
bool isInside(const std::wstring& path, std::wstring folder) {
  if (!folder.empty() && folder.back() != L'\\') {
    folder += L'\\';
  }
  const std::wstring candidate = path.back() == L'\\' ? path : path + L'\\';
  return candidate.size() >= folder.size() &&
         CompareStringOrdinal(candidate.c_str(), static_cast<int>(folder.size()), folder.c_str(), static_cast<int>(folder.size()), TRUE) == CSTR_EQUAL;
}

std::vector<std::filesystem::path> allowedFolders() {
  return {executableDirectory(), temporaryDirectory()};
}

/** The user's temporary folder (`GetTempPath2W`) and the three folders of the app's own in it. */
struct TemporaryLayout {
  std::filesystem::path base;
  std::array<std::wstring, 3> folders;
};

const TemporaryLayout& temporaryLayout() {
  static const TemporaryLayout layout = [] {
    wchar_t buffer[MAX_PATH + 1];
    // GetTempPath2W (Windows 11, and Windows 10 with its 2022 updates) gives SYSTEM processes their own folder; older
    // systems have only GetTempPathW.
    using GetTempPath2 = DWORD(WINAPI*)(DWORD, LPWSTR);
    static const auto getTempPath2 = reinterpret_cast<GetTempPath2>(GetProcAddress(GetModuleHandleW(L"kernel32.dll"), "GetTempPath2W"));
    const DWORD length = getTempPath2 != nullptr ? getTempPath2(MAX_PATH + 1, buffer) : GetTempPathW(MAX_PATH + 1, buffer);
    std::wstring executable(MAX_PATH, L'\0');
    for (;;) {
      const DWORD written = GetModuleFileNameW(nullptr, executable.data(), static_cast<DWORD>(executable.size()));
      if (written < executable.size()) {
        executable.resize(written);
        break;
      }
      executable.resize(executable.size() * 2);
    }
    // Two apps whose executables have the same name do not share a folder: its name has a hash of the full path.
    uint32_t hash = 2166136261u;
    for (const wchar_t character : executable) {
      hash = (hash ^ static_cast<uint32_t>(std::towlower(character))) * 16777619u;
    }
    wchar_t suffix[16];
    std::swprintf(suffix, std::size(suffix), L"-%08x", hash);
    const std::filesystem::path base = length == 0 || length > MAX_PATH ? executableDirectory() : std::filesystem::path(std::wstring(buffer, length));
    return TemporaryLayout{base, {L"NitroUI", std::filesystem::path(executable).stem().native() + suffix, L"images"}};
  }();
  return layout;
}

/** Whether `folder` is a folder itself, not a link or junction to one (or to anything else). */
bool isPlainFolder(const std::filesystem::path& folder) {
  Handle handle(CreateFileW(folder.c_str(), FILE_READ_ATTRIBUTES, FILE_SHARE_READ | FILE_SHARE_WRITE | FILE_SHARE_DELETE, nullptr, OPEN_EXISTING,
                            FILE_FLAG_BACKUP_SEMANTICS | FILE_FLAG_OPEN_REPARSE_POINT, nullptr));
  BY_HANDLE_FILE_INFORMATION information{};
  return handle.valid() && GetFileInformationByHandle(handle.value, &information) && (information.dwFileAttributes & FILE_ATTRIBUTE_DIRECTORY) != 0 &&
         (information.dwFileAttributes & FILE_ATTRIBUTE_REPARSE_POINT) == 0;
}

/**
 The final path of the app's temporary folder, when its three folders are plain folders in the user's temporary folder
 (whose own final path is taken as it is); nothing when it does not exist or a link or junction is on the way, so that
 one planted there cannot send the app's reads and writes elsewhere.
 */
std::optional<std::wstring> trustedTemporaryFinalPath() {
  const auto& layout = temporaryLayout();
  std::error_code error;
  if (!std::filesystem::is_directory(layout.base, error)) {
    return std::nullopt;
  }
  std::wstring expected = finalFolderPath(layout.base);
  std::filesystem::path folder = layout.base;
  for (const auto& name : layout.folders) {
    folder /= name;
    if (!isPlainFolder(folder)) {
      return std::nullopt;
    }
    if (expected.empty() || expected.back() != L'\\') {
      expected += L'\\';
    }
    expected += name;
  }
  const std::wstring actual = finalFolderPath(folder);
  if (actual.size() != expected.size() ||
      CompareStringOrdinal(actual.c_str(), static_cast<int>(actual.size()), expected.c_str(), static_cast<int>(expected.size()), TRUE) != CSTR_EQUAL) {
    return std::nullopt;
  }
  return actual;
}

} // namespace

bool isDeviceName(std::wstring component) {
  // `CON`, `NUL.txt`, `COM1 .png`: Windows opens the device whatever the extension.
  component = component.substr(0, component.find(L'.'));
  while (!component.empty() && component.back() == L' ') {
    component.pop_back();
  }
  std::transform(component.begin(), component.end(), component.begin(), [](wchar_t character) { return static_cast<wchar_t>(std::towupper(character)); });
  static const std::array<const wchar_t*, 6> names{L"CON", L"PRN", L"AUX", L"NUL", L"CONIN$", L"CONOUT$"};
  if (std::find_if(names.begin(), names.end(), [&](const wchar_t* name) { return component == name; }) != names.end()) {
    return true;
  }
  if (component.size() == 4 && (component.rfind(L"COM", 0) == 0 || component.rfind(L"LPT", 0) == 0)) {
    const wchar_t digit = component[3];
    return (digit >= L'0' && digit <= L'9') || digit == L'¹' || digit == L'²' || digit == L'³';
  }
  return false;
}

namespace {

std::invalid_argument refused(const std::string& path, const std::string& reason) {
  return std::invalid_argument("The image path \"" + path + "\" is refused: " + reason);
}

/**
 `path` as an absolute, normalized path inside an allowed folder, checked by its text only (no file is opened). Returns
 the folder it is inside too.
 */
std::pair<std::filesystem::path, std::filesystem::path> lexicalPath(const std::string& path) {
  if (path.empty()) {
    throw refused(path, "it is empty.");
  }
  if (path.find('\0') != std::string::npos) {
    throw refused(path, "it has a NUL character.");
  }
  std::wstring text = winrt::to_hstring(path).c_str();
  std::replace(text.begin(), text.end(), L'/', L'\\');
  if (text.size() >= 5 && CompareStringOrdinal(text.c_str(), 5, L"file:", 5, TRUE) == CSTR_EQUAL) {
    throw refused(path, "pass a file path, not a file:// URL.");
  }
  if (text.rfind(LR"(\\)", 0) == 0) {
    throw refused(path, "device, UNC and network paths are not image files of this app.");
  }
  const bool drive = text.size() >= 2 && std::iswalpha(text[0]) && text[1] == L':';
  if (drive && (text.size() == 2 || text[2] != L'\\')) {
    throw refused(path, "a drive-relative path (C:name) depends on the drive's current folder.");
  }
  if (text.find(L':', drive ? 2 : 0) != std::wstring::npos) {
    throw refused(path, "a colon names an alternate data stream.");
  }
  if (text.front() == L'\\' && !drive) {
    throw refused(path, "a path from the root of the current drive depends on that drive.");
  }
  for (const auto& component : std::filesystem::path(text)) {
    const std::wstring name = component.native();
    if (name == L"\\" || name.empty() || (drive && name.size() == 2 && name[1] == L':')) {
      continue;
    }
    if (isDeviceName(name)) {
      throw refused(path, "\"" + component.string() + "\" names a device.");
    }
    if (name != L"." && name != L".." && (name.back() == L'.' || name.back() == L' ')) {
      throw refused(path, "a name ending in a dot or space names another file.");
    }
  }
  const auto absolute = (drive ? std::filesystem::path(text) : executableDirectory() / text).lexically_normal();
  for (const auto& folder : allowedFolders()) {
    if (isInside(absolute.native(), folder.lexically_normal().native())) {
      return {absolute, folder};
    }
  }
  throw refused(path, "image files must be inside the app's folder or its temporary folder (" + temporaryDirectory().string() + ").");
}

/**
 Whether the final path of `handle` is inside one of the allowed folders: the app's folder by its final path (an app
 may be installed behind a link), the temporary folder only while no link is on its way (`trustedTemporaryFinalPath`).
 */
bool finalPathAllowed(HANDLE handle, bool temporaryAllowed = true) {
  const std::wstring path = finalPath(handle);
  std::error_code error;
  if (std::filesystem::is_directory(executableDirectory(), error) && isInside(path, finalFolderPath(executableDirectory()))) {
    return true;
  }
  if (!temporaryAllowed) {
    return false;
  }
  const auto temporary = trustedTemporaryFinalPath();
  return temporary.has_value() && isInside(path, *temporary);
}

/**
 Makes the app's temporary folder, one folder at a time from the user's temporary folder, refusing to go on through a
 link or junction (none is followed to make a folder elsewhere).
 */
void makeTemporaryDirectory(const std::string& path) {
  const auto& layout = temporaryLayout();
  std::filesystem::path folder = layout.base;
  for (const auto& name : layout.folders) {
    folder /= name;
    if (!CreateDirectoryW(folder.c_str(), nullptr) && GetLastError() != ERROR_ALREADY_EXISTS) {
      throw std::runtime_error("Cannot create the folder for \"" + path + "\" (error " + std::to_string(GetLastError()) + ").");
    }
    if (!isPlainFolder(folder)) {
      throw refused(path, "the app's temporary folder leads elsewhere through a link or junction.");
    }
  }
}

} // namespace

std::filesystem::path appDirectory() {
  return executableDirectory();
}

std::filesystem::path temporaryDirectory() {
  static const std::filesystem::path folder = [] {
    const auto& layout = temporaryLayout();
    return layout.base / layout.folders[0] / layout.folders[1] / layout.folders[2];
  }();
  return folder;
}

std::vector<uint8_t> readFile(const std::string& path, Folders folders) {
  const auto [absolute, folder] = lexicalPath(path);
  Handle file(CreateFileW(absolute.c_str(), GENERIC_READ, FILE_SHARE_READ, nullptr, OPEN_EXISTING, FILE_ATTRIBUTE_NORMAL, nullptr));
  if (!file.valid()) {
    const DWORD error = GetLastError();
    throw std::invalid_argument("Cannot open the image file \"" + path + "\" (error " + std::to_string(error) + ").");
  }
  if (!finalPathAllowed(file.value, folders == Folders::AppAndTemporary)) {
    throw refused(path, folders == Folders::AppAndTemporary ? "it leads outside the app's folders through a link or junction."
                                                             : "it leads outside the app's own folder through a link or junction.");
  }
  if (GetFileType(file.value) != FILE_TYPE_DISK) {
    throw refused(path, "it is not a file on a disk.");
  }
  LARGE_INTEGER size{};
  if (!GetFileSizeEx(file.value, &size)) {
    throw std::runtime_error("Cannot read the size of the image file \"" + path + "\" (error " + std::to_string(GetLastError()) + ").");
  }
  if (static_cast<uint64_t>(size.QuadPart) > kMaxEncodedBytes) {
    throw std::invalid_argument("The image file \"" + path + "\" has " + std::to_string(size.QuadPart) + " bytes; at most " +
                                std::to_string(kMaxEncodedBytes) + " are read.");
  }
  std::vector<uint8_t> bytes(static_cast<size_t>(size.QuadPart));
  DWORD read = 0;
  if (!bytes.empty() && (!ReadFile(file.value, bytes.data(), static_cast<DWORD>(bytes.size()), &read, nullptr) || read != bytes.size())) {
    throw std::runtime_error("Cannot read the image file \"" + path + "\" (error " + std::to_string(GetLastError()) + ").");
  }
  return bytes;
}

void writeFile(const std::string& path, const std::vector<uint8_t>& bytes) {
  const auto [absolute, folder] = lexicalPath(path);
  // The app's own folder is read-only to images, as an iOS app's bundle is: a save must not replace the app's files.
  if (!isInside(absolute.native(), temporaryDirectory().lexically_normal().native())) {
    throw refused(path, "images are saved only in the app's temporary folder (" + temporaryDirectory().string() + "), not in its own folder.");
  }
  if (absolute.filename().empty() || isInside(folder.lexically_normal().native(), absolute.native())) {
    throw refused(path, "it names a folder, not a file.");
  }
  // The folders on the way, from the user's temporary folder down, each checked before anything is made inside it: one
  // that is a link or junction to elsewhere must not get a new folder made through it.
  makeTemporaryDirectory(path);
  std::filesystem::path folderSoFar = folder.lexically_normal();
  const auto relative = absolute.parent_path().lexically_relative(folderSoFar);
  auto checkFolder = [&](const std::filesystem::path& candidate) {
    Handle handle(CreateFileW(candidate.c_str(), FILE_READ_ATTRIBUTES, FILE_SHARE_READ | FILE_SHARE_WRITE | FILE_SHARE_DELETE, nullptr, OPEN_EXISTING,
                              FILE_FLAG_BACKUP_SEMANTICS, nullptr));
    if (!handle.valid() || !finalPathAllowed(handle.value)) {
      throw refused(path, "its folder leads outside the app's folders through a link or junction.");
    }
  };
  checkFolder(folderSoFar);
  for (const auto& component : relative) {
    if (component.empty() || component == L".") {
      continue;
    }
    folderSoFar /= component;
    if (!CreateDirectoryW(folderSoFar.c_str(), nullptr) && GetLastError() != ERROR_ALREADY_EXISTS) {
      throw std::runtime_error("Cannot create the folder for \"" + path + "\" (error " + std::to_string(GetLastError()) + ").");
    }
    checkFolder(folderSoFar);
  }
  // Opened without truncating it (and without following a link at its name), then checked by the handle: only a file
  // whose final path is inside the folders is emptied and written. One this call made elsewhere (a folder swapped for a
  // junction after its check) is deleted again.
  Handle file(CreateFileW(absolute.c_str(), GENERIC_WRITE | DELETE, 0, nullptr, OPEN_ALWAYS, FILE_ATTRIBUTE_NORMAL | FILE_FLAG_OPEN_REPARSE_POINT, nullptr));
  if (!file.valid()) {
    const DWORD code = GetLastError();
    if (code == ERROR_ACCESS_DENIED && (GetFileAttributesW(absolute.c_str()) & FILE_ATTRIBUTE_DIRECTORY) != 0 &&
        GetFileAttributesW(absolute.c_str()) != INVALID_FILE_ATTRIBUTES) {
      throw refused(path, "it is a folder.");
    }
    throw std::runtime_error("Cannot write the image file \"" + path + "\" (error " + std::to_string(code) + ").");
  }
  // A file this call made is deleted again on any failure from here on (a refusal, a check that throws, a failed write),
  // through its handle before the handle closes.
  struct DeleteOnFailure {
    HANDLE file;
    bool armed;
    ~DeleteOnFailure() {
      if (armed) {
        FILE_DISPOSITION_INFO disposition{TRUE};
        SetFileInformationByHandle(file, FileDispositionInfo, &disposition, sizeof(disposition));
      }
    }
  } deleteOnFailure{file.value, GetLastError() != ERROR_ALREADY_EXISTS};
  BY_HANDLE_FILE_INFORMATION information{};
  const bool plainFile = GetFileInformationByHandle(file.value, &information) &&
                         (information.dwFileAttributes & (FILE_ATTRIBUTE_REPARSE_POINT | FILE_ATTRIBUTE_DIRECTORY)) == 0;
  const bool allowed = plainFile && finalPathAllowed(file.value);
  if (!allowed) {
    throw refused(path, !plainFile ? "it is a link or junction." : "it leads outside the app's folders through a link or junction.");
  }
  LARGE_INTEGER start{};
  if (!SetFilePointerEx(file.value, start, nullptr, FILE_BEGIN) || !SetEndOfFile(file.value)) {
    throw std::runtime_error("Cannot write the image file \"" + path + "\" (error " + std::to_string(GetLastError()) + ").");
  }
  DWORD written = 0;
  if (!bytes.empty() && (!WriteFile(file.value, bytes.data(), static_cast<DWORD>(bytes.size()), &written, nullptr) || written != bytes.size())) {
    throw std::runtime_error("Cannot write the image file \"" + path + "\" (error " + std::to_string(GetLastError()) + ").");
  }
  deleteOnFailure.armed = false;
}

} // namespace margelo::nitro::renderer::images
