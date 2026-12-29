#pragma once
#include <NitroUIRenderer/HybridContainerView.hpp>
#include <NitroUIRenderer/HybridListViewStub.hpp>
#include <NitroUIRenderer/WinView.hpp>
#include <chrono>
#include <cmath>
#include <cstdint>
#include <functional>
#include <map>
#include <memory>
#include <optional>
#include <string>
#include <unordered_map>
#include <utility>
#include <vector>

namespace margelo::nitro::renderer {

namespace list {
class Snapshot;
class Extents;
} // namespace list

/**
 The view a list row renders into: the root of a React portal, laid out on its own. The list sets its width (its height
 in a horizontal list), places it in the scrolled content, and hears when the row's content changes its size.
 */
class ListCellView final : public HybridContainerView {
public:
  ListCellView();
  ~ListCellView() override;
  const char* typeName() const override {
    return "ListCell";
  }
  /** The list that owns the cell, told about size changes. */
  std::weak_ptr<WinView> list;
  /** The size the list last saw, so a size change can tell what it was. */
  double seenWidth = 0;
  double seenHeight = 0;

protected:
  void frameChanged() override;
};

/**
 A virtualized list: a WinUI ScrollViewer scrolling a Canvas in which rows are placed by offset. Only the rows in and
 near the viewport have cells; a cell leaving the range goes to a pool by row type, and the next row of that type that
 comes into the range binds it again (JS renders the row into it). Extents along the scroll axis are measured on bind
 and kept in a Fenwick tree, so offsets stay O(log n) over 100,000 rows and more. Structure and behaviour follow the
 macOS list (NativeListScrollView), including anchors, content padding and animated snapshot changes.
 */
class HybridListView final : public HybridListViewStub, public WinView {
public:
  using QueueMicrotask = Callback<void(const Callback<void()>&)>;
  using Renderer = Callback<void(double, const std::shared_ptr<HybridViewSpec>&, const std::string&, double)>;
  using OnScroll = Callback<void(const ScrollEvent&)>;

  explicit HybridListView(const QueueMicrotask& queueMicrotask);
  ~HybridListView() override;

  bool getShowsVerticalScrollIndicator() override {
    return _showsVertical;
  }
  void setShowsVerticalScrollIndicator(bool shows) override;
  bool getShowsHorizontalScrollIndicator() override {
    return _showsHorizontal;
  }
  void setShowsHorizontalScrollIndicator(bool shows) override;
  void setOnScroll(const std::optional<OnScroll>& callback) override;
  void setHorizontal(bool horizontal) override;
  void setRefreshControl(const Callback<void()>& onRefresh, bool refreshing, double offset, const std::optional<double>& tint) override;
  void clearRefreshControl() override;
  void setEstimatedItemSize(const std::optional<double>& size) override;
  void setAnchorItemId(const std::optional<std::string>& id, const std::optional<double>& alignment) override;
  void setContentPadding(const EdgeInsets& padding) override;
  void applySnapshot(const std::vector<ListItemDescriptor>& items, bool animated, const Renderer& renderer, const Callback<void()>& onApplied) override;
  void clearDataSource() override;

  const char* typeName() const override {
    return "ListView";
  }

  // Windows side. UI thread.
  void scaleChanged() override;
  /** The ScrollViewer moved (`final`: it came to rest, or a programmatic change landed), or is about to (`final` false). */
  void viewChanging(double x, double y, bool towardStart, bool towardEnd);
  void viewChanged(double x, double y, bool final);
  /**
   The rest check runs this long after the user's input or the view's last event (restCheck): a fold's scroll the input
   may have dropped is resolved then. A motion with no final ViewChanged is over after kQuietChecks of them in a row
   without a view event (600 ms: on a slow machine the first frame of a wheel's motion can come well after its input).
   */
  static constexpr int kRestCheckMs = 150;
  static constexpr int kQuietChecks = 4;
  /** Which way the user's input goes along the scroll axis, where its handler can tell (the wheel's delta, the key). */
  enum class ScrollInput { Unknown, TowardStart, TowardEnd };
  /** The user scrolled (wheel, touch, keys, a scroll bar, UI Automation): an anchor no longer holds. */
  void userScrolled(ScrollInput input = ScrollInput::Unknown);
  /** The ScrollViewer is in the tree (again). */
  void scrollerLoaded();
  /** The ScrollViewer left the tree: the rest check stops and the motion is over (scrollerLoaded starts over); not if it is back already. */
  void scrollerUnloaded();
  /** Asks the ScrollViewer again for a programmatic scroll that has not landed, once it can. */
  void reapplyPending();
  /** The user asked to refresh (F5, or a pull on touch). */
  void refreshRequested();
  /** A cell's content changed its size outside a bind. */
  void cellResized(ListCellView& cell, double previousWidth, double previousHeight);

