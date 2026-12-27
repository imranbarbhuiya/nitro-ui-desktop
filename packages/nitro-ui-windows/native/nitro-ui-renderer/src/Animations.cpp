#include "NativeElement.hpp"
#include <NitroUIErrors/UncaughtErrorReporter.hpp>
#include <NitroUIRenderer/HybridAnimator.hpp>
#include <NitroUIRenderer/WinView.hpp>
#include <winrt/Microsoft.UI.Composition.h>
#include <algorithm>
#include <chrono>
#include <cmath>
#include <limits>
#include <stdexcept>
#include <string>

namespace margelo::nitro::renderer {

namespace mc = winrt::Microsoft::UI::Composition;
using winrt::Windows::Foundation::Numerics::float2;
using winrt::Windows::Foundation::Numerics::float3;

/** One property of one view that an animator animates. */
struct AnimationEntry {
  std::weak_ptr<WinView> view;
  AnimatedProperty property = AnimatedProperty::Opacity;
  /** Where the view was on screen when the run started, and the new value. */
  AnimatedValue from;
  AnimatedValue to;
  /** Where a paused run holds the view. */
  AnimatedValue paused;
  /** The Composition animation while it runs. */
  mc::CompositionAnimation animation{nullptr};
};

/** A run's scoped batch, kept until it reports. */
struct AnimationBatch {
  mc::CompositionScopedBatch batch{nullptr};
};

namespace {

/**
 How long after the end of its duration a run waits at most for Composition to report its animations done. Composition
 can start a run's animations late (the frame that starts them drawn late, a few hundred milliseconds when a screen has
 just been shown), and the report comes after their end; this is only for a report that does not come.
 */
constexpr double kBatchGraceMs = 1000;

double nowMs() {
  return std::chrono::duration<double, std::milli>(std::chrono::steady_clock::now().time_since_epoch()).count();
}

void report() {
  nitroui::UncaughtErrorReporter::report(ErrorSource::UICallback, std::current_exception());
}

AnimatedValue lerp(const AnimatedValue& from, const AnimatedValue& to, double progress) {
  return {from.x + (to.x - from.x) * progress, from.y + (to.y - from.y) * progress, from.z + (to.z - from.z) * progress};
}

float3 toFloat3(const AnimatedValue& value) {
  return {static_cast<float>(value.x), static_cast<float>(value.y), static_cast<float>(value.z)};
}

const wchar_t* targetName(AnimatedProperty property) {
  switch (property) {
    case AnimatedProperty::Opacity:
      return L"Opacity";
    case AnimatedProperty::Translation:
      return L"Translation";
    case AnimatedProperty::Scale:
      return L"Scale";
    case AnimatedProperty::Rotation:
      return L"Rotation";
  }
  return L"Opacity";
}

bool isScalar(AnimatedProperty property) {
  return property == AnimatedProperty::Opacity || property == AnimatedProperty::Rotation;
}

/** Shows `value` on the element, without an animation. */
void show(WinView& view, AnimatedProperty property, const AnimatedValue& value) {
  const auto& element = view.native().element;
  switch (property) {
    case AnimatedProperty::Opacity:
      element.Opacity(value.x);
      break;
    case AnimatedProperty::Translation:
      element.Translation(toFloat3(value));
      break;
    case AnimatedProperty::Scale:
      element.Scale(toFloat3(value));
      break;
    case AnimatedProperty::Rotation:
      element.Rotation(static_cast<float>(value.x));
      break;
  }
}

/** What the element shows when no animation runs on `property`. */
AnimatedValue shown(WinView& view, AnimatedProperty property) {
  const auto& element = view.native().element;
  switch (property) {
    case AnimatedProperty::Opacity:
      return {element.Opacity(), 0, 0};
    case AnimatedProperty::Translation: {
      const auto value = element.Translation();
      return {value.x, value.y, value.z};
    }
    case AnimatedProperty::Scale: {
      const auto value = element.Scale();
      return {value.x, value.y, value.z};
    }
    case AnimatedProperty::Rotation:
      return {element.Rotation(), 0, 0};
  }
  return {};
}

void stopOnElement(AnimationEntry& entry, WinView& view) {
  if (entry.animation != nullptr) {
    try {
      view.native().element.StopAnimation(entry.animation);
    } catch (const winrt::hresult_error&) {
      // Not running any more.
    }
    entry.animation = nullptr;
  }
}

/** UIKit's timing curves as cubic Béziers: x(t) is time, y(t) progress. */
double bezier(double x, double x1, double y1, double x2, double y2) {
  const auto at = [](double t, double a, double b) {
    return 3 * (1 - t) * (1 - t) * t * a + 3 * (1 - t) * t * t * b + t * t * t;
  };
  double low = 0;
  double high = 1;
  double t = x;
  for (int index = 0; index < 48; ++index) {
    const double value = at(t, x1, x2);
    if (std::abs(value - x) < 1e-7) {
      break;
    }
    (value < x ? low : high) = t;
    t = (low + high) / 2;
  }
  return at(t, y1, y2);
}

struct BezierPoints {
  float x1, y1, x2, y2;
};

std::optional<BezierPoints> curvePoints(AnimationCurve curve) {
  switch (curve) {
    case AnimationCurve::EASEIN:
      return BezierPoints{0.42f, 0, 1, 1};
    case AnimationCurve::EASEOUT:
      return BezierPoints{0, 0, 0.58f, 1};
    case AnimationCurve::EASEINOUT:
      return BezierPoints{0.42f, 0, 0.58f, 1};
    case AnimationCurve::LINEAR:
      break;
  }
  return std::nullopt;
}

} // namespace

// ------------------------------------------------------------------------------------------- registry
/** Animators that are pending, running or paused, the timer that starts and ends them, and the counters. UI thread. */
struct AnimationRegistry {
  static std::vector<std::shared_ptr<HybridAnimator>>& held() {
    static std::vector<std::shared_ptr<HybridAnimator>> animators;
    return animators;
  }
  static winrt::Microsoft::UI::Dispatching::DispatcherQueueTimer& timer() {
    static winrt::Microsoft::UI::Dispatching::DispatcherQueueTimer instance{nullptr};
    return instance;
  }
  static winrt::event_token& tickToken() {
    static winrt::event_token token{};
    return token;
  }
  /** The animator whose `animations` callback is running (the innermost one). */
  static inline HybridAnimator* recording = nullptr;
  static inline size_t started = 0;
  static inline size_t completed = 0;
  static inline double lastEndLateMs = 0;
  static inline size_t endedByBatch = 0;
  static inline size_t endedByGrace = 0;
  /**
   A Rendering handler while a run is past its duration and waits for Composition's report: XAML then draws every
   frame, and the report comes with the next one (without it, it can wait for whatever draws next).
   */
  static inline winrt::event_token renderingToken{};
  static inline bool drawing = false;
  static inline std::function<void()> endedHook;
  static inline std::optional<bool> enabledOverride;
  /** Set at shutdown: from then on changes apply at once, and no timer is created again. */
  static inline bool closed = false;

