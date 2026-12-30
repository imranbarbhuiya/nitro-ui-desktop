#pragma once

#include <NitroLayout/Layout.h>
#include <NitroUIRenderer/HybridViewStub.hpp>
#include <NitroUIRenderer/ListenerSubscription.hpp>
#include <NitroUIRenderer/Size.hpp>
#include <functional>
#include <map>
#include <memory>
#include <optional>
#include <string>
#include <vector>

namespace margelo::nitro::renderer {

struct NativeElement;
struct GestureTracker;
class HybridLongPressGestureRecognizer;
class HybridPanGestureRecognizer;
class HybridTapGestureRecognizer;
class WinGestureRecognizer;
enum class AnimatedProperty;
struct AnimatedValue;

/**
 Shared base of every WinUI-backed NitroUI view. A container is a `NitroWin.NitroPanel` (a Grid subclass placing its
 children at their Starlight frames), a label is a `TextBlock`, an image an `Image`. NitroUI points are WinUI DIPs.

 Create, use and destroy the XAML side on the UI thread only. Hermes finalizes HybridObjects on its own thread, so the
 destructor hands the XAML element and the Starlight node to the UI thread instead of releasing them itself.
 */
class WinView : public HybridViewStub {
public:
  /**
   The XAML behind the view. `Scroll` is a ScrollViewer (in a Grid that draws background and border) whose content is
   the panel the children go into; `TextInput` is a TextBox in such a Grid. `Control` is such a Grid alone, into which a
   subclass puts a WinUI control.
   */
  enum class Kind { Container, Label, Image, Scroll, TextInput, Control };
  explicit WinView(Kind kind);
  ~WinView() override;

  // View
  std::optional<std::shared_ptr<HybridViewSpec>> getParent() override;
  EdgeInsets getSafeAreaInsets() override;
  double getLayoutNodePtr() override;
  bool getClipsToBounds() override;
  void setClipsToBounds(bool clipsToBounds) override;
  std::optional<double> getBackgroundColor() override;
  void setBackgroundColor(const std::optional<double>& color) override;
  double getOpacity() override;
  void setOpacity(double opacity) override;
  std::optional<double> getBorderWidth() override;
  void setBorderWidth(const std::optional<double>& borderWidth) override;
  std::optional<double> getBorderColor() override;
  void setBorderColor(const std::optional<double>& color) override;
  double getCornerRadius() override;
  void setCornerRadius(double cornerRadius) override;
  std::vector<Corner> getMaskedCorners() override;
  void setMaskedCorners(const std::vector<Corner>& maskedCorners) override;
  CornerCurve getCornerCurve() override;
  void setCornerCurve(CornerCurve cornerCurve) override;
  Point3D getTranslation() override;
  void setTranslation(double x, double y, double z) override;
  Point3D getScale() override;
  void setScale(double x, double y, double z) override;
  double getRotation() override;
  void setRotation(double degrees) override;
  bool getIsUserInteractionEnabled() override;
  void setIsUserInteractionEnabled(bool isUserInteractionEnabled) override;
  void setHidden(bool hidden) override;
  Frame getFrame() override;
  Frame getFrameInWindow() override;
  void setFrame(const Frame& frame) override;
  void appendChild(const std::shared_ptr<HybridViewSpec>& child) override;
  void insertBefore(const std::shared_ptr<HybridViewSpec>& child, const std::shared_ptr<HybridViewSpec>& beforeChild) override;
  void removeChild(const std::shared_ptr<HybridViewSpec>& child) override;
  void afterUpdate() override;
  void setGestureRecognizers(const std::optional<std::vector<std::shared_ptr<HybridGestureRecognizerSpec>>>& gestureRecognizers) override;
  std::shared_ptr<HybridAnimatorSpec> animate(double duration, AnimationCurve curve, const Callback<void()>& animations) override;
  std::shared_ptr<HybridAnimatorSpec> animateSpring(double duration, double dampingRatio, const Callback<void()>& animations) override;