  /** What a test can check. */
  struct Metrics {
    size_t items = 0;
    size_t active = 0;
    size_t pooled = 0;
    size_t outgoing = 0;
    /** Cells in the content (shown or pooled there). */
    size_t mounted = 0;
    bool horizontal = false;
    double offset = 0;
    double maxOffset = 0;
    double contentLength = 0;
    double viewportLength = 0;
    /** The rows in the viewport (-1 when none), and how many of them have no cell shown in their place. */
    int64_t firstVisible = -1;
    int64_t lastVisible = -1;
    size_t blank = 0;
    /** Why the first blank row counts as blank (no cell, hidden, no size, or placed elsewhere than its row starts). */
    std::string blankReason;
    /** Rows in the viewport without a cell because the list has as many as it keeps (kMaxActiveCells). */
    size_t overCap = 0;
    bool anchored = false;
    bool refreshing = false;
    bool refreshShown = false;
    /**
     Whether the rows are held against the pull of the RefreshContainer kept for a refresh control given back (see
     ListView.cpp, holdRowsAgainstPull), and the height of its RefreshVisualizer (0 without one): a pull past 0.8 of it
     makes WinUI ask for a refresh.
     */
    bool rowsHeldAgainstPull = false;
    double pullSize = 0;
    /** Snapshot animations still running on cells that went back to their pool (none should). */
    size_t pooledAnimating = 0;
    /** How far the rows' start is moved from the content's (rows above the view that measured themselves). */
    double shift = 0;
    /** Whether a programmatic scroll has not landed yet. */
    bool pending = false;
    /** Whether a fill (the rows a sync left for the next turn) is queued and has not run yet, and whether at normal priority. */
    bool fillScheduled = false;
    bool fillUrgent = false;
    /** Rows with a cell that still shows the row as it was, or as bound for another width (bound again by a fill). */
    size_t staleRows = 0;
    /** Row renders a sync may still do in this turn of the UI thread (a full budget once the turn is over). */
    int bindBudget = 0;
    /**
     The view moves, or the user's input is about to move it: from the input or a ViewChanging to the final ViewChanged,
     or to the rest check that found the view still long enough.
     */
    bool moving = false;
    /** Rest checks in a row that found the view still (-1: an input came after the one on its way was set, which does not count). */
    int quietChecks = 0;
    /** An input whose motion has shown no frame yet (no ViewChanging since it). */
    bool inputAhead = false;
    /** Rest checks this list ran in a motion with the view still for a whole interval (Stats counts every list's). */
    size_t restChecksInMotion = 0;
    /** The offset a programmatic scroll asked for that has not landed, or NaN. */
    double pendingOffset = NAN;
    /** A fold's scroll on its way: where it goes, and the shift it folded (NaN and 0 when none). */
    double foldTarget = NAN;
    double foldShift = 0;
  };
  Metrics metrics() const;
  /**
   For tests: while set, every list hands it a line for each decision about its scroll (a snapshot keeping or folding the
   shift, a fold, a programmatic scroll and what ChangeView said, the view's events). Unset with nullptr.
   */
  static void setTrace(std::function<void(const HybridListView&, const std::string&)> sink);
  /**
   For tests: every row render (each bind, a row rendered again for a new width included) takes this many
   milliseconds more, spun on the UI thread after it: the checks' limits tried at a slower machine's cost per render.
   0 (the default) adds nothing.
   */
  static void setRenderCost(double milliseconds);
  bool horizontal() const {
    return _horizontal;
  }
  /** The cell bound to row `index`, if it has one. */
  std::shared_ptr<ListCellView> cellAt(size_t index) const;
  /** Where row `index`'s cell is in the content, along the scroll axis, or -1. */
  double cellOffset(size_t index) const;
  /** Scrolls to `offset` along the scroll axis, as code would. */
  void scrollTo(double offset, bool animated);

