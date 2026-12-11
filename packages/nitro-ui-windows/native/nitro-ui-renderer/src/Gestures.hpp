#pragma once
#include "NativeElement.hpp"
#include <cstdint>
#include <map>
#include <memory>
#include <vector>
#include <NitroUIRenderer/GestureRecognizerState.hpp>

namespace margelo::nitro::renderer {

class WinView;
class WinGestureRecognizer;

/**
 Turns one view's XAML pointer events into the states of its tap, long-press and pan recognizers.

 One press-to-release sequence at a time: it starts with the first primary press (left button, touch contact or pen
 tip) and ends when the last contact lifts. The handlers are registered with handledEventsToo, so an ancestor sees a
 press a descendant took: the descendant captures the pointer, the ancestor follows it through the bubbling events.
 Which view's gesture wins is settled per pointer: the first recognizer to begin (or a tap, on release) claims every
 pointer of its sequence, and the other views tracking those pointers drop theirs. Events reach the innermost view
 first, so the deepest gesture that begins wins. A capture lost to a scroll view's manipulation cancels the sequence.

 Lives in `NativeElement` and is released with the rest of the view's XAML on the UI thread.
 */
struct GestureTracker {
  ~GestureTracker();

  /** Registers the pointer handlers once, on the view's first recognizer. */
  static void attach(WinView& view);

  static void pressed(WinView& view, const mux::Input::PointerRoutedEventArgs& args);
  /** Whether the pointer event comes from `view`'s own text box (see Gestures.cpp). */
  static bool fromOwnTextBox(WinView& view, const mux::Input::PointerRoutedEventArgs& args);
  /** Whether the pointer event comes from the text box of a view of the pointer's press. */
  static bool fromSessionTextBox(uint32_t pointerId, const mux::Input::PointerRoutedEventArgs& args);
  /**
   Follows every pointer release and cancel in a window (`root` is its content's root): a press whose views did not all
   see it end ends for the rest of them.
   */
  static void watchWindow(const mux::UIElement& root);
  /** Forgets every press without ending its gestures: the last window closed, so no release can come. */
  static void forgetPresses();
  static void moved(WinView& view, const mux::Input::PointerRoutedEventArgs& args);
  static void released(WinView& view, const mux::Input::PointerRoutedEventArgs& args);
  static void lost(WinView& view, const mux::Input::PointerRoutedEventArgs& args);
  static void canceled(WinView& view, const mux::Input::PointerRoutedEventArgs& args);
  static void timerFired(WinView& view);
  /**
   `view` left its parent. The pointer sessions that views of its subtree track end for every view in them (active
   recognizers are Cancelled), after the current event: the removed views would never see their release.
   */
  static void detached(WinView& view);
  /**
   Alive while a view's element is taken out of the XAML tree. XAML ends a pointer capture inside it there and then; that
   is not the end of the press: `detached` decides, once the call that removed the view is over.
   */
  struct Removal {
    Removal();
    ~Removal();
    Removal(const Removal&) = delete;
    Removal& operator=(const Removal&) = delete;
  };
  /**
   `view`'s recognizers were replaced (`previous` were its recognizers before) while a sequence is under way: the active
   ones that went are Cancelled (after the current call), and the new ones sit the rest of it out, as UIKit's do.
   */
  static void recognizersReplaced(WinView& view, const std::vector<std::shared_ptr<WinGestureRecognizer>>& previous);

private:
  static void windowReleased(const winrt::Windows::Foundation::IInspectable& sender, const mux::Input::PointerRoutedEventArgs& args);
  /** Sets the state and calls the JS callback; a throwing callback is reported. */
  static void deliver(WinGestureRecognizer& recognizer, GestureRecognizerState state, const std::shared_ptr<WinView>& view);
  /** Asks gestureRecognizerShouldBegin; a throwing predicate is reported and declines. */
  static bool mayBegin(WinGestureRecognizer& recognizer, const std::shared_ptr<WinView>& view);
  /** Average of the contacts, in window points. */
  winrt::Windows::Foundation::Point centroid() const;
  void startSequence(WinView& view, const winrt::Microsoft::UI::Input::PointerPoint& point, bool mouse);
  void endSequence(WinView& view);
  /** Gives up every recognizer of this sequence: active ones are Cancelled, the rest Failed. */
  void cancel(WinView& view);
  /** Another view's gesture took the pointers. */
  void yield(WinView& view);
  /** This view's `winner` began: it takes the pointers from other views, and this view's other recognizers fail. */
  void claim(WinView& view, WinGestureRecognizer* winner);
  bool claimedElsewhere(const WinView& view) const;
  void updateTouches(WinView& view);
  void updatePans(WinView& view);
  /** Starts the long-press clocks whose contacts are all down, fails those with too many, and arms the timer. */
  void armLongPresses(WinView& view);
  void beginLongPresses(WinView& view);
  void forget(WinView& view, uint32_t pointerId);
  /** The pointer's contact on `view` ends without a release: its sequence is given up (Cancelled, Failed). */
  static void drop(WinView& view, uint32_t pointerId);
  /** Drops the pointer on every view of its session, and the session. */
  static void endSession(uint32_t pointerId);
  /** Records the centroid for the velocity: one sample per input frame, the latest 100 ms of them. */
  void sample(uint32_t frame, uint64_t time, winrt::Windows::Foundation::Point position);
  /** Moves the samples with the centroid when a contact comes or goes, as `start` is. */
  void shiftSamples(float dx, float dy);

  // XAML registrations, removed in the destructor.
  mux::UIElement element{nullptr};
  winrt::Windows::Foundation::IInspectable pressedHandler{nullptr};
  winrt::Windows::Foundation::IInspectable movedHandler{nullptr};
  winrt::Windows::Foundation::IInspectable releasedHandler{nullptr};
  winrt::Windows::Foundation::IInspectable lostHandler{nullptr};
  winrt::Windows::Foundation::IInspectable canceledHandler{nullptr};
  winrt::Microsoft::UI::Dispatching::DispatcherQueueTimer timer{nullptr};
  winrt::Microsoft::UI::Dispatching::DispatcherQueueTimer::Tick_revoker tick;

  /** The pointers pressed on the view in this sequence, at their latest positions in window points. */
  std::map<uint32_t, winrt::Windows::Foundation::Point> contacts;
  size_t mostContacts = 0;
  bool mouse = false;
  /** Another view claimed the pointers: this view sits the sequence out. */
  bool yielded = false;
  /** Where the centroid started, moved along when contacts come or go so the translation does not jump. */
  winrt::Windows::Foundation::Point start{};
  winrt::Windows::Foundation::Point current{};
  winrt::Windows::Foundation::Point velocity{};
  /** PointerPoint timestamps, in microseconds. */
  struct Sample {
    uint32_t frame;
    uint64_t time;
    winrt::Windows::Foundation::Point position;
  };
  std::vector<Sample> samples;
  uint64_t lastMove = 0;
  /** This press's place in a run of quick clicks or taps: 1 for a single one. */
  int tapCount = 0;
  /** How far the centroid strayed from `start` in this sequence: a tap fails past its tolerance. */
  double farthest = 0;
  double lastReleaseMs = -1e12;
  winrt::Windows::Foundation::Point lastReleasePoint{};
};

} // namespace margelo::nitro::renderer