  // Windows side. UI thread only.
  NativeElement& native() {
    return *_native;
  }
  Kind kind() const {
    return _kind;
  }
  const std::vector<std::shared_ptr<WinView>>& children() const {
    return _children;
  }
  /** The frame Starlight (or `setFrame`) gave this view, in points relative to its parent. */
  const Frame& frame() const {
    return _frame;
  }
  std::shared_ptr<WinView> sharedView() {
    return std::dynamic_pointer_cast<WinView>(shared_from_this());
  }
  std::shared_ptr<WinView> parentView() const {
    return _parent.lock();
  }
  NLNodeRef node() const {
    return _node;
  }
  bool isTappable() const;
  /** Whether any recognizer is attached: the view then takes pointer input (Gestures.cpp). */
  bool hasGestures() const;
  std::vector<std::shared_ptr<WinGestureRecognizer>> recognizers() const;
  /** Calls `listener` with the view's size in points each time layout changes it, until the subscription is removed. */
  ListenerSubscription addSizeListener(const Callback<void(const Size&)>& listener);
  /** Keep unpainted space hit-testable while a drag region or a view attachment needs pointer input. */
  void retainHitTestSurface();
  void releaseHitTestSurface();
  /** Fires every enabled tap recognizer, as a pointer release inside the view or a UIA Invoke does. */
  void fireTap();
  /** Text of this view and its descendants, the UIA name of tappable views. */
  std::string accessibleText() const;
  virtual std::string ownText() const {
    return {};
  }
  /** The class name the frame dump and the automation peer report, such as `ContainerView`. */
  virtual const char* typeName() const {
    return "View";
  }
  /**
   Makes the XAML panel take the size its own XAML parent offers instead of its Starlight frame: the root view of a
   window, and the content area of a tab navigator.
   */
  void setFillsAvailableSize(bool fills) {
    _fillsAvailableSize = fills;
  }
  bool fillsAvailableSize() const {
    return _fillsAvailableSize;
  }
  /**
   Whether the panel takes the size its children reach (the far edges of their frames, from zero) instead of the
   view's frame: a scroll view's content area, whose size is the scrollable extent.
   */
  bool sizesToChildren() const {
    return _kind == Kind::Scroll;
  }
  /** Paints the system window background (light or dark with the theme) while no background color is set. */
  void setUsesSystemBackground(bool uses);
  /** Re-applies theme-dependent colors after the app's light/dark theme changed. */
  virtual void themeChanged();
  /** Pixels per point in the view's window. A newly attached subtree inherits this before its first layout. */
  double displayScale() const {
    return _displayScale;
  }
  void setDisplayScale(double scale);
  /** Called during a display scale change. Queue work that may run JS or change the tree. */
  virtual void scaleChanged() {}
  /** Sets the frame from layout, invalidating the XAML layout of the parent when it changed. */
  void applyLayoutFrame(double x, double y, double width, double height);
  /**
   Discards the measured size and lays the view's tree out again before the next frame is drawn, so the new frames reach
   the screen with the content that caused them.

   Call it on the UI thread when the content's size changes outside a React update, such as when the user types. The
   pass runs in XAML's layout pass of the next frame, or in a task on the UI thread's queue if that comes first. A
   request made during the pass, such as from `frameChanged`, is laid out in the same layout pass.
   Call it only when the content's size changed, not every time the view receives a frame in `frameChanged`. Past 8 passes
   from layout before the UI thread's queue runs, requests wait for a queued task (no more passes run from layout until
   then), and Debug builds report a layout runaway: views that kept asking again in those passes, one of them three
   times or more, such as two views that resize each other.
   In a prop setter `NLMarkDirty(node())` is enough, because the renderer runs layout at the end of the update.
   */
  void invalidateLayout();
  /** Keeps the UIA names of tappable ancestors in sync after a descendant's text changed. */
  void accessibleTextChanged();
  /** Sets the model value of an animated property without touching the element: a run stopped in place (Animations.cpp). */
  void setAnimatedModel(AnimatedProperty property, const AnimatedValue& value);
  /**
   Called as the view's panel arranges, before it arranges its children and layers: after the layout pass that set the
   frames, and before the frame is drawn. UI thread.
   */
  virtual void arranging() {}
  /**
   Whether the view is scaled, turned or moved by part of a pixel, or a run animates its scale, rotation or translation:
   its edges then fall inside the screen's pixels. UI thread.
   */
  bool isTransformed();
  /** Called after the view's scale, rotation or translation was set, or a run animating one ended. UI thread. */
  virtual void transformChanged() {}

protected:
  /** Called after the frame changed. */
  virtual void frameChanged() {}
  /** Called after a child was added, moved or removed. */
  virtual void childrenChanged() {}
  /** Puts a child's element into the XAML tree at `index` among the children. Containers: into the panel. */
  virtual void insertChildElement(uint32_t index, WinView& child);
  /** Takes the element of the child at `index` out of the XAML tree. */
  virtual void removeChildElement(uint32_t index, WinView& child);
  /** A child's frame changed: the panels that arrange children measure and arrange again. */
  virtual void childLayoutChanged();
  void updateBackground(bool replaceGradient = false);
  /** The corner radius the surface draws with: the requested one, capped for the view's size and border. */
  double effectiveCornerRadius() const;