  /** Over every list. For tests. */
  struct Stats {
    size_t cellsCreated = 0;
    size_t cellsLive = 0;
    size_t binds = 0;
    /**
     Rows rendered while a pass that a native view asked for (WinView::invalidateLayout) was running: none may be, since
     such a pass can run inside a React commit, from a synchronous XAML layout.
     */
    size_t bindsInLayoutRequests = 0;
    /** Times a row resized by such a pass moved the rows after it in the same pass. */
    size_t rowsMovedInLayoutRequests = 0;
    size_t syncs = 0;
    double syncMicroseconds = 0;
    double longestSyncMicroseconds = 0;
    size_t animations = 0;
    size_t animationsRunning = 0;
    size_t appliedCalls = 0;
    /** Syncs that left rows for the next turn, their budget of row renders spent. */
    size_t deferredFills = 0;
    /**
     Times F5 or a pull asked to refresh, whether or not one started: with refreshControl taken away, a pull through the
     RefreshContainer kept for it still asks (WinUI), and nothing comes of it.
     */
    size_t refreshRequests = 0;
    /** Times the list called onRefresh. */
    size_t refreshCalls = 0;
    /** Errors the lists' handlers caught and reported (UncaughtErrorReporter), on any thread. */
    size_t errorsReported = 0;
    /** Times the ScrollViewer moved into or out of the RefreshContainer. */
    size_t reparents = 0;
    /** Times the cells' window moved, and lists reported as too long to place precisely (see ListView.cpp). */
    size_t windowMoves = 0;
    size_t lengthReports = 0;
    /** The most rows one list rendered in one turn of the UI thread, counted at each render. */
    size_t mostBindsPerTurn = 0;
    /** The most cells one list had at once, after a sync. */
    size_t mostActive = 0;
    /** Times the content's start went back to its place (see compensate in ListView.cpp). */
    size_t shiftsFolded = 0;
    /**
     Folds foldAtStart made, the view at the content's start with the start moved (a gap, or rows no scroll reaches),
     the steps of the first row held at the view's top during a motion included. Not the fold at rest away from the start.
     */
    size_t foldsAtStart = 0;
    /** Of those, the frames of a motion in which the first row was held at the view's top (the gap shrunk to the view). */
    size_t startPins = 0;
    /** Folds whose scroll the user's motion dropped, undone (the rows went back with the shift). */
    size_t foldsUndone = 0;
    /** Fills queued at normal priority (rows in view waiting), and the longest wait from queueing to running, in µs. */
    size_t urgentFills = 0;
    double longestFillWaitMicroseconds = 0;
    /** Fills that ran (each queued one runs once, unless its list went away or a fill at normal priority replaced it). */
    size_t fillsRun = 0;
    /** Low-priority fills replaced by one at normal priority: rows in view came to wait (stale) while they were queued. */
    size_t fillsUpgraded = 0;
    /** Snapshots applied during a motion that kept the shift (the rows down to the view unchanged): no scroll. */
    size_t shiftsKept = 0;
    /** Motions the rest check ended (no final ViewChanged came: a wheel at the wall, a ScrollViewer gone mid-motion). */
    size_t motionsEndedAtRest = 0;
    /** Rest checks that ran in a motion with the view still for a whole interval (restCheck). */
    size_t restChecksInMotion = 0;
  };
  static Stats stats();
  static void resetSyncTiming();

protected:
  void frameChanged() override;

private:
  struct Cell;
  struct Update;
  class SyncScope;
  using Range = std::pair<size_t, size_t>;
  /** What the ScrollViewer keeps through a move into or out of the RefreshContainer. */
  struct Reparent {
    double offset = 0;
    bool focused = false;
  };
  /** A fold's scroll on its way (foldShift keeping the view, or a snapshot's): where it goes, and where it left the view if dropped. */
  struct FoldInFlight {
    /** ChangeView's target (clamped to the content). */
    double target = 0;
    /**
     Where the ScrollViewer is if the scroll was dropped, with the shift to put back from there: the place before this
     fold, and before each fold still on its way that this one adds onto (from the earliest).
     */
    std::vector<std::pair<double, double>> dropped;
  };


