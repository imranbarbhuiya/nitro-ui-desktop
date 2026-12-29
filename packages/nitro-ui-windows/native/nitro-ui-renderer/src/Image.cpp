// ImageLoader and ImageView: loading, decoding off the UI thread, and showing images.
#include "ImagePixels.hpp"
#include "NativeElement.hpp"
#include <NitroUIErrors/UncaughtErrorReporter.hpp>
#include <NitroModules/ThreadPool.hpp>
#include <NitroModules/WindowsUIThread.hpp>
#include <NitroUIRenderer/HybridImage.hpp>
#include <NitroUIRenderer/HybridImageLoader.hpp>
#include <NitroUIRenderer/HybridImageView.hpp>
#include <atomic>
#include <cmath>
#include <cstring>
#include <filesystem>
#include <mutex>
#include <stdexcept>
#include <unordered_map>
#include <winrt/Microsoft.UI.Composition.h>
#include <winrt/Microsoft.UI.Xaml.Hosting.h>

namespace margelo::nitro::renderer {

namespace media = mux::Media;
namespace imaging = mux::Media::Imaging;
namespace composition = winrt::Microsoft::UI::Composition;

namespace {

std::atomic<size_t> loadCount{0};
std::atomic<size_t> decodeCount{0};
std::atomic<size_t> decodeOnUIThreadCount{0};
std::atomic<size_t> failureCount{0};
std::atomic<size_t> runningCount{0};
std::atomic<size_t> abandonedCount{0};
std::atomic<size_t> failPutsForTesting{0};

using SharedBitmap = std::shared_ptr<const images::Bitmap>;

bool onUIThread() {
  return GetCurrentThreadId() == windows::uiThreadId();
}

double displayScale() {
  return WinContext::scale() > 0 ? WinContext::scale() : 1.0;
}

void report(const std::exception_ptr& error) {
  nitroui::UncaughtErrorReporter::report(ErrorSource::UICallback, error);
}

/** What `load` gave: an image, encoded bytes (copied on the JavaScript thread), or a resource name. */
struct LoadedSource {
  std::shared_ptr<HybridImage> image;
  std::shared_ptr<const std::vector<uint8_t>> bytes;
  std::string resource;
};

LoadedSource loaded(const HybridImageLoader::Source& source) {
  LoadedSource result;
  if (const auto* image = std::get_if<std::shared_ptr<HybridImageSpec>>(&source)) {
    result.image = HybridImage::from(*image);
  } else if (const auto* buffer = std::get_if<ArrayBuffer>(&source)) {
    const auto* data = buffer->data();
    if (data == nullptr || buffer->size() == 0) {
      throw std::invalid_argument("The ImageLoader's load function gave an empty ArrayBuffer.");
    }
    if (buffer->size() > images::kMaxEncodedBytes) {
      throw std::invalid_argument("The image data has " + std::to_string(buffer->size()) + " bytes; at most " + std::to_string(images::kMaxEncodedBytes) +
                                  " are decoded.");
    }
    result.bytes = std::make_shared<const std::vector<uint8_t>>(data, data + buffer->size());
  } else {
    result.resource = std::get<ImageResource>(source).resourceName;
  }
  return result;
}

/**
 Decodes the bytes `load` gave (or the bundled resource it named) for `target` (or at full size), for the runtime of
 `generation`. Nitro's thread pool: it holds no JavaScript object, only bytes and names.
 */
SharedBitmap decodeSource(const std::shared_ptr<const std::vector<uint8_t>>& bytes, const std::string& resourceName,
                          const std::optional<images::DecodeTarget>& target, double scale, uint64_t generation) {
  decodeCount++;
  if (onUIThread()) {
    decodeOnUIThreadCount++;
  }
  if (bytes != nullptr) {
    return std::make_shared<const images::Bitmap>(images::decode(bytes->data(), bytes->size(), target, scale, images::Origin::Data, generation));
  }
  auto resource = HybridImageLoader::readResource(resourceName, scale);
  auto bitmap = images::decode(resource.bytes.data(), resource.bytes.size(), target, scale,
                               resource.vector ? images::Origin::BundledSvg : images::Origin::Bundled, generation);
  if (!resource.vector && !target.has_value()) {
    // A bitmap variant has the density of its file (`@2x`).
    bitmap.scale = resource.scale;
  }
  return std::make_shared<const images::Bitmap>(std::move(bitmap));
}

media::Stretch stretchFor(ResizeMode mode) {
  switch (mode) {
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

/** Throws unless `value` is a packed 0xRRGGBBAA color, as iOS checks it. */
uint32_t packedColor(double value, const char* what) {
  if (!(value >= 0 && value <= 4294967295.0 && value == std::floor(value))) {
    throw std::invalid_argument(std::string("Invalid ") + what + " " + std::to_string(value) +
                                ": expected an integer between 0 and 0xffffffff in 0xRRGGBBAA format.");
  }
  return static_cast<uint32_t>(value);
}

void checkResourceName(const std::string& name) {
  const auto refuse = [&name](const std::string& reason) {
    return std::invalid_argument("Invalid image resource name \"" + name + "\": " + reason);
  };
  if (name.empty() || name.size() > 200) {
    throw refuse("expected 1 to 200 characters.");
  }
  for (const char character : name) {
    const auto byte = static_cast<unsigned char>(character);
    if (byte < 0x20 || character == '/' || character == '\\' || character == ':' || character == '*' || character == '?' || character == '"' ||
        character == '<' || character == '>' || character == '|') {
      throw refuse("a resource name is the name of a bundled image, not a path.");
    }
  }
  if (name.front() == '.' || name.back() == '.' || name.back() == ' ' || name.front() == ' ') {
    throw refuse("a resource name does not start or end with a dot or space.");
  }
  if (images::isDeviceName(winrt::to_hstring(name).c_str())) {
    throw refuse("it names a device.");
  }
}

/** The scales to look for a bitmap variant in, as UIKit picks one: the largest at or below the display's first. */
std::array<int, 3> variantScales(double scale) {
  if (scale >= 3) {
    return {3, 2, 1};
  }
  if (scale >= 2) {
    return {2, 1, 3};
  }
  return {1, 2, 3};
}

std::filesystem::path assetsDirectory() {
  return images::appDirectory() / L"assets";
}

bool isFile(const std::filesystem::path& path) {
  std::error_code error;
  return std::filesystem::is_regular_file(path, error);
}

/** The file of the bundled image `name` for `scale`, and its density and kind; nothing if there is none. */
std::optional<std::tuple<std::filesystem::path, double, bool>> resourceFile(const std::string& name, double scale) {
  checkResourceName(name);
  const auto directory = assetsDirectory();
  const std::wstring wide = winrt::to_hstring(name).c_str();
  const auto imageset = directory / (wide + L".imageset");
  if (isFile(imageset / L"image.svg")) {
    return std::make_tuple(imageset / L"image.svg", 1.0, true);
  }
  for (const int variant : variantScales(scale)) {
    for (const wchar_t* extension : {L"png", L"jpg"}) {
      const auto path = imageset / (L"image@" + std::to_wstring(variant) + L"x." + extension);
      if (isFile(path)) {
        return std::make_tuple(path, static_cast<double>(variant), false);
      }
    }
  }
  for (const int variant : variantScales(scale)) {
    const auto path = directory / (wide + L"_" + std::to_wstring(variant) + L"x.dataset") / L"image.webp";
    if (isFile(path)) {
      return std::make_tuple(path, static_cast<double>(variant), false);
    }
  }
  return std::nullopt;
}

} // namespace

// ------------------------------------------------------------------------------------------- ImageLoader
namespace {

/**
 A decode running on the thread pool. What it settles stays here, on the UI thread, found by the decode's id: the pool
 task holds only bytes, so a promise (and the JavaScript callbacks behind it) is only ever released on the UI thread.
 */
struct Job {
  Promise<SharedBitmap> result;
  std::function<void(const SharedBitmap&, const std::exception_ptr&)> settled;
};

/** UI thread. */
std::unordered_map<uint64_t, Job>& jobs() {
  static auto* const shared = new std::unordered_map<uint64_t, Job>();
  return *shared;
}

uint64_t nextJobId = 0;

/**
 On each runtime teardown (a reload or the exit), on the UI thread while the runtime still exists: what the loaders'
 decodes would have settled is released here. The decodes themselves are abandoned by the images' own hook (one
 waiting for memory stops waiting, one running drops its result), which reading the generation registers first.
 */
void installTeardownHook() {
  static std::once_flag once;
  std::call_once(once, [] {
    images::generation();
    windows::addRuntimeTeardownHook([] {
      auto pending = std::move(jobs());
      jobs().clear();
      pending.clear();
    });
  });
}

/** Settles decode `id` with its bitmap or its error, unless a teardown abandoned it. UI thread. */
void settle(uint64_t id, const SharedBitmap& bitmap, const std::exception_ptr& error) {
  const auto found = jobs().find(id);
  if (found == jobs().end()) {
    abandonedCount++;
    return;
  }
  auto job = std::move(found->second);
  jobs().erase(found);
  job.settled(bitmap, error);
  if (bitmap != nullptr) {
    job.result.resolve(SharedBitmap(bitmap));
  } else {
    job.result.reject(std::exception_ptr(error));
  }
}

/** Decodes on the thread pool and settles `id` on the UI thread; drops the result if its runtime was torn down. */
void startDecode(uint64_t id, std::shared_ptr<const std::vector<uint8_t>> bytes, std::string resourceName, std::optional<images::DecodeTarget> target,
                 double scale) {
  const uint64_t generation = images::generation();
  runningCount++;
  ThreadPool::shared().run([id, bytes = std::move(bytes), resourceName = std::move(resourceName), target, scale, generation] {
    struct Running {
      ~Running() {
        runningCount--;
      }
    } running;
    const auto stale = [generation] { return images::generation() != generation; };
    if (stale()) {
      abandonedCount++;
      return;
    }
    try {
      auto bitmap = decodeSource(bytes, resourceName, target, scale, generation);
      if (stale()) {
        abandonedCount++;
        return;
      }
      windows::enqueueOnUIThread([id, bitmap] { settle(id, bitmap, nullptr); });
    } catch (const images::Abandoned&) {
      abandonedCount++;
    } catch (...) {
      if (stale()) {
        abandonedCount++;
        return;
      }
      windows::enqueueOnUIThread([id, error = std::current_exception()] { settle(id, nullptr, error); });
    }
  });
}

} // namespace

struct HybridImageLoader::State : std::enable_shared_from_this<HybridImageLoader::State> {
  struct Cached {
    std::optional<images::DecodeTarget> target;
    double scale = 1;
    Promise<SharedBitmap> result;
    SharedBitmap image;
  };

  Load load;
  bool allowCaching = true;
  std::optional<Promise<LoadedSource>> source;
  std::optional<Cached> cached;
  uint64_t cacheToken = 0;

  explicit State(const Load& load) : load(load) {}

  /** What `load` gives: asked once while caching, else for every decode. UI thread. */
  Promise<LoadedSource> loadSource() {
    if (source.has_value()) {
      return *source;
    }
    auto promise = Promise<LoadedSource>::pending();
    loadCount++;
    try {
      auto input = load.callSync();
      // The JavaScript promise settles on the JavaScript thread, where its ArrayBuffer can be read.
      input.addOnResolvedListener([promise](const Source& value) {
        try {
          promise.resolve(loaded(value));
        } catch (...) {
          promise.reject(std::current_exception());
        }
      });
      input.addOnRejectedListener([promise](const std::exception_ptr& error) { promise.reject(std::exception_ptr(error)); });
    } catch (...) {
      promise.reject(std::current_exception());
    }
    if (allowCaching) {
      source = promise;
    }
    return promise;
  }

  /** The image decoded for `target` at `scale`, settled on the UI thread. UI thread. */
  Promise<SharedBitmap> image(const std::optional<images::DecodeTarget>& target, double scale) {
    if (cached.has_value() && cached->target == target && cached->scale == scale) {
      return cached->result;
    }
    auto input = loadSource();
    const uint64_t token = ++cacheToken;
    auto result = Promise<SharedBitmap>::pending();
    std::weak_ptr<State> weak = weak_from_this();
    auto fail = [weak, token, result](const std::exception_ptr& error) {
      if (auto self = weak.lock(); self != nullptr && self->cacheToken == token) {
        // Try again next time.
        self->source.reset();
        self->cached.reset();
      }
      result.reject(std::exception_ptr(error));
    };
    // Keeps the decoded image for the next view asking at this size, or forgets the source after a failure. UI thread.
    auto settled = [weak, token](const SharedBitmap& bitmap, const std::exception_ptr&) {
      auto self = weak.lock();
      if (self == nullptr || self->cacheToken != token) {
        return;
      }
      if (bitmap != nullptr) {
        if (self->cached.has_value()) {
          self->cached->image = bitmap;
        }
      } else {
        // Try again next time.
        self->source.reset();
        self->cached.reset();
      }
    };
    // Before the listeners, which run at once for a `load` that failed synchronously: `fail` then clears it again.
    if (allowCaching) {
      cached = Cached{target, scale, result, nullptr};
    }
    input.addOnResolvedListener([weak, token, result, settled, target, scale](const LoadedSource& value) {
      if (value.image != nullptr) {
        // As on iOS: an Image is shown as it is (nothing to decode), and a caller-supplied Image is asked for again next
        // time.
        if (auto self = weak.lock(); self != nullptr && self->cacheToken == token) {
          self->source.reset();
        }
        auto bitmap = std::make_shared<const images::Bitmap>(images::Bitmap{value.image->pixels(), value.image->scale()});
        settled(bitmap, nullptr);
        result.resolve(SharedBitmap(bitmap));
        return;
      }
      installTeardownHook();
      const uint64_t id = ++nextJobId;
      jobs().emplace(id, Job{result, settled});
      startDecode(id, value.bytes, value.resource, target, scale);
    });
    input.addOnRejectedListener(fail);
    return result;
  }
};

HybridImageLoader::HybridImageLoader(const Load& load, const std::optional<ImageLoaderOptions>& options) : _state(std::make_shared<State>(load)) {
  // `decodeOnLoad` prepares an image for display on iOS; here every decode already gives display-ready pixels.
  if (options.has_value() && options->allowCaching.has_value()) {
    _state->allowCaching = *options->allowCaching;
  }
}

HybridImageLoader::~HybridImageLoader() = default;

void HybridImageLoader::dispose() {
  ++_state->cacheToken;
  _state->source.reset();
  _state->cached.reset();
}

HybridImageLoader::Stats HybridImageLoader::stats() {
  const auto budget = images::budgetState();
  return {loadCount.load(),    decodeCount.load(),   decodeOnUIThreadCount.load(), failureCount.load(), runningCount.load(),
          abandonedCount.load(), images::budgetWaits(), budget.reservedBytes,        budget.holding,       budget.waiting,
          budget.abandoned,    budget.asked,         budget.made};
}

std::wstring HybridImageLoader::temporaryFolder() {
  return images::temporaryDirectory().native();
}

HybridImageLoader::Resource HybridImageLoader::readResource(const std::string& name, double scale) {
  const auto file = resourceFile(name, scale);
  if (!file.has_value()) {
    throw std::invalid_argument("No bundled image named \"" + name + "\" in the app's assets folder.");
  }
  const auto& [path, density, vector] = *file;
  // Through the file rules: the final path (after links and junctions) must stay inside the app's own folder (not the
  // temporary one, where JavaScript writes).
  return {images::readFile(winrt::to_string(path.native()), images::Folders::AppOnly), density, vector};
}

bool HybridImageLoader::hasResource(const std::string& name) {
  try {
    return resourceFile(name, displayScale()).has_value();
  } catch (const std::invalid_argument&) {
    return false;
  }
}

Promise<std::shared_ptr<HybridImageSpec>> HybridImageLoader::loadImage() {
  auto promise = Promise<std::shared_ptr<HybridImageSpec>>::pending();
  auto result = _state->image(std::nullopt, displayScale());
  result.addOnResolvedListener([promise](const SharedBitmap& bitmap) {
    promise.resolve(std::static_pointer_cast<HybridImageSpec>(std::make_shared<HybridImage>(bitmap->pixels, bitmap->scale)));
  });
  result.addOnRejectedListener([promise](const std::exception_ptr& error) { promise.reject(std::exception_ptr(error)); });
  return promise;
}

void HybridImageLoader::requestImage(const std::shared_ptr<HybridImageViewSpec>& forView) {
  auto view = std::dynamic_pointer_cast<HybridImageView>(forView);
  if (view == nullptr) {
    throw std::invalid_argument("ImageLoader.requestImage needs an ImageView created on Windows.");
  }
  requestImage(*view, false);
}

void HybridImageLoader::requestImage(HybridImageView& view, bool clearOnMiss) {
  std::optional<images::DecodeTarget> target;
  const double scale = view.displayScale();
  if (view.getDecodeSize() != ImageDecodeSize::ORIGINAL && view.getResizeMode() != ResizeMode::CENTER) {
    const auto& frame = view.frame();
    if (!(frame.width > 0 && frame.height > 0)) {
      cancelRequest(view);
      if (clearOnMiss) {
        view.clearImage();
      }
      return;
    }
    target = images::DecodeTarget{std::ceil(frame.width * scale - 0.001), std::ceil(frame.height * scale - 0.001), view.getResizeMode() == ResizeMode::CONTAIN};
  }
  auto& state = *_state;
  if (state.cached.has_value() && state.cached->target == target && state.cached->scale == scale && state.cached->image != nullptr) {
    cancelRequest(view);
    view.show(*state.cached->image);
    return;
  }
  if (clearOnMiss) {
    view.clearImage();
  }
  const uint64_t request = view.beginRequest();
  std::weak_ptr<HybridImageView> weakView = std::dynamic_pointer_cast<HybridImageView>(view.shared_from_this());
  auto result = state.image(target, scale);
  result.addOnResolvedListener([weakView, request](const SharedBitmap& bitmap) {
    // Other views wait on the same result: one that fails to show it must not keep it from them.
    try {
      if (auto target = weakView.lock(); target != nullptr && target->currentRequest() == request) {
        target->show(*bitmap);
      }
    } catch (...) {
      failureCount++;
      report(std::current_exception());
    }
  });
  result.addOnRejectedListener([weakView, request](const std::exception_ptr& error) {
    if (auto target = weakView.lock(); target != nullptr && target->currentRequest() == request) {
      failureCount++;
      target->requestFailed();
      report(error);
    }
  });
}

void HybridImageLoader::cancelRequest(HybridImageView& view) {
  view.beginRequest();
}

void HybridImageLoader::dropImage(const std::shared_ptr<HybridImageViewSpec>& forView) {
  if (auto view = std::dynamic_pointer_cast<HybridImageView>(forView)) {
    cancelRequest(*view);
    view->clearImage();
  }
}

// ------------------------------------------------------------------------------------------- ImageView
namespace {

/** The drop shadows of an image view: Composition shadows of the image's alpha, in an element behind it. */
struct ImageShadows {
  mux::Controls::Grid host{nullptr};
  composition::ContainerVisual visual{nullptr};
};

bool sameShadows(const std::vector<DropShadowOptions>& a, const std::vector<DropShadowOptions>& b) {
  return std::equal(a.begin(), a.end(), b.begin(), b.end(), [](const DropShadowOptions& left, const DropShadowOptions& right) {
    return left.offsetX == right.offsetX && left.offsetY == right.offsetY && left.standardDeviation == right.standardDeviation && left.color == right.color;
  });
}

/** Tinting and scaling run where it is: on the UI thread for small images (no flash of the untinted image), else on the pool. */
constexpr size_t kInlineTintPixels = 512 * 512;

} // namespace

HybridImageView::HybridImageView() : WinView(Kind::Image) {}

HybridImageView::~HybridImageView() = default;

std::optional<HybridImageView::ImageSource> HybridImageView::getImage() {
  return _image;
}

void HybridImageView::setImage(const std::optional<ImageSource>& image) {
  bool same = !_image.has_value() && !image.has_value();
  if (_image.has_value() && image.has_value() && _image->index() == image->index()) {
    same = std::visit([](const auto& previous, const auto& next) { return static_cast<const void*>(previous.get()) == static_cast<const void*>(next.get()); },
                      *_image, *image);
  }
  _image = image;
  if (!same) {
    _needsImageUpdate = true;
  }
}

std::optional<ResizeMode> HybridImageView::getResizeMode() {
  return _resizeMode;
}
void HybridImageView::setResizeMode(const std::optional<ResizeMode>& resizeMode) {
  const bool changed = resizeMode != _resizeMode;
  _resizeMode = resizeMode;
  applyResizeMode();
  if (changed && _decodeSize != ImageDecodeSize::ORIGINAL) {
    _needsImageUpdate = true;
  }
}
std::optional<ImageDecodeSize> HybridImageView::getDecodeSize() {
  return _decodeSize;
}
void HybridImageView::setDecodeSize(const std::optional<ImageDecodeSize>& decodeSize) {
  if (decodeSize != _decodeSize) {
    _needsImageUpdate = true;
  }
  _decodeSize = decodeSize;
}
std::optional<bool> HybridImageView::getAndroidEnableHardwareBitmap() {
  return _androidEnableHardwareBitmap;
}
void HybridImageView::setAndroidEnableHardwareBitmap(const std::optional<bool>& enable) {
  // Android only.
  _androidEnableHardwareBitmap = enable;
}
std::optional<std::string> HybridImageView::getRecyclingKey() {
  return _recyclingKey;
}
void HybridImageView::setRecyclingKey(const std::optional<std::string>& recyclingKey) {
  if (recyclingKey == _recyclingKey) {
    return;
  }
  _recyclingKey = recyclingKey;
  _resetImageBeforeLoad = true;
  _needsImageUpdate = true;
}

void HybridImageView::setTintColor(const std::optional<double>& color) {
  std::optional<uint32_t> tint;
  if (color.has_value()) {
    tint = packedColor(*color, "tint color");
  }
  if (tint == _tint) {
    return;
  }
  _tint = tint;
  present();
}

void HybridImageView::setDropShadows(const std::vector<DropShadowOptions>& shadows) {
  for (const auto& shadow : shadows) {
    if (!std::isfinite(shadow.offsetX) || !std::isfinite(shadow.offsetY) || !std::isfinite(shadow.standardDeviation) || shadow.standardDeviation < 0) {
      throw std::invalid_argument("Drop shadows require finite offsets and a nonnegative standard deviation.");
    }
    packedColor(shadow.color, "shadow color");
  }
  if (sameShadows(shadows, _shadows)) {
    return;
  }
  _shadows = shadows;
  updateShadows();
}

void HybridImageView::afterUpdate() {
  WinView::afterUpdate();
  watchWindow();
  if (!_needsImageUpdate) {
    return;
  }
  _needsImageUpdate = false;
  updateImage();
}

namespace {

struct FailedRequest {
  std::weak_ptr<HybridImageView> view;
  uint64_t request;

  /** The view, unless it is gone or asked again since. */
  std::shared_ptr<HybridImageView> current() const {
    auto alive = view.lock();
    return alive != nullptr && alive->currentRequest() == request ? alive : nullptr;
  }
};

/** UI thread. */
std::vector<FailedRequest>& failedRequests() {
  static std::vector<FailedRequest> requests;
  return requests;
}

} // namespace

void HybridImageView::requestFailed() {
  auto& requests = failedRequests();
  std::erase_if(requests, [](const FailedRequest& failed) { return failed.current() == nullptr; });
  requests.push_back({std::dynamic_pointer_cast<HybridImageView>(shared_from_this()), _request});
}

void HybridImageView::retryFailed(WinView& shown) {
  const mux::DependencyObject screen = shown.native().element;
  for (const auto& failed : failedRequests()) {
    const auto view = failed.current();
    mux::DependencyObject node = view == nullptr ? nullptr : view->_native->element;
    while (node != nullptr && node != screen) {
      node = mux::Media::VisualTreeHelper::GetParent(node);
    }
    if (node == nullptr) {
      continue;
    }
    // The loader calls JS, and the screen may be shown from inside a React commit.
    nitro::windows::enqueueOnUIThread([failed] {
      try {
        if (const auto view = failed.current(); view != nullptr && view->_loader != nullptr) {
          view->_loader->requestImage(view);
        }
      } catch (...) {
        report(std::current_exception());
      }
    });
  }
}

bool HybridImageView::isAttached() {
  return _native->element.IsLoaded();
}

void HybridImageView::watchWindow() {
  if (_watchingWindow) {
    return;
  }
  _watchingWindow = true;
  std::weak_ptr<HybridImageView> weak = std::dynamic_pointer_cast<HybridImageView>(shared_from_this());
  // As iOS does when a view enters and leaves a window. The handlers live with the element (on the UI thread).
  _native->element.Loaded([weak](const winrt::Windows::Foundation::IInspectable&, const mux::RoutedEventArgs&) {
    try {
      if (auto view = weak.lock(); view != nullptr && view->_loader != nullptr) {
        view->_loader->requestImage(view);
      }
    } catch (...) {
      report(std::current_exception());
    }
  });
  _native->element.Unloaded([weak](const winrt::Windows::Foundation::IInspectable&, const mux::RoutedEventArgs&) {
    // Moving an element unloads and loads it again: let go only if it is still out of the window afterwards.
    windows::enqueueOnUIThread([weak] {
      try {
        if (auto view = weak.lock(); view == nullptr || view->isAttached()) {
          return;
        } else if (view->_loader != nullptr) {
          view->_loader->dropImage(view);
        } else if (view->_releasesWhenUnloaded) {
          view->_releasesWhenUnloaded = false;
          view->clearImage();
        }
      } catch (...) {
        report(std::current_exception());
      }
    });
  });
}

void HybridImageView::dispose() {
  auto self = std::dynamic_pointer_cast<HybridImageView>(shared_from_this());
  const bool inTree = isAttached();
  auto loader = std::move(_loader);
  _loader = nullptr;
  if (std::dynamic_pointer_cast<HybridImageLoader>(loader) != nullptr) {
    HybridImageLoader::cancelRequest(*this);
  } else if (loader != nullptr && !inTree) {
    loader->dropImage(self);
  }
  _image.reset();
  _needsImageUpdate = false;
  _resetImageBeforeLoad = false;
  if (inTree) {
    _releasesWhenUnloaded = true;
    watchWindow();
  } else {
    clearImage();
  }
}

void HybridImageView::updateImage() {
  auto self = std::dynamic_pointer_cast<HybridImageView>(shared_from_this());
  _releasesWhenUnloaded = false;
  auto previous = std::move(_loader);
  _loader = nullptr;
  if (std::dynamic_pointer_cast<HybridImageLoader>(previous) != nullptr) {
    HybridImageLoader::cancelRequest(*this);
  } else if (previous != nullptr) {
    previous->dropImage(self);
  }
  const bool clearOnMiss = previous != nullptr || _resetImageBeforeLoad;
  _resetImageBeforeLoad = false;
  if (!_image.has_value()) {
    clearImage();
    return;
  }
  if (const auto* image = std::get_if<std::shared_ptr<HybridImageSpec>>(&*_image)) {
    auto native = HybridImage::from(*image);
    beginRequest();
    show(images::Bitmap{native->pixels(), native->scale()});
    return;
  }
  _loader = std::get<std::shared_ptr<HybridImageLoaderSpec>>(*_image);
  if (auto native = std::dynamic_pointer_cast<HybridImageLoader>(_loader); native != nullptr && isAttached()) {
    native->requestImage(*this, clearOnMiss);
    return;
  }
  if (clearOnMiss) {
    clearImage();
  }
  if (isAttached()) {
    _loader->requestImage(self);
  }
}

void HybridImageView::frameChanged() {
  if (_decodeSize != ImageDecodeSize::ORIGINAL && _resizeMode != ResizeMode::CENTER) {
    requestAgain();
  }
}

void HybridImageView::scaleChanged() {
  requestAgain();
}

void HybridImageView::requestAgain() {
  if (_loader == nullptr || _requestQueued) {
    return;
  }
  _requestQueued = true;
  // Later, not from inside layout (or with the view registry locked): `load` may run JavaScript.
  std::weak_ptr<HybridObject> weak = weak_from_this();
  windows::enqueueOnUIThread([weak] {
    auto view = std::dynamic_pointer_cast<HybridImageView>(weak.lock());
    if (view == nullptr) {
      return;
    }
    view->_requestQueued = false;
    try {
      if (view->_loader != nullptr && view->isAttached()) {
        view->_loader->requestImage(view);
      }
    } catch (...) {
      report(std::current_exception());
    }
  });
}

void HybridImageView::show(const images::Bitmap& bitmap) {
  _shown = std::make_shared<images::Bitmap>(bitmap);
  present();
}

void HybridImageView::clearImage() {
  ++_presentation;
  _shown = nullptr;
  _loaded = false;
  _shownWidth = 0;
  _shownHeight = 0;
  _native->image.Source(nullptr);
  applyResizeMode();
}

void HybridImageView::present() {
  const uint64_t presentation = ++_presentation;
  if (_shown == nullptr) {
    return;
  }
  auto pixels = _shown->pixels;
  const auto tint = _tint;
  const bool oversized = pixels->width > kMaxShownSide || pixels->height > kMaxShownSide;
  if (!tint.has_value() && !oversized) {
    put(pixels);
    return;
  }
  // Scaled down to a size Direct3D can show (the view still shows the image at its size in points), then tinted.
  auto prepare = [pixels, tint, oversized] {
    auto result = pixels;
    if (oversized) {
      const double factor = std::min(static_cast<double>(kMaxShownSide) / result->width, static_cast<double>(kMaxShownSide) / result->height);
      result = images::scaled(*result, std::max(1u, static_cast<uint32_t>(std::floor(result->width * factor))),
                              std::max(1u, static_cast<uint32_t>(std::floor(result->height * factor))));
    }
    if (tint.has_value()) {
      result = images::tinted(*result, *tint);
    }
    return result;
  };
  if (static_cast<size_t>(pixels->width) * pixels->height <= kInlineTintPixels) {
    put(prepare());
    return;
  }
  std::weak_ptr<HybridObject> weak = weak_from_this();
  ThreadPool::shared().run([prepare, weak, presentation] {
    try {
      auto prepared = prepare();
      windows::enqueueOnUIThread([prepared, weak, presentation] {
        try {
          auto view = std::dynamic_pointer_cast<HybridImageView>(weak.lock());
          if (view != nullptr && view->_presentation == presentation) {
            view->put(prepared);
          }
        } catch (...) {
          failureCount++;
          report(std::current_exception());
        }
      });
    } catch (...) {
      failureCount++;
      windows::enqueueOnUIThread([error = std::current_exception()] { report(error); });
    }
  });
}

void HybridImageView::failNextPutsForTesting(size_t count) {
  failPutsForTesting = count;
}

void HybridImageView::put(const std::shared_ptr<const images::Pixels>& pixels) {
  for (size_t left = failPutsForTesting.load(); left > 0;) {
    if (failPutsForTesting.compare_exchange_weak(left, left - 1)) {
      throw std::runtime_error("The self-test made this image view fail to show its image.");
    }
  }
  imaging::WriteableBitmap bitmap(static_cast<int32_t>(pixels->width), static_cast<int32_t>(pixels->height));
  auto buffer = bitmap.PixelBuffer();
  if (buffer.Length() < pixels->data.size()) {
    throw std::runtime_error("The bitmap for the image view is smaller than the image.");
  }
  std::memcpy(buffer.data(), pixels->data.data(), pixels->data.size());
  bitmap.Invalidate();
  _native->image.Source(bitmap);
  _shownWidth = pixels->width;
  _shownHeight = pixels->height;
  _loaded = true;
  applyResizeMode();
  if (!_shadows.empty()) {
    updateShadows();
  }
}

void HybridImageView::applyResizeMode() {
  const auto mode = _resizeMode.value_or(ResizeMode::COVER);
  auto apply = [&](const mux::FrameworkElement& element) {
    if (mode == ResizeMode::CENTER && _shown != nullptr) {
      // The image at its own size in points (the bitmap is pixels), centred.
      element.Width(_shown->pointWidth());
      element.Height(_shown->pointHeight());
      element.HorizontalAlignment(mux::HorizontalAlignment::Center);
      element.VerticalAlignment(mux::VerticalAlignment::Center);
    } else {
      element.ClearValue(mux::FrameworkElement::WidthProperty());
      element.ClearValue(mux::FrameworkElement::HeightProperty());
      element.HorizontalAlignment(mux::HorizontalAlignment::Stretch);
      element.VerticalAlignment(mux::VerticalAlignment::Stretch);
    }
  };
  _native->image.Stretch(mode == ResizeMode::CENTER && _shown != nullptr ? media::Stretch::Fill : stretchFor(mode));
  apply(_native->image);
  if (auto shadows = std::static_pointer_cast<ImageShadows>(_native->extension); shadows != nullptr) {
    apply(shadows->host);
  }
}

void HybridImageView::updateShadows() {
  auto surface = _native->surface;
  auto shadows = std::static_pointer_cast<ImageShadows>(_native->extension);
  if (_shadows.empty()) {
    if (shadows != nullptr) {
      uint32_t index = 0;
      if (surface.Children().IndexOf(shadows->host, index)) {
        surface.Children().RemoveAt(index);
      }
      _native->extension = nullptr;
    }
    return;
  }
  if (shadows == nullptr) {
    shadows = std::make_shared<ImageShadows>();
    shadows->host = mux::Controls::Grid();
    shadows->host.IsHitTestVisible(false);
    // Behind the image.
    surface.Children().InsertAt(0, shadows->host);
    auto compositor = mux::Hosting::ElementCompositionPreview::GetElementVisual(shadows->host).Compositor();
    shadows->visual = compositor.CreateContainerVisual();
    shadows->visual.RelativeSizeAdjustment({1, 1});
    mux::Hosting::ElementCompositionPreview::SetElementChildVisual(shadows->host, shadows->visual);
    _native->extension = shadows;
    applyResizeMode();
  }
  auto compositor = shadows->visual.Compositor();
  shadows->visual.Children().RemoveAll();
  // Each shadow is cast by the image's alpha (upstream chains them: each from the image with the shadows before it).
  auto mask = _native->image.GetAlphaMask();
  for (const auto& options : _shadows) {
    auto sprite = compositor.CreateSpriteVisual();
    sprite.RelativeSizeAdjustment({1, 1});
    auto shadow = compositor.CreateDropShadow();
    shadow.Mask(mask);
    shadow.Color(toColor(options.color));
    // A blur radius of two standard deviations, as CSS defines it.
    shadow.BlurRadius(static_cast<float>(options.standardDeviation * 2));
    shadow.Offset({static_cast<float>(options.offsetX), static_cast<float>(options.offsetY), 0});
    sprite.Shadow(shadow);
    shadows->visual.Children().InsertAtTop(sprite);
  }
}

size_t HybridImageView::shadowCount() const {
  auto shadows = std::static_pointer_cast<ImageShadows>(_native->extension);
  return shadows == nullptr ? 0 : shadows->visual.Children().Count();
}

} // namespace margelo::nitro::renderer
