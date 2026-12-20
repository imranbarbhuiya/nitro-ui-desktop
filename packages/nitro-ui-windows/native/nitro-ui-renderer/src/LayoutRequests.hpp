#pragma once

#include <cstddef>
#include <functional>
#include <vector>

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
 passes cause waits instead for a layout of its panel, or for a timer about a frame later when no layout measures that
 panel (a collapsed subtree such as a tab not shown, or no window): the frame, input and the rest of the queue run
 between two such passes.

 At most `kPassLimit` passes run from layout before that task runs: past them, requests wait for it. Views that kept
 asking again in those passes, one of them three times or more (resizing themselves or each other from `frameChanged`),
 are a layout runaway, which Debug builds report. Self-sizing inputs that each ask twice in them (a new width, then the
 height their text takes at it) are not.
 */
namespace LayoutRequests {

/** The most passes that run from layout before a task on the UI thread's queue runs. */
constexpr int kPassLimit = 8;

/** Asks for a layout pass of the tree that holds `view`, which must have been marked dirty. */
void add(WinView& view);

/**
 Runs the pending passes from a NitroPanel's MeasureOverride. Nothing to do (one check) when no view asked, or once
 `kPassLimit` passes ran from layout since the last queued task: the requests then wait for that task.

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
  /**
   The times the passes up to the limit were a layout runaway: views asked again in them, together at least half as
   many times as the limit, and one of them three times or more, such as two views that resize each other from
   `frameChanged`.
   */
  size_t repeated = 0;
  /** The runaways Debug builds reported: one for each set of view types. None in Release builds. */
  size_t reported = 0;
  /**
   Whether something will run the pending requests without another request: a queued task, or the fallback for those
   the queued task's own passes caused. Always true when none is pending.
   */
  bool scheduled = true;
};
Stats stats();
/**
 The rule a layout runaway follows, given how many times each view asked for layout in the passes up to the limit: the
 views that asked more than once did so together at least half as many times as the limit, and one of them asked three
 times or more.
 */
bool isRunaway(const std::vector<int>& asks);
/** Whether this build reports a layout runaway (Debug builds). */
bool reportsRunaways();
/** Starts `Stats::mostLayoutPasses` over from 0, to measure what one change asks for (tests). */
void resetMostLayoutPasses();

} // namespace LayoutRequests

} // namespace margelo::nitro::renderer