  void scheduleApply();
  void applyPending();
  void apply(Update& update, bool crossAxisChanged);
  bool updateFrame();
  void updateContentLayout(bool crossAxisChanged);
  /** Binds and places the rows in and near view; `atRest` when no ScrollViewer motion runs that a scroll would cut short. */
  void syncVisibleCells(bool atRest = true);
  /** Another sync on the next turn: the last one spent its budget of row renders. */
  void scheduleFill();
  /** Whether a row in view has no cell or shows a stale row. */
  bool rowsInViewWaiting() const;
  /** Whether `target` has the rows 0 to `last` as `previous` has them: same ids, versions, sizes and types. */
  bool rowsKept(const list::Snapshot& previous, const list::Snapshot& target, size_t last) const;
  /**
   Frees a cell for row `index`, in view, at the cap on cells: the one kept for the row outside `inView` farthest from it,
   or else the one of the row in view farthest from its start, if farther than `index`.
   */
  bool freeOverscanCell(const Range& inView, size_t index);
  /** Gives the list its budget of row renders for this turn of the UI thread, once per turn. */
  void armTurn();
  void recycleOutside(const std::optional<Range>& range);
  /**
   Binds the rows of `range` that have no cell (skipping collapsed rows) or show a stale row, those in view first, within
   the turn's budget and the cap on cells. Returns whether an extent changed. A caller checks `_snapshot != snapshot`
   after it: a row render may have cleared the data source.
   */
  bool bindMissing(const Range& range, const std::shared_ptr<list::Snapshot>& snapshot);
  bool bindUntilViewportFilled(const std::shared_ptr<list::Snapshot>& snapshot);
  void alignToAnchor(bool followUp);
  bool scrollToAnchorOnly();
  /** Renders row `index` of `snapshot` into `cell`; returns how much its extent changed (0 if the render cleared the list). */
  double bind(Cell& cell, size_t index, const std::shared_ptr<list::Snapshot>& snapshot);
  std::shared_ptr<Cell> dequeue(const std::string& type);
  void recycle(const std::shared_ptr<Cell>& cell);
  void finishAnimations(int generation);
  void cancelOutgoing();
  void snapshotApplied(int generation);
  void disposeCells();
  void updateContentSize();
  /**
   In a pass a native view asked for, after a row it resized: the rows that have cells move at once. The content's size
   and the rows that come into view follow in the queued reposition, as a pass must not call into JS.
   */
  void moveRowsInLayoutRequest();
  list::Extents makeExtents() const;
  std::optional<Range> desiredRange() const;
  /** The rows in the viewport at `offset` along the scroll axis. */
  std::optional<Range> visibleRange(double offset) const;
  /** Places `cell` for row `index`, whose leading edge is at `main` along the scroll axis. */
  void placeCell(Cell& cell, size_t index, double main, const list::Snapshot& snapshot);
  /** Moves the cells' window near `main` along the scroll axis, if it is far from it. */
  void moveWindow(double main);
  /** The cell's place in the content: x, y, width, height. */
  void cellFrame(size_t index, double main, double extent, double frame[4], const list::Snapshot& snapshot) const;
  /** Where row `index` starts along the scroll axis. */
  double rowStart(size_t index) const;
  /** Keeps the rows in view in place when row `index` above them changes its extent by `delta`. */
  void compensate(size_t index, double delta);
  /** At rest: the content's start goes back to its place if the view is near it. */
  void settleShift();
  /**
   Folds the shift if the view reached the content's start with it (a gap, or rows no scroll reaches). Without `scroll`
   (inside ViewChanging, where a programmatic scroll does not land while the ScrollViewer animates) only a gap folds, by
   moving the rows; the rest waits for ViewChanged.
   */
  bool foldAtStart(bool scroll = true);
  /** foldAtStart for a change made outside the view's events (a bind, a resize): without scrolling while the view moves. */
  bool foldAtStartNow();
  /** The content's start goes back to its place; the view goes with the rows (`keepView`) or stays. `why` is for the trace. */
  void foldShift(bool keepView, const char* why);
  /** Moves the content's start and the rows by `delta`, not the view. */
  void moveStart(double delta);
  /** The first offset after the user moved the view while a fold's scroll was on its way: undoes it if it did not land. */
  void resolveFold(double main);
  /** Records a fold's scroll from `from` (where the view was) by `shift` as on its way, adding onto one still on its way. */
  void foldOnItsWay(const std::optional<FoldInFlight>& before, double from, double shift);
  /** The user's input or the view's events: the rest check runs once the view has been still for a while (restCheck). */
  void armRestCheck();
  /** No view event for a while: a fold's scroll the user's input may have dropped is resolved, and a motion no final ViewChanged ended is over. */
  void restCheck();
  /** A motion is over without a final ViewChanged (the view did not move, or the ScrollViewer left the tree). */
  void endMotion();
  double leadingPadding() const;
  double trailingPadding() const;
  double viewportLength() const;
  double maxOffset() const;
  /**
   Scrolls the ScrollViewer to `offset` along the scroll axis, clamped; the cells follow at once. False if the
   ScrollViewer refused the change for now: the offset stays pending and is asked for again (`reapplyPending`).
   `toEnd`: the scroll is meant to reach the content's end (End's or a scroll bar's follow-up, the list following its
   end, a scroll from code to the end or past it), and goes on to the end if rows bound on its way move it. A clamp, a
   fold or a scroll to the start that happens to land at the end is not.
   */
  bool scrollProgrammatically(double offset, bool toEnd = false);
  bool clampOffset();
  /** Releases the anchor if the ScrollViewer moved to `offset` on its own (see ListView.cpp), at a `final` event or not. */
  void releaseAnchorIfMoved(double offset, bool final);
  /** The anchor, a programmatic scroll on its way and a heading to the start or the end give way to the user's scroll. */
  void giveWayToUser();
  Reparent keepThroughReparent() const;
  void restoreAfterReparent(const Reparent& kept);
  void updateScrollBars();
  void updateRefreshIndicator();
  /** Starts or stops holding the rows in place against the kept RefreshContainer's pull (see ListView.cpp). */
  void holdRowsAgainstPull(bool hold);
  void attachHandlers();
  /** A line for the test's trace (setTrace), if one is set. */
  void trace(const char* pattern, ...) const;