  std::unique_ptr<NativeElement> _native;

private:
  static void onFrame(void* context, float x, float y, float width, float height);
  void reportSize();
  void invalidateParentLayout();
  void updateCenterPoint();
  /** The corner radius on the surface, and on a scroll view's border overlay. */
  void applyCornerRadius();
  /** Applies `clipsToBounds` at the current size to the element it clips. */
  void applyClip();
  /** Removes this view from its parent, if it has one. */
  void detachFromParent();
  void updateHitTesting();

  friend struct GestureTracker;

  Kind _kind;
  double _displayScale;
  NLNodeRef _node;
  std::weak_ptr<WinView> _parent;
  std::vector<std::shared_ptr<WinView>> _children;
  std::vector<std::shared_ptr<HybridTapGestureRecognizer>> _taps;
  std::vector<std::shared_ptr<HybridLongPressGestureRecognizer>> _longPresses;
  std::vector<std::shared_ptr<HybridPanGestureRecognizer>> _pans;
  size_t _hitTestSurfaceCount = 0;
  Frame _frame{0, 0, 0, 0};
  std::shared_ptr<std::map<int, Callback<void(const Size&)>>> _sizeListeners;
  int _nextSizeListener = 1;
  /** The size the listeners know. */
  double _reportedWidth = 0;
  double _reportedHeight = 0;
  std::optional<double> _backgroundColor;
  std::optional<double> _borderWidth;
  std::optional<double> _borderColor;
  double _cornerRadius = 0;
  std::vector<Corner> _maskedCorners;
  CornerCurve _cornerCurve = CornerCurve::CIRCULAR;
  Point3D _translation{0, 0, 0};
  Point3D _scale{1, 1, 1};
  double _opacity = 1;
  double _rotation = 0;
  bool _clipsToBounds = false;
  bool _userInteractionEnabled = true;
  bool _fillsAvailableSize = false;
  bool _usesSystemBackground = false;
};

/** Process-wide WinUI state of the renderer. UI thread only, except where noted. */
struct WinContext {
  /** Default for unattached views and image factories: pixels per point in the host window. Always above 0. */
  static double scale();
  static void setScale(double scale);
  /** An extra content scale that emulates another display scale in tests (`scale` test step). */
  static double testScale();
  static void setTestScale(double scale);
  /** Every live view. Any thread (the registry is locked); `visit` must not create or destroy views. */
  static void forEachView(const std::function<void(WinView&)>& visit);
  static size_t liveViewCount();
  static void registerView(WinView* view);
  static void unregisterView(WinView* view);
  /** Whether the app's current theme is dark. */
  static bool isDark();
  /** Called by the window when its effective theme changed: updates views and notifies Appearance listeners. */
  static void setDark(bool dark);
  /** Appearance listeners, fired on the UI thread after the theme changed. */
  static int addThemeListener(std::function<void(bool dark)> listener);
  static void removeThemeListener(int id);
  /**
   How views released their XAML: `hopped` counts views finalized on another thread whose XAML was moved to the UI
   thread, `wrongThread` counts XAML releases that ran off the UI thread (always 0 unless something is broken), and
   `leaked` counts views and windows whose XAML could not be released because the UI thread was already gone.
   */
  struct ReleaseStats {
    size_t released = 0;
    size_t hopped = 0;
    size_t wrongThread = 0;
    size_t leaked = 0;
  };
  static ReleaseStats releaseStats();
  static void noteRelease(bool hopped, bool onUIThread);
  static void noteLeak();
};

} // namespace margelo::nitro::renderer
