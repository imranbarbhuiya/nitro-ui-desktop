#pragma once

#include <cstddef>
#include <functional>

namespace margelo::nitro::renderer {

class WinView;

/**
 The layout passes that native views asked for with `WinView::invalidateLayout()`. UI thread only.

 A pass has to run before the frame that shows the changed content is drawn. A request invalidates the measure of the
 nearest NitroPanel at or above the view. XAML measures that panel in the layout pass of its next frame, ahead of
 drawing, and every NitroPanel runs the pending passes at the start of its MeasureOverride. The frames a pass applies
 invalidate the panels they belong to, which XAML lays out in the same layout pass.

 A request also runs in a task on the UI thread's queue if no layout picked it up by then. That covers a view that is
 not in a window, which no layout pass measures. It makes no promise about the draw. A request that the task's own
 passes cause waits for the layout of its panel instead, so a frame is drawn between two such tasks; one for a view in
 no window still gets a task of its own.
 */
namespace LayoutRequests {

/** Asks for a layout pass of the tree that holds `view`, which must have been marked dirty. */
void add(WinView& view);

/**
 Runs the pending passes from a NitroPanel's MeasureOverride. Nothing to do (one check) when no view asked, or once 8
 passes ran from layout since the last queued task: the requests then wait for that task.

 XAML measures in the layout pass of a frame, and also when code asks for layout synchronously (UpdateLayout). The pass
 then lays the tree out as it is at that point. A React update runs layout itself at its end, before anything is drawn.
 */
void runFromLayout();

/** Whether a pass is running right now: laying out a tree, or running the work it left for after (`afterPass`). */
bool isRunning();

/**
 Runs `work` once the pass that is running has laid its trees out, in the same layout pass. For a view that has to
 follow a frame the pass applied, such as a list whose row changed size. Call it only while `isRunning()` is true. Like
 the pass, `work` must not call into JS.
 */
void afterPass(std::function<void()> work);

struct Stats {
  /** Every request a view made, in the process. */
  size_t requested = 0;
  /** The requests and follow-ups not run yet: none after the runtime's teardown. */
  size_t pending = 0;
  /** The requests whose view was still there when their pass ran, in the process: none for views the runtime let go. */
  size_t laidOut = 0;
  /** The most passes that ran from layout before a queued task ran, in the process (or since `resetMostLayoutPasses`). */
  int mostLayoutPasses = 0;
  /** The requests made once that many passes had run (the pass limit), which wait for the queued task. */
  size_t limited = 0;
  /** Of those, the ones from a view that asked again after each of the passes (reported in Debug). */
  size_t repeated = 0;
};
Stats stats();
/** Starts `Stats::mostLayoutPasses` over from 0, to measure what one change asks for (tests). */
void resetMostLayoutPasses();

} // namespace LayoutRequests

} // namespace margelo::nitro::renderer