  QueueMicrotask _queueMicrotask;
  std::optional<Callback<void()>> _apply;
  bool _applyScheduled = false;
  bool _showsVertical = true;
  bool _showsHorizontal = true;
  bool _horizontal = false;
  double _crossAxis = 0;
  double _estimate = 44;
  EdgeInsets _padding{0, 0, 0, 0};
  std::optional<std::string> _anchorId;
  double _anchorAlignment = 0;
  std::optional<OnScroll> _onScroll;
  std::optional<Callback<void()>> _onRefresh;
  bool _refreshConfigured = false;
  bool _rowsHeld = false;
  bool _refreshing = false;
  double _refreshOffset = 0;
  std::optional<double> _refreshTint;

  std::unique_ptr<Update> _pending;
  std::shared_ptr<list::Snapshot> _snapshot;
  std::unique_ptr<list::Extents> _extents;
  std::unordered_map<std::string, double> _measured;
  std::map<size_t, std::shared_ptr<Cell>> _active;
  std::unordered_map<std::string, std::vector<std::shared_ptr<Cell>>> _pools;
  std::vector<std::shared_ptr<Cell>> _outgoing;
  double _nextCellId = 0;
  std::optional<Renderer> _renderer;
  std::optional<Callback<void()>> _onApplied;
  int _applyGeneration = 0;
  int _animationGeneration = 0;

