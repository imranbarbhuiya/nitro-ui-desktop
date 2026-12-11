#include "NativeElement.hpp"
#include <NitroModules/GlobalErrorHandler.hpp>
#include <NitroUIRenderer/HybridImageLoader.hpp>
#include <NitroUIRenderer/HybridImageView.hpp>
#include <filesystem>
#include <fstream>
#include <stdexcept>

namespace margelo::nitro::renderer {

namespace media = mux::Media;
namespace streams = winrt::Windows::Storage::Streams;

namespace {

std::filesystem::path assetsDirectory() {
  std::wstring path(MAX_PATH, L'\0');
  for (;;) {
    const DWORD length = GetModuleFileNameW(nullptr, path.data(), static_cast<DWORD>(path.size()));
    if (length < path.size()) {
      path.resize(length);
      break;
    }
    path.resize(path.size() * 2);
  }
  return std::filesystem::path(path).parent_path() / L"assets";
}

std::vector<uint8_t> readFile(const std::filesystem::path& path) {
  std::ifstream file(path, std::ios::binary);
  if (!file) {
    throw std::runtime_error("Cannot read " + path.string());
  }
  return std::vector<uint8_t>(std::istreambuf_iterator<char>(file), std::istreambuf_iterator<char>());
}

/** Whether encoded bytes are an SVG document rather than a bitmap. */
bool isSvg(const std::vector<uint8_t>& bytes) {
  size_t index = 0;
  if (bytes.size() >= 3 && bytes[0] == 0xef && bytes[1] == 0xbb && bytes[2] == 0xbf) {
    index = 3;
  }
  while (index < bytes.size() && std::isspace(bytes[index])) {
    index++;
  }
  return index < bytes.size() && bytes[index] == '<';
}

media::Stretch stretchFor(std::optional<ResizeMode> mode) {
  switch (mode.value_or(ResizeMode::COVER)) {
    case ResizeMode::COVER:
      return media::Stretch::UniformToFill;
    case ResizeMode::CONTAIN:
      return media::Stretch::Uniform;
    case ResizeMode::CENTER:
      return media::Stretch::None;
    case ResizeMode::STRETCH:
      return media::Stretch::Fill;
  }
  return media::Stretch::UniformToFill;
}

winrt::fire_and_forget decodeInto(mux::Controls::Image image, std::shared_ptr<std::vector<uint8_t>> bytes, std::weak_ptr<HybridImageView> view,
                                  uint64_t generation, std::function<bool(HybridImageView&, uint64_t)> finished) {
  try {
    streams::InMemoryRandomAccessStream stream;
    streams::DataWriter writer(stream);
    writer.WriteBytes(winrt::array_view<const uint8_t>(bytes->data(), bytes->data() + bytes->size()));
    co_await writer.StoreAsync();
    writer.DetachStream();
    stream.Seek(0);
    if (isSvg(*bytes)) {
      mux::Media::Imaging::SvgImageSource source;
      const auto status = co_await source.SetSourceAsync(stream);
      if (status != mux::Media::Imaging::SvgImageSourceLoadStatus::Success) {
        throw std::runtime_error("The SVG image could not be decoded.");
      }
      if (auto target = view.lock(); target != nullptr && finished(*target, generation)) {
        image.Source(source);
      }
    } else {
      mux::Media::Imaging::BitmapImage source;
      co_await source.SetSourceAsync(stream);
      if (auto target = view.lock(); target != nullptr && finished(*target, generation)) {
        image.Source(source);
      }
    }
  } catch (...) {
    GlobalErrorHandler::reportError(ErrorSource::UICallback, std::current_exception());
  }
}

} // namespace

// ------------------------------------------------------------------------------------------- ImageView
std::optional<HybridImageView::ImageSource> HybridImageView::getImage() {
  return _image;
}

void HybridImageView::setImage(const std::optional<ImageSource>& image) {
  _image = image;
  if (!image.has_value()) {
    clearImage();
    return;
  }
  if (auto* loader = std::get_if<std::shared_ptr<HybridImageLoaderSpec>>(&*image)) {
    (*loader)->requestImage(std::dynamic_pointer_cast<HybridImageViewSpec>(shared_from_this()));
    return;
  }
  windows::notImplemented("ImageView.image with an Image object");
}

void HybridImageView::showEncoded(std::vector<uint8_t> bytes) {
  const auto generation = ++_generation;
  _loaded = false;
  auto view = std::dynamic_pointer_cast<HybridImageView>(shared_from_this());
  decodeInto(_native->image, std::make_shared<std::vector<uint8_t>>(std::move(bytes)), view, generation, [](HybridImageView& target, uint64_t generation) {
    if (target._generation != generation) {
      return false;
    }
    target._loaded = true;
    return true;
  });
}

void HybridImageView::clearImage() {
  ++_generation;
  _loaded = false;
  _native->image.Source(nullptr);
}

std::optional<ResizeMode> HybridImageView::getResizeMode() {
  return _resizeMode;
}
void HybridImageView::setResizeMode(const std::optional<ResizeMode>& resizeMode) {
  _resizeMode = resizeMode;
  _native->image.Stretch(stretchFor(resizeMode));
}
std::optional<ImageDecodeSize> HybridImageView::getDecodeSize() {
  return _decodeSize;
}
void HybridImageView::setDecodeSize(const std::optional<ImageDecodeSize>& decodeSize) {
  // XAML decodes at the displayed size already.
  _decodeSize = decodeSize;
}
std::optional<bool> HybridImageView::getAndroidEnableHardwareBitmap() {
  return _androidEnableHardwareBitmap;
}
void HybridImageView::setAndroidEnableHardwareBitmap(const std::optional<bool>& enable) {
  _androidEnableHardwareBitmap = enable;
}
std::optional<std::string> HybridImageView::getRecyclingKey() {
  return _recyclingKey;
}
void HybridImageView::setRecyclingKey(const std::optional<std::string>& recyclingKey) {
  _recyclingKey = recyclingKey;
}
void HybridImageView::setDropShadows(const std::vector<DropShadowOptions>& shadows) {
  if (!shadows.empty()) {
    windows::notImplemented("ImageView.dropShadows");
  }
}
void HybridImageView::setTintColor(const std::optional<double>& color) {
  if (color.has_value()) {
    windows::notImplemented("ImageView.tintColor");
  }
}

// ------------------------------------------------------------------------------------------- ImageLoader
HybridImageLoader::HybridImageLoader(const Load& load, const std::optional<ImageLoaderOptions>& options) : _load(load) {
  if (options.has_value() && options->allowCaching.has_value()) {
    _allowCaching = *options->allowCaching;
  }
}

std::vector<uint8_t> HybridImageLoader::readResource(const std::string& name) {
  const auto directory = assetsDirectory();
  const auto imageset = directory / (std::filesystem::u8path(name).native() + L".imageset");
  if (std::filesystem::exists(imageset / L"image.svg")) {
    return readFile(imageset / L"image.svg");
  }
  // Bitmaps: the variant closest to the display scale, preferring a larger one.
  const int wanted = static_cast<int>(std::ceil(WinContext::scale()));
  for (int scale : {wanted, 3, 2, 1}) {
    for (const wchar_t* extension : {L"png", L"jpg"}) {
      const auto path = imageset / (L"image@" + std::to_wstring(scale) + L"x." + extension);
      if (std::filesystem::exists(path)) {
        return readFile(path);
      }
    }
  }
  for (int scale : {wanted, 3, 2, 1}) {
    const auto path = directory / (std::filesystem::u8path(name).native() + L"_" + std::to_wstring(scale) + L"x.dataset") / L"image.webp";
    if (std::filesystem::exists(path)) {
      return readFile(path);
    }
  }
  throw std::runtime_error("No bundled image named \"" + name + "\" in " + directory.string());
}

Promise<std::shared_ptr<HybridImageSpec>> HybridImageLoader::loadImage() {
  windows::notImplemented("ImageLoader.loadImage");
}

void HybridImageLoader::requestImage(const std::shared_ptr<HybridImageViewSpec>& forView) {
  auto view = std::dynamic_pointer_cast<HybridImageView>(forView);
  if (view == nullptr) {
    throw std::invalid_argument("ImageLoader.requestImage needs an ImageView created on Windows.");
  }
  if (_cached != nullptr) {
    view->showEncoded(*_cached);
    return;
  }
  std::weak_ptr<HybridImageView> weakView = view;
  std::weak_ptr<HybridImageLoader> weakSelf = std::dynamic_pointer_cast<HybridImageLoader>(shared_from_this());
  // `load` runs JS and its promise settles on the JS thread, which is the UI thread.
  auto promise = _load.callSync();
  promise.addOnResolvedListener([weakView, weakSelf](const Source& source) {
    try {
      std::vector<uint8_t> bytes;
      if (const auto* resource = std::get_if<ImageResource>(&source)) {
        bytes = readResource(resource->resourceName);
      } else if (const auto* buffer = std::get_if<ArrayBuffer>(&source)) {
        const auto* data = buffer->data();
        bytes.assign(data, data + buffer->size());
      } else {
        windows::notImplemented("ImageLoader with an Image source");
      }
      if (auto self = weakSelf.lock(); self != nullptr && self->_allowCaching) {
        self->_cached = std::make_shared<std::vector<uint8_t>>(bytes);
      }
      if (auto target = weakView.lock()) {
        target->showEncoded(std::move(bytes));
      }
    } catch (...) {
      GlobalErrorHandler::reportError(ErrorSource::UICallback, std::current_exception());
    }
  });
  promise.addOnRejectedListener([](const std::exception_ptr& error) { GlobalErrorHandler::reportError(ErrorSource::UICallback, error); });
}

void HybridImageLoader::dropImage(const std::shared_ptr<HybridImageViewSpec>& forView) {
  if (auto view = std::dynamic_pointer_cast<HybridImageView>(forView)) {
    view->clearImage();
  }
}

} // namespace margelo::nitro::renderer