  static void hold(HybridAnimator& animator) {
    auto& list = held();
    if (std::none_of(list.begin(), list.end(), [&](const auto& item) { return item.get() == &animator; })) {
      list.push_back(std::dynamic_pointer_cast<HybridAnimator>(animator.shared_from_this()));
    }
  }
  /** Lets go of `animator`; the caller keeps it alive until it returned. */
  static void drop(HybridAnimator& animator) {
    std::erase_if(held(), [&](const auto& item) { return item.get() == &animator; });
  }

  /** The running or paused animation of `property` on `view`, and its animator. */
  static AnimationEntry* find(WinView& view, AnimatedProperty property, HybridAnimator** owner) {
    for (const auto& animator : held()) {
      if (animator->_phase != HybridAnimator::Phase::Running && animator->_phase != HybridAnimator::Phase::Paused) {
        continue;
      }
      for (const auto& entry : animator->_entries) {
        if (entry->property == property && entry->view.lock().get() == &view) {
          *owner = animator.get();
          return entry.get();
        }
      }
    }
    return nullptr;
  }

  /** Where `view` shows `property` now, mid-animation too. */
  static AnimatedValue presented(WinView& view, AnimatedProperty property) {
    HybridAnimator* owner = nullptr;
    if (auto* entry = find(view, property, &owner)) {
      return owner->_phase == HybridAnimator::Phase::Paused ? entry->paused : owner->sample(*entry, owner->elapsedSeconds());
    }
    return shown(view, property);
  }