  Cell* _binding = nullptr;
  bool _syncing = false;
  /** Row renders the running sync may still do, and whether it wanted more (SyncScope). */
  int _bindBudget = 0;
  bool _budgetExhausted = false;
  bool _fillScheduled = false;
  /** The fill queued is at normal priority; the generation tells a replaced low-priority one to do nothing. */
  bool _fillUrgent = false;
  uint64_t _fillGeneration = 0;
  /** This turn's budget was given (armTurn). */
  bool _turnArmed = false;
  size_t _bindsThisTurn = 0;
  bool _sizeRepositionScheduled = false;
  /** A move of the rows after the pass that resized a row is queued (LayoutRequests::afterPass). */
  bool _rowsMoveInPass = false;
  double _lastSyncOffset = 0;
  std::optional<Range> _lastRange;
  /** How many cells were active when `_lastRange` was synced. */
  size_t _lastRangeActive = 0;
  /** Focus goes back to the ScrollViewer once it is loaded again (restoreAfterReparent). */
  bool _refocus = false;
  /** Where the cells' window is along the scroll axis. */
  double _windowBase = 0;
  /**
   How far the content's start is from its place: rows above the view that measured themselves differently from their
   estimate moved it, instead of the rows in view (compensate).
   */
  double _shift = 0;
  /** The content is longer than placing is precise for, and that was reported (once per data source). */
  bool _lengthReported = false;
  /** The offset along the scroll axis the cells follow: the ScrollViewer's, or one asked of it that has not landed. */
  double _offset = 0;
  std::optional<double> _pendingOffset;
  int _pendingRetries = 0;
  /**
   The pending offset was asked for as the content's end (`scrollProgrammatically`'s `toEnd`: End's or a scroll bar's
   follow-up, the list following its end, a scroll from code to the end or past it), not merely clamped there: rows that
   measure themselves while it is on its way move the end, and it goes on there once it lands, unless the user's input
   is ahead of it.
   */
  bool _pendingToEnd = false;
  double _reportedX = 0;
  double _reportedY = 0;
  double _viewportWidth = 0;
  double _viewportHeight = 0;
  double _contentWidth = 0;
  double _contentHeight = 0;
  bool _paddingChanged = false;
  bool _estimateChanged = false;
  /** The ScrollViewer is on its way to the end of the content as it knew it. */
  bool _headingToEnd = false;
  /** The ScrollViewer is on its way to the content's start (Home, a scroll bar taken to the start). */
  bool _headingToStart = false;
  /** A press on a scroll bar is held. */
  bool _scrollBarHeld = false;
  std::optional<FoldInFlight> _foldInFlight;
  /**
   The view moves, or the user's input is about to move it: from the input (userScrolled) or the first ViewChanging to the
   final ViewChanged, or to a rest check that saw no view event for a while (a wheel at the wall moves nothing; the
   ScrollViewer may leave the tree mid-motion). No programmatic scroll then: one asked between the input and the motion's
   first frame leaves the ScrollViewer's offset and what it shows apart.
   */
  bool _moving = false;
  /** A touch or touchpad manipulation holds the view (DirectManipulationStarted, until Completed). */
  bool _manipulating = false;
  /** View events so far, and how many there were when the rest check was armed. */
  uint64_t _viewEvents = 0;
  uint64_t _restEvents = 0;
  /** Rest checks in a row that found the view still (restCheck). */
  int _quietChecks = 0;
  /** The user's input came and its motion has shown no frame yet (userScrolled, until a ViewChanging). */
  bool _inputAhead = false;
  size_t _restChecksInMotion = 0;
  /** Which way the user's last input went, and whether one came since the last rest check ran. */
  ScrollInput _lastInput = ScrollInput::Unknown;
  bool _inputSinceRestCheck = false;
  /** When the fill on its way was queued, for Stats::longestFillWaitMicroseconds. */
  std::chrono::steady_clock::time_point _fillQueuedAt{};
};

} // namespace margelo::nitro::renderer
