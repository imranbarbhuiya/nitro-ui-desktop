#include "LayoutRequests.hpp"
#include "NativeElement.hpp"
#include <NitroUIErrors/UncaughtErrorReporter.hpp>
#include <NitroModules/NitroDefines.hpp>
#include <NitroModules/WindowsUIThread.hpp>
#include <NitroUIRenderer/WinView.hpp>
#include <algorithm>
#include <chrono>
#include <memory>
#include <mutex>
#include <optional>
#include <stdexcept>
#include <string>
#include <unordered_map>
#include <unordered_set>
#include <utility>
#include <vector>

namespace margelo::nitro::renderer {

namespace {

// Edits and updates do not add up to this many passes from layout before a queued task runs. A view that calls
// `invalidateLayout()` every time it receives a frame, in `frameChanged`, does, and would otherwise keep XAML's layout
// pass from finishing (XAML gives up on it as a layout cycle).
constexpr int kLayoutPassLimit = LayoutRequests::kPassLimit;

// The passes up to the limit are a runaway when this many of their requests came from views that had asked already
// since the last queued task ran, and one view asked at least kRunawayAsks times: views that keep resizing themselves or
// each other from `frameChanged`. Many views that each ask once (every multiline input in a window resized) reach the
// limit too, and are not a runaway, nor are self-sizing inputs that each ask twice (for a new width, then the height it
// gives their text).
constexpr int kRunawayRepeats = kLayoutPassLimit / 2;
constexpr int kRunawayAsks = 3;

// How long a request that the queued task's own passes caused waits for a layout to pick it up before a pass runs for it
// anyway: about a frame. A layout pass may never measure its panel (one in a collapsed subtree, such as a tab not shown,
// or in no window), and a timer lets the frame, input and other work in the UI thread's queue run first.
constexpr auto kFallbackDelay = std::chrono::milliseconds(16);

struct Asks {
  int count = 0;
  // `typeName()` is a literal: still readable after the view is gone.
  const char* type = "";
};

struct State {
  std::vector<std::weak_ptr<WinView>> requests;
  std::vector<std::function<void()>> followUps;
  bool flushQueued = false;
  bool running = false;
  // Whether the passes running are the queued task's (or the fallback's), and whether the fallback's timer is running.
  bool fromQueue = false;
  bool fallbackArmed = false;
  // The passes that ran from layout since the last queued task ran, how many of them each view asked for, and whether
  // they were judged a runaway yet (once, at the first request past the limit).
  int layoutPasses = 0;
  std::unordered_map<const WinView*, Asks> asks;
  bool judged = false;
  size_t requested = 0;
  size_t laidOut = 0;
  int mostLayoutPasses = 0;
  size_t limited = 0;
  size_t repeated = 0;
  size_t reported = 0;
#if defined(NITRO_DEBUG)
  // The views of each runaway reported, by type: one report for each set of types.
  std::unordered_set<std::string> reportedTypes;
#endif
};

State& state() {
  static State instance;
  return instance;
}

void reportCurrent() {
  nitroui::UncaughtErrorReporter::report(ErrorSource::UICallback, std::current_exception());
}

void installTeardownHook() {
  static std::once_flag once;
  std::call_once(once, [] {
    windows::addRuntimeTeardownHook([] {
      // The views go with the runtime: nothing waits for a pass after it, and a queued task finds nothing to do.
      auto& current = state();
      current.requests.clear();
      current.followUps.clear();
      current.layoutPasses = 0;
      current.asks.clear();
      current.judged = false;
    });
  });
}

bool sameView(const std::weak_ptr<WinView>& request, const std::shared_ptr<WinView>& view) {
  return !request.owner_before(view) && !view.owner_before(request);
}

/** The NitroPanel at or above the view's element, whose MeasureOverride runs the passes: null when it is in none. */
winrt::NitroWin::NitroPanel panelAbove(WinView& view) {
  mux::DependencyObject current = view.native().element;
  while (current != nullptr) {
    if (auto panel = current.try_as<winrt::NitroWin::NitroPanel>()) {
      return panel;
    }
    current = mux::Media::VisualTreeHelper::GetParent(current);
  }
  return nullptr;
}

/** Whether the passes up to the limit were a runaway, and in Debug builds the report naming the views that kept asking. */
bool judgeRunaway() {
  auto& current = state();
  std::vector<Asks> again;
  std::vector<int> counts;
  for (const auto& [view, asks] : current.asks) {
    counts.push_back(asks.count);
    if (asks.count > 1) {
      again.push_back(asks);
    }
  }
  if (!LayoutRequests::isRunaway(counts)) {
    return false;
  }
#if defined(NITRO_DEBUG)
  std::sort(again.begin(), again.end(), [](const Asks& a, const Asks& b) { return a.count != b.count ? a.count > b.count : std::string(a.type) < b.type; });
  std::vector<std::string> types;
  std::string views;
  for (const auto& asks : again) {
    types.emplace_back(asks.type);
    views += (views.empty() ? "" : ", ") + std::string(asks.type) + " " + std::to_string(asks.count) + " times";
  }
  std::sort(types.begin(), types.end());
  types.erase(std::unique(types.begin(), types.end()), types.end());
  std::string key;
  for (const auto& type : types) {
    key += type + ",";
  }
  if (current.reportedTypes.insert(key).second) {
    ++current.reported;
    try {
      throw std::runtime_error("Layout runaway: views kept asking for layout in the " + std::to_string(kLayoutPassLimit) +
                               " layout passes before the UI thread's queue ran (" + views +
                               "). The rest of their requests wait for a queued task, and the runaway goes on every frame. A view that changes "
                               "its own size or another view's every time it receives a frame in frameChanged causes this: call invalidateLayout() "
                               "only when the content's size changed.");
    } catch (...) {
      reportCurrent();
    }
  }
#endif
  return true;
}

void runPending() {
  auto& current = state();
  // A request that one of these passes causes gets a pass of its own.
  auto requests = std::move(current.requests);
  current.requests.clear();
  current.running = true;
  for (const auto& request : requests) {
    if (auto view = request.lock()) {
      ++current.laidOut;
      // A React update that ran first left the tree clean, and this does nothing. A measure that throws (a XAML call that
      // failed) costs that tree its pass, not the other trees.
      try {
        NLLayoutIfNeeded(view->node());
      } catch (...) {
        reportCurrent();
      }
    }
  }
  // The follow-ups are part of the pass: they can run inside a React commit too. One that asks for another follow-up
  // (a row it moved resized again) gets it in this pass, up to the limit; the rest wait for the next pass.
  for (int round = 0; round < kLayoutPassLimit && !current.followUps.empty(); ++round) {
    auto work = std::move(current.followUps);
    current.followUps.clear();
    for (auto& item : work) {
      try {
        item();
      } catch (...) {
        reportCurrent();
      }
    }
  }
  current.running = false;
}

/** The queued task's work, and the fallback's: the pending requests' passes, the limit counted from none again. */
void flushFromQueue() {
  auto& flushing = state();
  flushing.layoutPasses = 0;
  flushing.asks.clear();
  flushing.judged = false;
  if (flushing.requests.empty() || flushing.running) {
    return;
  }
  flushing.fromQueue = true;
  try {
    runPending();
  } catch (...) {
    reportCurrent();
  }
  flushing.fromQueue = false;
}

void queueFlush() {
  auto& current = state();
  if (current.flushQueued) {
    return;
  }
  const bool queued = winrt::Microsoft::UI::Dispatching::DispatcherQueue::GetForCurrentThread().TryEnqueue([] {
    state().flushQueued = false;
    flushFromQueue();
  });
  current.flushQueued = queued;
}

/**
 Runs the pending passes after kFallbackDelay, unless a queued task will. For requests that the queued task's own passes
 caused: XAML lays their panel out in the next frame if it measures it at all, and if it does not, this runs them.
 */
void armFallback() {
  auto& current = state();
  if (current.fallbackArmed || current.flushQueued) {
    return;
  }
  // Never released: a timer released at exit, after the UI thread's queue shut down, would call into it.
  static auto* const timer = new std::optional<winrt::Microsoft::UI::Dispatching::DispatcherQueueTimer>();
  if (!timer->has_value()) {
    auto queue = winrt::Microsoft::UI::Dispatching::DispatcherQueue::GetForCurrentThread();
    if (queue == nullptr) {
      return;
    }
    timer->emplace(queue.CreateTimer());
    (*timer)->Interval(kFallbackDelay);
    (*timer)->IsRepeating(false);
    (*timer)->Tick([](auto&&, auto&&) {
      state().fallbackArmed = false;
      flushFromQueue();
    });
  }
  current.fallbackArmed = true;
  (*timer)->Start();
}

} // namespace

namespace LayoutRequests {

void add(WinView& view) {
  installTeardownHook();
  auto& current = state();
  ++current.requested;
  // Typing can change the text more than once per edit. One request covers the view until its pass ran.
  auto shared = view.sharedView();
  const bool pending = std::any_of(current.requests.begin(), current.requests.end(), [&shared](const auto& request) { return sameView(request, shared); });
  if (!pending) {
    auto& asks = current.asks[&view];
    ++asks.count;
    asks.type = view.typeName();
  }
  if (current.layoutPasses < kLayoutPassLimit) {
    if (auto panel = panelAbove(view)) {
      panel.InvalidateMeasure();
    }
  } else if (!pending) {
    // Past the limit the request waits for the queued task: runFromLayout runs no more passes until then. Many views
    // that each ask once (every multiline input in a window resized, each in a view of its own, gets its pass in a
    // layout iteration of its own) reach the limit too: only views that kept asking again are a runaway.
    ++current.limited;
    if (!current.judged) {
      current.judged = true;
      if (judgeRunaway()) {
        ++current.repeated;
      }
    }
  }
  if (pending) {
    // Something runs it already: a queued task, or the fallback for a request from the queued task's passes.
    if (!current.flushQueued) {
      armFallback();
    }
    return;
  }
  current.requests.push_back(shared);
  // A request from the queued task's own passes waits for a layout of its panel, which comes after the frame is drawn
  // and input handled, or for the fallback when no layout measures that panel. Another queued task would run first,
  // and views that keep resizing each other would keep the UI thread's queue busy for good: no frame, input or timer
  // would get a turn.
  if (current.fromQueue) {
    armFallback();
    return;
  }
  queueFlush();
}

void runFromLayout() {
  auto& current = state();
  // Past the limit the requests wait for the queued task, even when XAML measures a panel again for another reason (a
  // frame a pass applied invalidates its panel): otherwise views that keep resizing each other keep the layout pass
  // going until XAML gives up on it as a layout cycle.
  if (current.requests.empty() || current.running || current.layoutPasses >= kLayoutPassLimit) {
    return;
  }
  ++current.layoutPasses;
  current.mostLayoutPasses = std::max(current.mostLayoutPasses, current.layoutPasses);
  runPending();
}

bool isRunning() {
  return state().running;
}

void afterPass(std::function<void()> work) {
  state().followUps.push_back(std::move(work));
}

Stats stats() {
  const auto& current = state();
  const size_t pending = current.requests.size() + current.followUps.size();
  return {current.requested,         pending,          current.laidOut,
          current.mostLayoutPasses, current.limited,  current.repeated,
          current.reported,         pending == 0 || current.flushQueued || current.fallbackArmed};
}

bool isRunaway(const std::vector<int>& asks) {
  int repeats = 0;
  int most = 0;
  for (const int count : asks) {
    most = std::max(most, count);
    repeats += std::max(count - 1, 0);
  }
  return repeats >= kRunawayRepeats && most >= kRunawayAsks;
}

bool reportsRunaways() {
#if defined(NITRO_DEBUG)
  return true;
#else
  return false;
#endif
}

void resetMostLayoutPasses() {
  state().mostLayoutPasses = 0;
}

} // namespace LayoutRequests

} // namespace margelo::nitro::renderer