  /** Stops the animation of `property` on `view`, if there is one: a newer value takes over. */
  static void takeOver(WinView& view, AnimatedProperty property) {
    HybridAnimator* owner = nullptr;
    if (auto* entry = find(view, property, &owner)) {
      auto keep = std::dynamic_pointer_cast<HybridAnimator>(owner->shared_from_this());
      stopOnElement(*entry, view);
      owner->release(entry);
    }
  }

  static bool enabled() {
    if (enabledOverride.has_value()) {
      return *enabledOverride;
    }
    try {
      return winrt::Windows::UI::ViewManagement::UISettings().AnimationsEnabled();
    } catch (const winrt::hresult_error&) {
      return true;
    }
  }

  /** Sets the timer to the next delayed start or end of a run. */
  static void schedule() {
    if (closed) {
      return;
    }
    double next = std::numeric_limits<double>::infinity();
    for (const auto& animator : held()) {
      if (animator->_phase == HybridAnimator::Phase::Pending || animator->_phase == HybridAnimator::Phase::Running) {
        next = std::min(next, animator->_deadline);
      }
    }
    auto& instance = timer();
    if (!std::isfinite(next)) {
      if (instance != nullptr) {
        instance.Stop();
      }
      return;
    }
    if (instance == nullptr) {
      instance = winrt::Microsoft::UI::Dispatching::DispatcherQueue::GetForCurrentThread().CreateTimer();
      instance.IsRepeating(false);
      tickToken() = instance.Tick([](auto&&, auto&&) {
        try {
          tick();
        } catch (...) {
          report();
        }
      });
    }
    instance.Stop();
    const double wait = std::max(0.0, next - nowMs());
    instance.Interval(winrt::Windows::Foundation::TimeSpan(static_cast<int64_t>(wait * 10'000)));
    instance.Start();
  }

  /** Keeps XAML drawing while a run is past its duration and waits for Composition's report, and stops after. */
  static void keepDrawing() {
    const bool waiting = !closed && std::any_of(held().begin(), held().end(), [](const auto& animator) {
      return animator->_phase == HybridAnimator::Phase::Running && nowMs() + 0.5 >= animator->_runEnd;
    });
    if (waiting == drawing) {
      return;
    }
    // Set once the handler is added or removed: a failed removal leaves it there, to be removed again next time.
    try {
      if (waiting) {
        renderingToken = mux::Media::CompositionTarget::Rendering([](auto&&, auto&&) {
          try {
            keepDrawing();
          } catch (...) {
            report();
          }
        });
      } else {
        mux::Media::CompositionTarget::Rendering(renderingToken);
      }
      drawing = waiting;
    } catch (const winrt::hresult_error&) {
      report();
    }
  }

  static void tick() {
    const double now = nowMs() + 0.5;
    // A copy: starting or finishing one may add, finish or release others.
    const auto animators = held();
    for (const auto& animator : animators) {
      if (animator->_deadline > now) {
        continue;
      }
      if (animator->_phase == HybridAnimator::Phase::Pending) {
        animator->run();
      } else if (animator->_phase == HybridAnimator::Phase::Running) {
        animator->reachedEnd();
      }
    }
    schedule();
    keepDrawing();
  }
};

// ------------------------------------------------------------------------------------------- animator
std::optional<AnimatedValue> HybridAnimator::presentedWhileAnimating(WinView& view, AnimatedProperty property) {
  HybridAnimator* owner = nullptr;
  if (AnimationRegistry::find(view, property, &owner) == nullptr) {
    return std::nullopt;
  }
  return AnimationRegistry::presented(view, property);
}

HybridAnimator::HybridAnimator(double duration, AnimationCurve curve, std::optional<double> dampingRatio, const Callback<void()>& animations)
    : _duration(duration), _curve(curve), _dampingRatio(dampingRatio), _animations(animations) {}

// Only an idle, stopped or completed animator is released (the registry holds the others), and those hold no XAML:
// any thread may finalize it.
HybridAnimator::~HybridAnimator() = default;

void HybridAnimator::startAnimation(const std::optional<double>& afterDelay) {
  const double delay = afterDelay.value_or(0);
  if (!std::isfinite(delay) || delay < 0) {
    throw std::invalid_argument("Animation delay must be a nonnegative finite number, got " + std::to_string(delay) + ".");
  }
  switch (_phase) {
    case Phase::Done:
    case Phase::Running:
      return;
    case Phase::Paused: {
      // Resumes from where it paused, on the same curve.
      _runStart = nowMs();
      beginBatch();
      std::vector<std::unique_ptr<AnimationEntry>> playing;
      for (auto& entry : _entries) {
        if (play(*entry, _elapsedBefore)) {
          playing.push_back(std::move(entry));
        }
      }
      _entries = std::move(playing);
      _phase = Phase::Running;
      endBatch();
      if (_entries.empty()) {
        finish();
        return;
      }
      _runEnd = _runStart + (_duration - _elapsedBefore) * 1000;
      _deadline = _runEnd;
      AnimationRegistry::schedule();
      return;
    }
    case Phase::Idle:
    case Phase::Pending:
      if (delay > 0 && !AnimationRegistry::closed) {
        _phase = Phase::Pending;
        _deadline = nowMs() + delay * 1000;
        AnimationRegistry::hold(*this);
        AnimationRegistry::schedule();
        return;
      }
      run();
      return;
  }
}

void HybridAnimator::pauseAnimation() {
  if (_phase != Phase::Running) {
    return;
  }
  const double elapsed = elapsedSeconds();
  for (auto& entry : _entries) {
    entry->paused = sample(*entry, elapsed);
    if (auto view = entry->view.lock()) {
      stopOnElement(*entry, *view);
      show(*view, entry->property, entry->paused);
    }
  }
  _elapsedBefore = elapsed;
  _phase = Phase::Paused;
  // The stopped animations' batch reports now: not the end of the run.
  ++_generation;
  _batch.reset();
  AnimationRegistry::schedule();
}

void HybridAnimator::stopAnimation(const std::optional<bool>& withoutFinishing) {
  if (_phase == Phase::Done || _phase == Phase::Idle) {
    // Never started: there is nothing to stop, and startAnimation still runs it.
    return;
  }
  if (AnimationRegistry::recording == this) {
    // Stopped from its own animations callback, before anything moved: the changes recorded so far apply now, or with
    // withoutFinishing the views stay (and report) where they are.
    const bool inPlace = withoutFinishing.value_or(false);
    auto recorded = std::move(_recorded);
    _recorded.clear();
    for (auto& entry : recorded) {
      auto view = entry->view.lock();
      if (view == nullptr) {
        continue;
      }
      AnimationRegistry::takeOver(*view, entry->property);
      show(*view, entry->property, inPlace ? entry->from : entry->to);
      if (inPlace) {
        view->setAnimatedModel(entry->property, entry->from);
      }
    }
  } else if (_ran) {
    // In place: the views keep (and report) where they are now. Otherwise they end at the new values.
    const bool inPlace = withoutFinishing.value_or(false);
    const double elapsed = elapsedSeconds();
    for (auto& entry : _entries) {
      auto view = entry->view.lock();
      if (view == nullptr) {
        continue;
      }
      const auto value = !inPlace ? entry->to : _phase == Phase::Paused ? entry->paused : sample(*entry, elapsed);
      stopOnElement(*entry, *view);
      show(*view, entry->property, value);
      if (inPlace) {
        view->setAnimatedModel(entry->property, value);
      }
    }
  }
  finish();
}

void HybridAnimator::run() {
  auto keep = std::dynamic_pointer_cast<HybridAnimator>(shared_from_this());
  _phase = Phase::Running;
  _ran = true;
  ++AnimationRegistry::started;
  auto* previous = AnimationRegistry::recording;
  AnimationRegistry::recording = this;
  // Taken out first: the callback may stop this animator, and finish() must not destroy the callback while it runs.
  auto animations = std::exchange(_animations, std::nullopt);
  try {
    if (animations.has_value()) {
      animations->callSync();
    }
  } catch (...) {
    // The changes made before the throw still animate.
    report();
  }
  AnimationRegistry::recording = previous;

  auto recorded = std::move(_recorded);
  _recorded.clear();
  const bool animates = _phase == Phase::Running && _duration > 0 && !AnimationRegistry::closed && AnimationRegistry::enabled();
  _runStart = nowMs();
  _elapsedBefore = 0;
  if (animates) {
    beginBatch();
  }
  for (auto& entry : recorded) {
    auto view = entry->view.lock();
    if (view == nullptr) {
      continue;
    }
    AnimationRegistry::takeOver(*view, entry->property);
    if (!animates || !play(*entry, 0)) {
      show(*view, entry->property, entry->to);
      continue;
    }
    _entries.push_back(std::move(entry));
  }
  endBatch();
  if (_phase != Phase::Running || _entries.empty()) {
    // Stopped from its own callback, nothing to animate, animation effects off or a zero duration.
    finish();
    return;
  }
  _runEnd = _runStart + _duration * 1000;
  _deadline = _runEnd;
  AnimationRegistry::hold(*this);
  AnimationRegistry::schedule();
}

void HybridAnimator::finish() {
  if (_phase == Phase::Done) {
    return;
  }
  _phase = Phase::Done;
  ++_generation;
  _batch.reset();
  if (_ran) {
    ++AnimationRegistry::completed;
  }
  // The views whose transform stops animating hear of it once this run no longer counts as animating them.
  std::vector<std::shared_ptr<WinView>> turned;
  for (const auto& entry : _entries) {
    if (entry->property != AnimatedProperty::Opacity) {
      if (auto view = entry->view.lock(); view != nullptr && std::find(turned.begin(), turned.end(), view) == turned.end()) {
        turned.push_back(std::move(view));
      }
    }
  }
  _entries.clear();
  _recorded.clear();
  _animations.reset();
  // Last: dropped, this animator may be gone.
  const bool closed = AnimationRegistry::closed;
  AnimationRegistry::drop(*this);
  if (!closed) {
    for (const auto& view : turned) {
      view->transformChanged();
    }
  }
}

void HybridAnimator::beginBatch() {
  ++_generation;
  _batchDone = false;
  _batch.reset();
  try {
    auto holder = std::make_shared<AnimationBatch>();
    holder->batch = mux::Media::CompositionTarget::GetCompositorForCurrentThread().CreateScopedBatch(mc::CompositionBatchTypes::Animation);
    _batch = std::move(holder);
  } catch (const winrt::hresult_error&) {
    // No report to wait for: the run ends at its duration's end.
    report();
    _batchDone = true;
  }
}

void HybridAnimator::endBatch() {
  if (_batch == nullptr) {
    return;
  }
  try {
    std::weak_ptr<HybridAnimator> weak = std::dynamic_pointer_cast<HybridAnimator>(shared_from_this());
    _batch->batch.Completed([weak, generation = _generation](auto&&, auto&&) {
      if (auto self = weak.lock()) {
        try {
          self->batchCompleted(generation);
        } catch (...) {
          report();
        }
      }
    });
    _batch->batch.End();
  } catch (const winrt::hresult_error&) {
    report();
    _batch.reset();
    _batchDone = true;
  }
}

void HybridAnimator::batchCompleted(uint64_t generation) {
  if (generation != _generation || _phase != Phase::Running) {
    return;
  }
  _batchDone = true;
  if (nowMs() + 0.5 < _runEnd) {
    // Done before the duration is over: something stopped the animations early, or the batch did not get them. Nothing
    // more is drawn for them, and the run ends with its duration, not at the grace period's end.
    return;
  }
  reachedEnd();
  AnimationRegistry::schedule();
  AnimationRegistry::keepDrawing();
}

void HybridAnimator::reachedEnd() {
  const double now = nowMs();
  if (!_batchDone && now + 0.5 < _runEnd + kBatchGraceMs) {
    // The duration is over, but Composition has not drawn the end yet: it started a frame or so after the run.
    _deadline = _runEnd + kBatchGraceMs;
    return;
  }
  AnimationRegistry::lastEndLateMs = now - _runEnd;
  ++(_batchDone ? AnimationRegistry::endedByBatch : AnimationRegistry::endedByGrace);
  if (AnimationRegistry::endedHook) {
    AnimationRegistry::endedHook();
  }
  finish();
}

void HybridAnimator::release(AnimationEntry* entry) {
  std::erase_if(_entries, [entry](const auto& item) { return item.get() == entry; });
  if (_entries.empty() && (_phase == Phase::Running || _phase == Phase::Paused)) {
    finish();
  }
}

double HybridAnimator::elapsedSeconds() const {
  if (_phase != Phase::Running) {
    return _elapsedBefore;
  }
  return std::clamp(_elapsedBefore + (nowMs() - _runStart) / 1000, 0.0, _duration);
}

double HybridAnimator::progress(double seconds) const {
  if (_duration <= 0 || seconds >= _duration) {
    return 1;
  }
  const double t = std::max(0.0, seconds);
  if (_dampingRatio.has_value()) {
    // UIKit's spring with a duration: the natural frequency lets it settle to about 0.1% by the end.
    const double zeta = std::clamp(*_dampingRatio, 0.01, 1.0);
    if (zeta < 1) {
      const double omega = 6.907755 / (zeta * _duration);
      const double damped = omega * std::sqrt(1 - zeta * zeta);
      return 1 - std::exp(-zeta * omega * t) * (std::cos(damped * t) + zeta * omega / damped * std::sin(damped * t));
    }
    const double omega = 9.233 / _duration;
    return 1 - std::exp(-omega * t) * (1 + omega * t);
  }
  const double x = t / _duration;
  if (const auto points = curvePoints(_curve)) {
    return bezier(x, points->x1, points->y1, points->x2, points->y2);
  }
  return x;
}

AnimatedValue HybridAnimator::sample(const AnimationEntry& entry, double seconds) const {
  return lerp(entry.from, entry.to, progress(seconds));
}

bool HybridAnimator::play(AnimationEntry& entry, double fromSeconds) {
  auto view = entry.view.lock();
  if (view == nullptr) {
    return false;
  }
  const double remaining = _duration - fromSeconds;
  if (remaining <= 0) {
    show(*view, entry.property, entry.to);
    return false;
  }
  try {
    // The element's own value is the new one at once; the animation shows the way there on top of it.
    show(*view, entry.property, entry.to);
    const auto compositor = mux::Media::CompositionTarget::GetCompositorForCurrentThread();
    const auto linear = compositor.CreateLinearEasingFunction();
    mc::KeyFrameAnimation animation{nullptr};
    mc::ScalarKeyFrameAnimation scalar{nullptr};
    mc::Vector3KeyFrameAnimation vector{nullptr};
    if (isScalar(entry.property)) {
      scalar = compositor.CreateScalarKeyFrameAnimation();
      animation = scalar;
    } else {
      vector = compositor.CreateVector3KeyFrameAnimation();
      animation = vector;
    }
    const auto insert = [&](double key, const AnimatedValue& value, const mc::CompositionEasingFunction& easing) {
      if (scalar != nullptr) {
        scalar.InsertKeyFrame(static_cast<float>(key), static_cast<float>(value.x), easing);
      } else {
        vector.InsertKeyFrame(static_cast<float>(key), toFloat3(value), easing);
      }
    };
    insert(0, sample(entry, fromSeconds), linear);
    const auto points = curvePoints(_curve);
    if (fromSeconds == 0 && !_dampingRatio.has_value()) {
      // A whole timing curve: one keyframe with the curve's own Bézier.
      insert(1, entry.to,
             points.has_value() ? mc::CompositionEasingFunction(compositor.CreateCubicBezierEasingFunction(float2{points->x1, points->y1},
                                                                                                         float2{points->x2, points->y2}))
                                : mc::CompositionEasingFunction(linear));
    } else {
      // A spring, or the rest of a paused run: keyframes along the same path, about one per frame.
      const int steps = std::clamp(static_cast<int>(std::ceil(remaining * 60)), 1, 240);
      for (int index = 1; index <= steps; ++index) {
        const double key = static_cast<double>(index) / steps;
        insert(key, index == steps ? entry.to : sample(entry, fromSeconds + remaining * key), linear);
      }
    }
    animation.Duration(winrt::Windows::Foundation::TimeSpan(static_cast<int64_t>(remaining * 10'000'000)));
    animation.StopBehavior(mc::AnimationStopBehavior::SetToFinalValue);
    animation.Target(targetName(entry.property));
    view->native().element.StartAnimation(animation);
    entry.animation = animation;
    return true;
  } catch (const winrt::hresult_error&) {
    report();
    return false;
  }
}

void HybridAnimator::record(WinView& view, AnimatedProperty property, AnimatedValue value) {
  for (auto& entry : _recorded) {
    if (entry->property == property && entry->view.lock().get() == &view) {
      // Set twice in one callback: from where it was before the first change, to the last value.
      entry->to = value;
      return;
    }
  }
  auto entry = std::make_unique<AnimationEntry>();
  entry->view = view.sharedView();
  entry->property = property;
  entry->from = AnimationRegistry::presented(view, property);
  entry->to = value;
  _recorded.push_back(std::move(entry));
}

void HybridAnimator::change(WinView& view, AnimatedProperty property, AnimatedValue value) {
  if (auto* recording = AnimationRegistry::recording; recording != nullptr && recording->_phase == Phase::Running) {
    recording->record(view, property, value);
    return;
  }
  AnimationRegistry::takeOver(view, property);
  show(view, property, value);
}

void HybridAnimator::finishAll(bool reopen) {
  AnimationRegistry::closed = true;
  const auto animators = AnimationRegistry::held();
  for (const auto& animator : animators) {
    animator->finish();
  }
  AnimationRegistry::held().clear();
  AnimationRegistry::recording = nullptr;
  if (auto& timer = AnimationRegistry::timer(); timer != nullptr) {
    timer.Stop();
    timer.Tick(AnimationRegistry::tickToken());
    timer = nullptr;
  }
  AnimationRegistry::keepDrawing();
  AnimationRegistry::closed = !reopen;
}

bool HybridAnimator::animationsEnabled() {
  return AnimationRegistry::enabled();
}

void HybridAnimator::onRunEndedForTesting(std::function<void()> hook) {
  AnimationRegistry::endedHook = std::move(hook);
}

HybridAnimator::Stats HybridAnimator::stats() {
  return {AnimationRegistry::started, AnimationRegistry::completed, AnimationRegistry::held().size(), AnimationRegistry::lastEndLateMs,
          AnimationRegistry::endedByBatch, AnimationRegistry::endedByGrace};
}

void HybridAnimator::overrideAnimationsEnabled(std::optional<bool> enabled) {
  AnimationRegistry::enabledOverride = enabled;
}

// ------------------------------------------------------------------------------------------- view
std::shared_ptr<HybridAnimatorSpec> WinView::animate(double duration, AnimationCurve curve, const Callback<void()>& animations) {
  if (!std::isfinite(duration) || duration < 0) {
    throw std::invalid_argument("Animation duration must be a nonnegative finite number, got " + std::to_string(duration) + ".");
  }
  return std::make_shared<HybridAnimator>(duration, curve, std::nullopt, animations);
}

std::shared_ptr<HybridAnimatorSpec> WinView::animateSpring(double duration, double dampingRatio, const Callback<void()>& animations) {
  if (!std::isfinite(duration) || duration < 0) {
    throw std::invalid_argument("Spring animation duration must be a nonnegative finite number, got " + std::to_string(duration) + ".");
  }
  if (!std::isfinite(dampingRatio) || dampingRatio <= 0) {
    throw std::invalid_argument("Spring dampingRatio must be a positive finite number, got " + std::to_string(dampingRatio) + ".");
  }
  return std::make_shared<HybridAnimator>(duration, AnimationCurve::LINEAR, dampingRatio, animations);
}

void WinView::setAnimatedModel(AnimatedProperty property, const AnimatedValue& value) {
  switch (property) {
    case AnimatedProperty::Opacity:
      _opacity = value.x;
      break;
    case AnimatedProperty::Translation:
      _translation = Point3D(value.x, value.y, value.z);
      break;
    case AnimatedProperty::Scale:
      _scale = Point3D(value.x, value.y, value.z);
      break;
    case AnimatedProperty::Rotation:
      _rotation = value.x;
      break;
  }
  if (property != AnimatedProperty::Opacity) {
    transformChanged();
  }
}

bool WinView::isTransformed() {
  const double scale = displayScale();
  const auto offGrid = [scale](double points) { return std::abs(points * scale - std::round(points * scale)) > 1e-3; };
  HybridAnimator* owner = nullptr;
  return _scale.x != 1 || _scale.y != 1 || _scale.z != 1 || _rotation != 0 || offGrid(_translation.x) || offGrid(_translation.y) ||
         AnimationRegistry::find(*this, AnimatedProperty::Scale, &owner) != nullptr || AnimationRegistry::find(*this, AnimatedProperty::Rotation, &owner) != nullptr ||
         AnimationRegistry::find(*this, AnimatedProperty::Translation, &owner) != nullptr;
}

} // namespace margelo::nitro::renderer
