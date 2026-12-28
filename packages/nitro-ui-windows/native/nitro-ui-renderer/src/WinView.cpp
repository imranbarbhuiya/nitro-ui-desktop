#include "Gestures.hpp"
#include "LayoutRequests.hpp"
#include "NativeElement.hpp"
#include <NitroUIErrors/UncaughtErrorReporter.hpp>
#include <NitroModules/WindowsUIThread.hpp>
#include <NitroUIRenderer/HybridAnimator.hpp>
#include <NitroUIRenderer/HybridLongPressGestureRecognizer.hpp>
#include <NitroUIRenderer/HybridPanGestureRecognizer.hpp>
#include <NitroUIRenderer/HybridTapGestureRecognizer.hpp>
#include <NitroUIRenderer/WinView.hpp>
#include <algorithm>
#include <array>
#include <atomic>
#include <bit>
#include <cmath>
#include <map>
#include <mutex>
#include <numbers>
#include <stdexcept>
#include <unordered_set>

namespace margelo::nitro::renderer {

namespace media = mux::Media;
namespace controls = mux::Controls;

// ------------------------------------------------------------------------------------------- WinContext
namespace {
  double currentScale = 1.0;
  double currentTestScale = 1.0;
  bool currentDark = false;
  int nextThemeListener = 1;
  std::map<int, std::function<void(bool)>>& themeListeners() {
    static std::map<int, std::function<void(bool)>> listeners;
    return listeners;
  }
  // Views are destroyed on Hermes' finalizer thread too, so the registry is locked.
  std::mutex liveViewsMutex;
  std::unordered_set<WinView*>& liveViews() {
    static std::unordered_set<WinView*> views;
    return views;
  }
  std::atomic<size_t> releasedCount{0};
  std::atomic<size_t> hoppedCount{0};
  std::atomic<size_t> wrongThreadCount{0};
  std::atomic<size_t> leakedCount{0};

  bool onUIThread() {
    return GetCurrentThreadId() == nitro::windows::uiThreadId();
  }

