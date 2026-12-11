#pragma once
#include <NitroUIRenderer/HybridContainerView.hpp>
#include <NitroUIRenderer/HybridListViewStub.hpp>
#include <NitroUIRenderer/WinView.hpp>
#include <cstdint>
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
  /** The ScrollViewer moved (`final`: it came to rest, or a programmatic change landed), or is about to (`final` false). */
  void viewChanging(double x, double y, bool towardEnd);
  void viewChanged(double x, double y, bool final);
  /** The user scrolled (wheel, touch, keys, a scroll bar): an anchor no longer holds. */
  void userScrolled();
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
    bool anchored = false;
    bool refreshing = false;
    bool refreshShown = false;
  };
  Metrics metrics() const;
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
    size_t syncs = 0;
    double syncMicroseconds = 0;
    double longestSyncMicroseconds = 0;
    size_t animations = 0;
    size_t animationsRunning = 0;
    size_t appliedCalls = 0;
  };
  static Stats stats();
  static void resetSyncTiming();

protected:
  void frameChanged() override;

private:
  struct Cell;
  struct Update;
  using Range = std::pair<size_t, size_t>;

  void scheduleApply();
  void applyPending();
  void apply(Update& update, bool crossAxisChanged);
  bool updateFrame();
  void updateContentLayout(bool crossAxisChanged);
  /** Binds and places the rows in and near view; `atRest` when no ScrollViewer motion runs that a scroll would cut short. */
  void syncVisibleCells(bool atRest = true);
  void recycleOutside(const std::optional<Range>& range);
  bool bindMissing(const Range& range);
  bool bindUntilViewportFilled();
  void alignToAnchor(bool followUp);
  bool scrollToAnchorOnly();
  double bind(Cell& cell, size_t index);
  std::shared_ptr<Cell> dequeue(const std::string& type);
  void recycle(const std::shared_ptr<Cell>& cell);
  void finishAnimations(int generation);
  void cancelOutgoing();
  void snapshotApplied(int generation);
  void disposeCells();
  void updateContentSize();
  list::Extents makeExtents() const;
  std::optional<Range> desiredRange() const;
  std::optional<Range> visibleRange() const;
  void placeCell(Cell& cell, size_t index);
  /** The cell's place in the content: x, y, width, height. */
  void cellFrame(size_t index, double main, double extent, double frame[4]) const;
  double leadingPadding() const;
  double trailingPadding() const;
  double viewportLength() const;
  double maxOffset() const;
  /** Scrolls the ScrollViewer to `offset` along the scroll axis, clamped; the cells follow at once. */
  void scrollProgrammatically(double offset);
  bool clampOffset();
  void updateScrollBars();
  void updateScrollAnchoring();
  void updateRefreshIndicator();
  void attachHandlers();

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
  bool _sizeRepositionScheduled = false;
  double _lastSyncOffset = 0;
  std::optional<Range> _lastRange;
  /** The offset along the scroll axis the cells follow: the ScrollViewer's, or one asked of it that has not landed. */
  double _offset = 0;
  std::optional<double> _pendingOffset;
  int _pendingRetries = 0;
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
};

} // namespace margelo::nitro::renderer
