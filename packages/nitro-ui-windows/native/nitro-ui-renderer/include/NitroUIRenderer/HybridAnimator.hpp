#pragma once

#include <NitroUIRenderer/AnimationCurve.hpp>
#include <NitroUIRenderer/HybridAnimatorSpec.hpp>
#include <memory>
#include <optional>
#include <vector>

namespace margelo::nitro::renderer {

class WinView;
struct AnimationEntry;
struct AnimationRegistry;

/** A view property `View.animate` and `View.animateSpring` animate: opacity, translation, scale and rotation. */
enum class AnimatedProperty { Opacity, Translation, Scale, Rotation };

/** A value of an animated property: opacity and rotation (degrees) use `x`. */
struct AnimatedValue {
  double x = 0;
  double y = 0;
  double z = 0;
};

/**
 What `View.animate` and `View.animateSpring` return, like UIKit's `UIViewPropertyAnimator`. `startAnimation` runs the
 `animations` callback: the opacity, translation, scale and rotation changes it makes take their new values at once
 (the getters return them) and Composition animates the views there from where they are on screen. Other changes
 apply at once.

 Everything runs on the UI thread. While it is pending (a delayed start), running or paused, the animator is held by
 the renderer, so JS may drop it; it completes exactly once (it finished, was stopped, lost all its views to newer
 animations, or the app shut down) and is then released. With Windows' animation effects off, the changes apply at
 once.
 */
class HybridAnimator final : public HybridAnimatorSpec {
public:
  HybridAnimator(double duration, AnimationCurve curve, std::optional<double> dampingRatio, const Callback<void()>& animations);
  ~HybridAnimator() override;

  void startAnimation(const std::optional<double>& afterDelay) override;
  void pauseAnimation() override;
  void stopAnimation(const std::optional<bool>& withoutFinishing) override;

  /**
   Called by the view setters of the animated properties after the model value changed. Inside an `animations`
   callback the change is recorded for that animator; outside, an animation of the property stops and the element
   shows `value` at once.
   */
  static void change(WinView& view, AnimatedProperty property, AnimatedValue value);
  /** Where `view` shows `property` at this moment while an animation of it runs or is paused; nullopt when none does. */
  static std::optional<AnimatedValue> presentedWhileAnimating(WinView& view, AnimatedProperty property);
  /**
   Completes every animator and releases them, on the UI thread: the app is shutting down, or the runtime reloads
   (`reopen`), after which new animations run again.
   */
  static void finishAll(bool reopen = false);

  /** Runs started, runs completed and animators still held. */
  struct Stats {
    size_t started = 0;
    size_t completed = 0;
    size_t active = 0;
  };
  static Stats stats();
  /** Replaces Windows' "Animation effects" setting in tests; nullopt reads the setting again. */
  static void overrideAnimationsEnabled(std::optional<bool> enabled);
  /** Whether animations run: Windows' "Animation effects" setting, or the test override. UI thread. */
  static bool animationsEnabled();

private:
  friend struct AnimationRegistry;
  enum class Phase { Idle, Pending, Running, Paused, Done };

  void run();
  void finish();
  double progress(double seconds) const;
  AnimatedValue sample(const AnimationEntry& entry, double seconds) const;
  bool play(AnimationEntry& entry, double fromSeconds);
  void record(WinView& view, AnimatedProperty property, AnimatedValue value);
  double elapsedSeconds() const;
  /** Drops `entry` (another animation took its property over); completes when none is left. */
  void release(AnimationEntry* entry);

  double _duration;
  AnimationCurve _curve;
  std::optional<double> _dampingRatio;
  std::optional<Callback<void()>> _animations;
  Phase _phase = Phase::Idle;
  bool _ran = false;
  /** When the delayed start or the end of the run is due (steady-clock milliseconds). */
  double _deadline = 0;
  double _runStart = 0;
  double _elapsedBefore = 0;
  std::vector<std::unique_ptr<AnimationEntry>> _entries;
  std::vector<std::unique_ptr<AnimationEntry>> _recorded;
};

} // namespace margelo::nitro::renderer