  /** Windows 11's solid window background (SolidBackgroundFillColorBase) for the light and dark themes. */
  double systemBackgroundColor(bool dark) {
    return dark ? static_cast<double>(0x202020ffu) : static_cast<double>(0xf3f3f3ffu);
  }
} // namespace

double WinContext::scale() {
  return currentScale;
}
void WinContext::setScale(double scale) {
  currentScale = scale;
}
double WinContext::testScale() {
  return currentTestScale;
}
void WinContext::setTestScale(double scale) {
  currentTestScale = scale;
}
void WinContext::registerView(WinView* view) {
  std::scoped_lock lock(liveViewsMutex);
  liveViews().insert(view);
}
void WinContext::unregisterView(WinView* view) {
  std::scoped_lock lock(liveViewsMutex);
  liveViews().erase(view);
}
void WinContext::forEachView(const std::function<void(WinView&)>& visit) {
  // Strong references taken under the lock: a view the finalizer thread is destroying has no owner left, so lock()
  // returns null for it, and every other view stays alive until it was visited. Views under construction (not owned by
  // a shared_ptr yet) are skipped the same way.
  std::vector<std::shared_ptr<WinView>> views;
  {
    std::scoped_lock lock(liveViewsMutex);
    views.reserve(liveViews().size());
    for (auto* view : liveViews()) {
      if (auto strong = std::dynamic_pointer_cast<WinView>(view->weak_from_this().lock())) {
        views.push_back(std::move(strong));
      }
    }
  }
  for (const auto& view : views) {
    visit(*view);
  }
}
size_t WinContext::liveViewCount() {
  std::scoped_lock lock(liveViewsMutex);
  return liveViews().size();
}
bool WinContext::isDark() {
  return currentDark;
}
void WinContext::setDark(bool dark) {
  if (dark == currentDark) {
    return;
  }
  currentDark = dark;
  forEachView([](WinView& view) { view.themeChanged(); });
  auto listeners = themeListeners();
  for (auto& [id, listener] : listeners) {
    listener(dark);
  }
}
int WinContext::addThemeListener(std::function<void(bool)> listener) {
  const int id = nextThemeListener++;
  themeListeners().emplace(id, std::move(listener));
  return id;
}
void WinContext::removeThemeListener(int id) {
  themeListeners().erase(id);
}
WinContext::ReleaseStats WinContext::releaseStats() {
  return ReleaseStats{releasedCount.load(), hoppedCount.load(), wrongThreadCount.load(), leakedCount.load()};
}
void WinContext::noteRelease(bool hopped, bool uiThread) {
  releasedCount++;
  if (hopped) {
    hoppedCount++;
  }
  if (!uiThread) {
    wrongThreadCount++;
  }
}
void WinContext::noteLeak() {
  leakedCount++;
}

bool releaseOnUIThread(std::function<void()>&& release) {
  // The task captures only the box: if the queue refuses it, or accepts it and drops it at shutdown, destroying the task
  // destroys a pointer, never the XAML inside the box. Only a refusal is counted.
  auto* box = new std::function<void()>(std::move(release));
  const bool queued = nitro::windows::enqueueOnUIThread([box] {
    const std::unique_ptr<std::function<void()>> owned(box);
    (*owned)();
  });
  if (!queued) {
    // The UI thread is gone (the process is exiting): leak the box on purpose rather than release XAML from here.
    WinContext::noteLeak();
  }
  return queued;
}

// ------------------------------------------------------------------------------------------- WinView
WinView::WinView(Kind kind)
    : _native(std::make_unique<NativeElement>()), _kind(kind), _displayScale(WinContext::scale()), _node(NLCreate(static_cast<float>(_displayScale))) {
  NLSetFrameCallback(_node, this, &WinView::onFrame);
  switch (kind) {
    case Kind::Container: {
      auto panel = winrt::make<winrt::NitroWin::implementation::NitroPanel>();
      winrt::get_self<winrt::NitroWin::implementation::NitroPanel>(panel)->owner = this;
      _native->panel = panel;
      _native->surface = panel;
      _native->element = panel;
      break;
    }
    case Kind::Label: {
      controls::TextBlock text;
      text.IsTextScaleFactorEnabled(false);
      text.HorizontalAlignment(mux::HorizontalAlignment::Stretch);
      text.VerticalAlignment(mux::VerticalAlignment::Center);
      controls::Grid surface;
      surface.Children().Append(text);
      _native->text = text;
      _native->surface = surface;
      _native->element = surface;
      break;
    }
    case Kind::Image: {
      controls::Image image;
      image.Stretch(media::Stretch::UniformToFill);
      controls::Grid surface;
      surface.Children().Append(image);
      _native->image = image;
      _native->surface = surface;
      _native->element = surface;
      break;
    }
    case Kind::Scroll: {
      // The children go into a panel as large as their frames reach, which the ScrollViewer scrolls.
      auto panel = winrt::make<winrt::NitroWin::implementation::NitroPanel>();
      winrt::get_self<winrt::NitroWin::implementation::NitroPanel>(panel)->owner = this;
      panel.HorizontalAlignment(mux::HorizontalAlignment::Left);
      panel.VerticalAlignment(mux::VerticalAlignment::Top);
      controls::ScrollViewer scroller;
      scroller.Content(panel);
      // The border goes on top, as a layer border does on iOS: content scrolls under it, never over it.
      controls::Border overlay;
      overlay.IsHitTestVisible(false);
      controls::Grid surface;
      surface.Children().Append(scroller);
      surface.Children().Append(overlay);
      _native->panel = panel;
      _native->scroller = scroller;
      _native->overlay = overlay;
      _native->surface = surface;
      _native->element = surface;
      break;
    }
    case Kind::Control: {
      controls::Grid surface;
      _native->surface = surface;
      _native->element = surface;
      break;
    }
    case Kind::TextInput: {
      controls::TextBox textBox;
      textBox.HorizontalAlignment(mux::HorizontalAlignment::Stretch);
      textBox.VerticalAlignment(mux::VerticalAlignment::Stretch);
      controls::Grid surface;
      surface.Children().Append(textBox);
      _native->textBox = textBox;
      _native->surface = surface;
      _native->element = surface;
      break;
    }
  }
  // Stretch: the parent panel arranges the element in its frame, and it takes that whole frame even when its content
  // wants less (a label stretched wider than its text keeps its background and alignment across the frame).
  _native->element.HorizontalAlignment(mux::HorizontalAlignment::Stretch);
  _native->element.VerticalAlignment(mux::VerticalAlignment::Stretch);
  WinContext::registerView(this);
}

WinView::~WinView() {
  WinContext::unregisterView(this);
  if (_native->panel != nullptr) {
    // An atomic store, not a XAML call: layout and UIA stop reaching this view right away.
    winrt::get_self<winrt::NitroWin::implementation::NitroPanel>(_native->panel)->owner = nullptr;
  }
  // Hermes destroys HybridObjects on its finalizer thread. XAML objects, and Starlight (not thread-safe), may only be
  // touched on the UI thread, so hand both over. A finalized view is already detached from its parent, so nothing lays
  // it out in the meantime.
  const bool hopped = !onUIThread();
  auto release = [native = std::shared_ptr<NativeElement>(std::move(_native)), node = _node, hopped]() mutable {
    WinContext::noteRelease(hopped, onUIThread());
    NLSetFrameCallback(node, nullptr, nullptr);
    NLSetMeasureCallback(node, nullptr, nullptr);
    // Removes the pointer handlers and stops the long-press timer.
    native->gestures.reset();
    if (native->panel != nullptr) {
      native->panel.Children().Clear();
    }
    NLDestroy(node);
    native.reset();
  };
  if (!hopped) {
    release();
  } else {
    releaseOnUIThread(std::move(release));
  }
}

void WinView::onFrame(void* context, float x, float y, float width, float height) {
  auto* view = static_cast<WinView*>(context);
  view->applyLayoutFrame(x, y, width, height);
  if (view->_sizeListeners != nullptr) {
    view->reportSize();
  }
}

ListenerSubscription WinView::addSizeListener(const Callback<void(const Size&)>& listener) {
  if (_sizeListeners == nullptr) {
    _sizeListeners = std::make_shared<std::map<int, Callback<void(const Size&)>>>();
  }
  if (_sizeListeners->empty()) {
    _reportedWidth = _frame.width;
    _reportedHeight = _frame.height;
  }
  const int id = _nextSizeListener++;
  _sizeListeners->emplace(id, listener);
  std::weak_ptr<std::map<int, Callback<void(const Size&)>>> weak = _sizeListeners;
  return ListenerSubscription(Callback<void()>::make([weak, id] {
    if (auto listeners = weak.lock()) {
      listeners->erase(id);
    }
  }));
}

void WinView::reportSize() {
  if (_sizeListeners->empty() || (_frame.width == _reportedWidth && _frame.height == _reportedHeight)) {
    return;
  }
  if (LayoutRequests::isRunning()) {
    // A pass native code asked for, which can run inside XAML's layout: a listener that updates React state would change
    // the tree XAML is measuring. The rest of the frames are applied by the time this runs.
    std::weak_ptr<WinView> weak = sharedView();
    nitro::windows::enqueueOnUIThread([weak] {
      if (auto self = weak.lock()) {
        self->reportSize();
      }
    });
    return;
  }
  _reportedWidth = _frame.width;
  _reportedHeight = _frame.height;
  const auto listeners = *_sizeListeners;
  for (const auto& [id, listener] : listeners) {
    try {
      listener.callSync(Size(_frame.width, _frame.height));
    } catch (...) {
      nitroui::UncaughtErrorReporter::report(ErrorSource::UICallback, std::current_exception());
    }
  }
}

void WinView::applyLayoutFrame(double x, double y, double width, double height) {
  const Frame next{x, y, width, height};
  if (next.x == _frame.x && next.y == _frame.y && next.width == _frame.width && next.height == _frame.height) {
    return;
  }
  const bool resized = next.width != _frame.width || next.height != _frame.height;
  _frame = next;
  if (resized && _clipsToBounds) {
    applyClip();
  }
  if (resized) {
    updateCenterPoint();
    if (_cornerRadius > 0) {
      applyCornerRadius();
    }
  }
  invalidateParentLayout();
  frameChanged();
}

void WinView::invalidateLayout() {
  NLMarkDirty(_node);
  LayoutRequests::add(*this);
}

void WinView::invalidateParentLayout() {
  if (auto parent = _parent.lock()) {
    parent->childLayoutChanged();
  }
  if (_native->panel != nullptr) {
    _native->panel.InvalidateMeasure();
  }
}

void WinView::childLayoutChanged() {
  if (_native->panel != nullptr) {
    _native->panel.InvalidateMeasure();
  }
}

void WinView::insertChildElement(uint32_t index, WinView& child) {
  _native->panel.Children().InsertAt(index, child._native->element);
}

void WinView::removeChildElement(uint32_t index, WinView&) {
  _native->panel.Children().RemoveAt(index);
}

std::optional<std::shared_ptr<HybridViewSpec>> WinView::getParent() {
  if (auto parent = _parent.lock()) {
    return std::static_pointer_cast<HybridViewSpec>(parent);
  }
  return std::nullopt;
}

EdgeInsets WinView::getSafeAreaInsets() {
  return EdgeInsets(0, 0, 0, 0);
}

double WinView::getLayoutNodePtr() {
  static_assert(sizeof(uintptr_t) == sizeof(double));
  return std::bit_cast<double>(reinterpret_cast<uintptr_t>(_node));
}

bool WinView::getClipsToBounds() {
  return _clipsToBounds;
}
void WinView::setClipsToBounds(bool clipsToBounds) {
  _clipsToBounds = clipsToBounds;
  applyClip();
}

void WinView::applyClip() {
  const mux::UIElement target = _native->clipped != nullptr ? _native->clipped : _native->element.as<mux::UIElement>();
  if (_clipsToBounds) {
    media::RectangleGeometry clip;
    clip.Rect({0, 0, static_cast<float>(_frame.width), static_cast<float>(_frame.height)});
    target.Clip(clip);
  } else {
    target.Clip(nullptr);
  }
}

std::optional<double> WinView::getBackgroundColor() {
  return _backgroundColor;
}
void WinView::setBackgroundColor(const std::optional<double>& color) {
  _backgroundColor = color;
  updateBackground(/*replaceGradient=*/true);
}

void WinView::setUsesSystemBackground(bool uses) {
  _usesSystemBackground = uses;
  updateBackground();
}

void WinView::themeChanged() {
  if (_usesSystemBackground && !_backgroundColor.has_value()) {
    updateBackground();
  }
}

void WinView::retainHitTestSurface() {
  if (++_hitTestSurfaceCount == 1) {
    try {
      updateBackground();
    } catch (...) {
      --_hitTestSurfaceCount;
      throw;
    }
  }
}

void WinView::releaseHitTestSurface() {
  if (_hitTestSurfaceCount > 0 && --_hitTestSurfaceCount == 0) {
    updateBackground();
  }
}

void WinView::updateBackground(bool replaceGradient) {
  if (_native->surface == nullptr) {
    return;
  }
  // A container applies its gradient directly. Changing input handlers must leave that brush in place.
  if (!replaceGradient) {
    if (auto fill = _native->surface.Background(); fill && fill.try_as<media::LinearGradientBrush>()) {
      return;
    }
  }
  // XAML skips empty space in a panel with a null background. A transparent brush still receives input.
  if (_backgroundColor.has_value()) {
    _native->surface.Background(toBrush(*_backgroundColor));
  } else if (_usesSystemBackground) {
    _native->surface.Background(toBrush(systemBackgroundColor(WinContext::isDark())));
  } else if (_hitTestSurfaceCount > 0 || hasGestures()) {
    _native->surface.Background(media::SolidColorBrush(winrt::Microsoft::UI::Colors::Transparent()));
  } else {
    _native->surface.Background(nullptr);
  }
}

double WinView::getOpacity() {
  return _opacity;
}
void WinView::setOpacity(double opacity) {
  _opacity = opacity;
  HybridAnimator::change(*this, AnimatedProperty::Opacity, {opacity, 0, 0});
}

std::optional<double> WinView::getBorderWidth() {
  return _borderWidth;
}
void WinView::setBorderWidth(const std::optional<double>& borderWidth) {
  _borderWidth = borderWidth;
  const auto thickness = mux::ThicknessHelper::FromUniformLength(borderWidth.value_or(0));
  if (_native->overlay != nullptr) {
    _native->overlay.BorderThickness(thickness);
  } else if (_native->surface != nullptr) {
    _native->surface.BorderThickness(thickness);
  }
  applyCornerRadius();
}

std::optional<double> WinView::getBorderColor() {
  return _borderColor;
}
void WinView::setBorderColor(const std::optional<double>& color) {
  _borderColor = color;
  const auto brush = color.has_value() ? toBrush(*color) : nullptr;
  if (_native->overlay != nullptr) {
    _native->overlay.BorderBrush(brush);
  } else if (_native->surface != nullptr) {
    _native->surface.BorderBrush(brush);
  }
}

static mux::CornerRadius cornerRadiusFor(double radius, const std::vector<Corner>& masked) {
  if (masked.empty()) {
    return mux::CornerRadiusHelper::FromUniformRadius(radius);
  }
  const auto has = [&](Corner corner) { return std::find(masked.begin(), masked.end(), corner) != masked.end() ? radius : 0.0; };
  return mux::CornerRadiusHelper::FromRadii(has(Corner::TOPLEFT), has(Corner::TOPRIGHT), has(Corner::BOTTOMRIGHT), has(Corner::BOTTOMLEFT));
}

double WinView::effectiveCornerRadius() const {
  // Core Animation caps the radius at half the view's shorter side, so a large radius (`rounded-full`) draws a pill.
  // WinUI caps it separately against half the width and half the height, which draws an ellipse on a view that is not
  // square, so cap it here once the view has a size. WinUI also draws the outer edge of a border half its width further
  // out, so a bordered view is capped that much lower.
  double capped = _cornerRadius;
  if (_frame.width > 0 && _frame.height > 0) {
    const double limit = std::min(_frame.width, _frame.height) / 2 - _borderWidth.value_or(0) / 2;
    capped = std::min(capped, std::max(0.0, limit));
  }
  return capped;
}

void WinView::applyCornerRadius() {
  const auto radius = cornerRadiusFor(effectiveCornerRadius(), _maskedCorners);
  if (_native->surface != nullptr) {
    _native->surface.CornerRadius(radius);
  }
  if (_native->overlay != nullptr) {
    _native->overlay.CornerRadius(radius);
  }
}

double WinView::getCornerRadius() {
  return _cornerRadius;
}
void WinView::setCornerRadius(double cornerRadius) {
  _cornerRadius = cornerRadius;
  applyCornerRadius();
}

std::vector<Corner> WinView::getMaskedCorners() {
  return _maskedCorners;
}
void WinView::setMaskedCorners(const std::vector<Corner>& maskedCorners) {
  _maskedCorners = maskedCorners;
  applyCornerRadius();
}
CornerCurve WinView::getCornerCurve() {
  return _cornerCurve;
}
void WinView::setCornerCurve(CornerCurve cornerCurve) {
  // XAML draws circular corners only.
  _cornerCurve = cornerCurve;
}

Point3D WinView::getTranslation() {
  return _translation;
}
void WinView::setTranslation(double x, double y, double z) {
  _translation = Point3D(x, y, z);
  HybridAnimator::change(*this, AnimatedProperty::Translation, {x, y, z});
  transformChanged();
}
Point3D WinView::getScale() {
  return _scale;
}
void WinView::setScale(double x, double y, double z) {
  if (!std::isfinite(x) || !std::isfinite(y) || !std::isfinite(z)) {
    throw std::invalid_argument("Invalid scale (" + std::to_string(x) + ", " + std::to_string(y) + ", " + std::to_string(z) +
                                "): expected finite numbers.");
  }
  _scale = Point3D(x, y, z);
  updateCenterPoint();
  HybridAnimator::change(*this, AnimatedProperty::Scale, {x, y, z});
  transformChanged();
}
double WinView::getRotation() {
  return _rotation;
}
void WinView::setRotation(double degrees) {
  if (!std::isfinite(degrees)) {
    throw std::invalid_argument("Invalid rotation " + std::to_string(degrees) + ": expected a finite number.");
  }
  _rotation = degrees;
  updateCenterPoint();
  HybridAnimator::change(*this, AnimatedProperty::Rotation, {degrees, 0, 0});
  transformChanged();
}
void WinView::updateCenterPoint() {
  // Scale and rotate around the center, like UIKit's default anchor point. Only views that are transformed need it.
  if (_scale.x == 1 && _scale.y == 1 && _scale.z == 1 && _rotation == 0) {
    return;
  }
  _native->element.CenterPoint(
      winrt::Windows::Foundation::Numerics::float3{static_cast<float>(_frame.width / 2), static_cast<float>(_frame.height / 2), 0});
}

bool WinView::getIsUserInteractionEnabled() {
  return _userInteractionEnabled;
}
void WinView::setIsUserInteractionEnabled(bool enabled) {
  _userInteractionEnabled = enabled;
  _native->element.IsHitTestVisible(enabled);
  if (_native->panel != nullptr) {
    winrt::get_self<winrt::NitroWin::implementation::NitroPanel>(_native->panel)->tappabilityChanged(isTappable());
  }
}

void WinView::setHidden(bool hidden) {
  _native->element.Visibility(hidden ? mux::Visibility::Collapsed : mux::Visibility::Visible);
}

Frame WinView::getFrame() {
  return _frame;
}

namespace {
using Corners = std::array<winrt::Windows::Foundation::Point, 4>;

void transformCorners(Corners& corners, const mux::Media::GeneralTransform& transform) {
  for (auto& corner : corners) {
    corner = transform.TransformPoint(corner);
  }
}

/**
 Takes `corners` from `element`'s own coordinates to its parent's, as XAML places it but with the translation, scale and
 rotation given (the ones shown mid-animation): scale, then rotation, both around its center point, then translation,
 then its layout offset.
 */
void placeInParent(Corners& corners, const mux::UIElement& element, const AnimatedValue& translation, const AnimatedValue& scale, double degrees) {
  const auto center = element.CenterPoint();
  const auto offset = element.ActualOffset();
  const double radians = degrees * std::numbers::pi / 180;
  const double cosine = std::cos(radians);
  const double sine = std::sin(radians);
  for (auto& corner : corners) {
    const double x = (corner.X - center.x) * scale.x;
    const double y = (corner.Y - center.y) * scale.y;
    corner.X = static_cast<float>(x * cosine - y * sine + center.x + translation.x + offset.x);
    corner.Y = static_cast<float>(x * sine + y * cosine + center.y + translation.y + offset.y);
  }
}

AnimatedValue asValue(winrt::Windows::Foundation::Numerics::float3 value) {
  return {value.x, value.y, value.z};
}

mux::UIElement parentElement(const mux::UIElement& element) {
  const auto parent = mux::Media::VisualTreeHelper::GetParent(element);
  return parent == nullptr ? nullptr : parent.try_as<mux::UIElement>();
}
} // namespace

Frame WinView::getFrameInWindow() {
  // The view's corners, through its own transforms and its ancestors': XAML's transforms have the values the views end
  // up with, so each view whose translation, scale or rotation is animating is placed with the values it shows now.
  const auto width = static_cast<float>(_frame.width);
  const auto height = static_cast<float>(_frame.height);
  Corners corners{{{0, 0}, {width, 0}, {0, height}, {width, height}}};
  // The element whose own coordinates the corners are in.
  mux::UIElement current = _native->element;
  for (auto view = sharedView(); view != nullptr; view = view->parentView()) {
    const auto translation = HybridAnimator::presentedWhileAnimating(*view, AnimatedProperty::Translation);
    const auto scale = HybridAnimator::presentedWhileAnimating(*view, AnimatedProperty::Scale);
    const auto rotation = HybridAnimator::presentedWhileAnimating(*view, AnimatedProperty::Rotation);
    if (!translation.has_value() && !scale.has_value() && !rotation.has_value()) {
      continue;
    }
    const auto& element = view->_native->element;
    if (current != element) {
      try {
        transformCorners(corners, current.TransformToVisual(element));
      } catch (const winrt::hresult_error&) {
        // Not in the same tree (a view taken out, or in another window's): its animated ancestors are not its own.
        break;
      }
    }
    placeInParent(corners, element, translation.value_or(asValue(element.Translation())), scale.value_or(asValue(element.Scale())),
                  rotation.has_value() ? rotation->x : element.Rotation());
    current = parentElement(element);
    if (current == nullptr) {
      break;
    }
  }
  if (current != nullptr) {
    try {
      transformCorners(corners, current.TransformToVisual(nullptr));
    } catch (const winrt::hresult_error&) {
      // Not in a live visual tree: relative to its topmost ancestor, placed in that one's parent.
      auto topmost = current;
      for (auto parent = parentElement(topmost); parent != nullptr; parent = parentElement(parent)) {
        topmost = parent;
      }
      if (topmost != current) {
        transformCorners(corners, current.TransformToVisual(topmost));
      }
      placeInParent(corners, topmost, asValue(topmost.Translation()), asValue(topmost.Scale()), topmost.Rotation());
    }
  }
  auto [minX, maxX] = std::minmax({corners[0].X, corners[1].X, corners[2].X, corners[3].X});
  auto [minY, maxY] = std::minmax({corners[0].Y, corners[1].Y, corners[2].Y, corners[3].Y});
  return Frame(minX, minY, maxX - minX, maxY - minY);
}

void WinView::setFrame(const Frame& frame) {
  applyLayoutFrame(frame.x, frame.y, frame.width, frame.height);
}

static std::shared_ptr<WinView> asWinView(const std::shared_ptr<HybridViewSpec>& view) {
  auto result = std::dynamic_pointer_cast<WinView>(view);
  if (result == nullptr) {
    throw std::invalid_argument("Only WinUI views can be added to a WinUI view.");
  }
  return result;
}

void WinView::setDisplayScale(double scale) {
  if (_displayScale == scale) {
    return;
  }
  _displayScale = scale;
  NLSetScale(_node, static_cast<float>(scale));
  scaleChanged();
  for (const auto& child : _children) {
    child->setDisplayScale(scale);
  }
}

void WinView::appendChild(const std::shared_ptr<HybridViewSpec>& child) {
  if (_native->panel == nullptr) {
    throw std::logic_error(std::string(typeName()) + " cannot have children.");
  }
  auto view = asWinView(child);
  // Like AppKit's addSubview: a view that has another parent (or this one) leaves it first.
  view->detachFromParent();
  view->setDisplayScale(_displayScale);
  view->_parent = sharedView();
  _children.push_back(view);
  insertChildElement(static_cast<uint32_t>(_children.size() - 1), *view);
  childrenChanged();
}

void WinView::insertBefore(const std::shared_ptr<HybridViewSpec>& child, const std::shared_ptr<HybridViewSpec>& beforeChild) {
  if (_native->panel == nullptr) {
    throw std::logic_error(std::string(typeName()) + " cannot have children.");
  }
  auto view = asWinView(child);
  auto before = asWinView(beforeChild);
  if (view == before) {
    return;
  }
  if (std::find(_children.begin(), _children.end(), before) == _children.end()) {
    throw std::invalid_argument("insertBefore: the reference view is not a child of this view.");
  }
  // Moving a view, from this parent or another one: detach it first.
  view->detachFromParent();
  view->setDisplayScale(_displayScale);
  auto position = std::find(_children.begin(), _children.end(), before);
  const auto index = static_cast<uint32_t>(position - _children.begin());
  view->_parent = sharedView();
  _children.insert(position, view);
  insertChildElement(index, *view);
  childrenChanged();
}

void WinView::removeChild(const std::shared_ptr<HybridViewSpec>& child) {
  auto view = asWinView(child);
  auto position = std::find(_children.begin(), _children.end(), view);
  if (position == _children.end()) {
    return;
  }
  const auto index = static_cast<uint32_t>(position - _children.begin());
  _children.erase(position);
  {
    const GestureTracker::Removal removal;
    removeChildElement(index, *view);
  }
  view->_parent.reset();
  // A press on the removed views never ends for them: their pointers' sequences end (Cancelled) for every view, from a
  // task queued now, before anything below can throw.
  GestureTracker::detached(*view);
  childrenChanged();
}

void WinView::detachFromParent() {
  if (auto parent = _parent.lock()) {
    parent->removeChild(sharedView());
  }
}

void WinView::afterUpdate() {}

void WinView::setGestureRecognizers(const std::optional<std::vector<std::shared_ptr<HybridGestureRecognizerSpec>>>& recognizers) {
  std::vector<std::shared_ptr<HybridTapGestureRecognizer>> taps;
  std::vector<std::shared_ptr<HybridLongPressGestureRecognizer>> longPresses;
  std::vector<std::shared_ptr<HybridPanGestureRecognizer>> pans;
  if (recognizers.has_value()) {
    for (const auto& recognizer : *recognizers) {
      if (auto tap = std::dynamic_pointer_cast<HybridTapGestureRecognizer>(recognizer)) {
        taps.push_back(tap);
      } else if (auto longPress = std::dynamic_pointer_cast<HybridLongPressGestureRecognizer>(recognizer)) {
        longPresses.push_back(longPress);
      } else if (auto pan = std::dynamic_pointer_cast<HybridPanGestureRecognizer>(recognizer)) {
        pans.push_back(pan);
      } else {
        throw std::runtime_error("This gesture recognizer has no Windows implementation");
      }
    }
  }
  const auto previous = this->recognizers();
  _taps = std::move(taps);
  _longPresses = std::move(longPresses);
  _pans = std::move(pans);
  for (const auto& recognizer : previous) {
    if (recognizer->_view.lock().get() == this) {
      recognizer->_view.reset();
    }
  }
  for (const auto& recognizer : this->recognizers()) {
    recognizer->_view = sharedView();
  }
  GestureTracker::recognizersReplaced(*this, previous);
  updateHitTesting();
  if (hasGestures()) {
    GestureTracker::attach(*this);
  }
}

void WinView::updateHitTesting() {
  updateBackground();
  if (_native->panel == nullptr) {
    return;
  }
  auto* panel = winrt::get_self<winrt::NitroWin::implementation::NitroPanel>(_native->panel);
  panel->setHandCursor(!_taps.empty());
  if (!_taps.empty()) {
    mux::Automation::AutomationProperties::SetName(_native->panel, toHString(accessibleText()));
  } else {
    _native->panel.ClearValue(mux::Automation::AutomationProperties::NameProperty());
  }
  // The panel's automation peer reads the tappability when UIA asks; tell clients that cached the old answer.
  panel->tappabilityChanged(isTappable());
}

bool WinView::isTappable() const {
  return !_taps.empty() && _userInteractionEnabled;
}

void WinView::fireTap() {
  auto self = sharedView();
  auto taps = _taps;
  for (auto& tap : taps) {
    if (!tap->getIsEnabled()) {
      continue;
    }
    try {
      tap->fire(self);
    } catch (...) {
      // A throwing JS handler must not unwind into XAML's event dispatch.
      nitroui::UncaughtErrorReporter::report(ErrorSource::UICallback, std::current_exception());
    }
  }
}

std::string WinView::accessibleText() const {
  std::string text = ownText();
  for (const auto& child : _children) {
    const auto childText = child->accessibleText();
    if (childText.empty()) {
      continue;
    }
    if (!text.empty()) {
      text += ' ';
    }
    text += childText;
  }
  return text;
}

void WinView::accessibleTextChanged() {
  for (auto view = sharedView(); view != nullptr; view = view->_parent.lock()) {
    if (!view->isTappable()) {
      continue;
    }
    // The panel carries the name and the peer (updateHitTesting); a tab container's element is a Grid around it.
    const mux::FrameworkElement element = view->_native->panel != nullptr ? view->_native->panel.as<mux::FrameworkElement>() : view->_native->element;
    const auto previous = mux::Automation::AutomationProperties::GetName(element);
    const auto name = toHString(view->accessibleText());
    if (name == previous) {
      continue;
    }
    mux::Automation::AutomationProperties::SetName(element, name);
    // Screen readers that show the button's name learn about the new text.
    if (auto peer = mux::Automation::Peers::FrameworkElementAutomationPeer::FromElement(element)) {
      peer.RaisePropertyChangedEvent(mux::Automation::AutomationElementIdentifiers::NameProperty(), winrt::box_value(previous), winrt::box_value(name));
    }
  }
}

} // namespace margelo::nitro::renderer
