#include "LayoutRequests.hpp"
#include "NativeElement.hpp"
#include <NitroModules/GlobalErrorHandler.hpp>
#include <NitroModules/NitroDefines.hpp>
#include <NitroModules/WindowsUIThread.hpp>
#include <NitroUIRenderer/WinView.hpp>
#include <algorithm>
#include <memory>
#include <mutex>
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
constexpr int kLayoutPassLimit = 8;

struct State {
  std::vector<std::weak_ptr<WinView>> requests;
  std::vector<std::function<void()>> followUps;
  bool flushQueued = false;
  bool running = false;
  // Whether the passes running are the queued task's.
  bool fromQueue = false;
  // The passes that ran from layout since the last queued task ran, and how many of them each view asked for.
  int layoutPasses = 0;
  std::unordered_map<const WinView*, int> asks;
  size_t requested = 0;
  size_t laidOut = 0;
  int mostLayoutPasses = 0;
  size_t limited = 0;
  size_t repeated = 0;
#if defined(NITRO_DEBUG)
  std::unordered_set<std::string> reportedTypes;
#endif
};

State& state() {
  static State instance;
  return instance;
}

void reportCurrent() {
  GlobalErrorHandler::reportError(ErrorSource::UICallback, std::current_exception());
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

void reportPassLimit([[maybe_unused]] WinView& view) {
#if defined(NITRO_DEBUG)
  const std::string type = view.typeName();
  if (!state().reportedTypes.insert(type).second) {
    return;
  }
  try {
    throw std::runtime_error(type + " asked for layout again after each of " + std::to_string(kLayoutPassLimit) +
                             " layout passes before the UI thread's queue ran. Call invalidateLayout() only when the content's size changed, not every "
                             "time the view receives a frame in frameChanged.");
  } catch (...) {
    reportCurrent();
  }
#endif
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

void queueFlush() {
  auto& current = state();
  if (current.flushQueued) {
    return;
  }
  const bool queued = winrt::Microsoft::UI::Dispatching::DispatcherQueue::GetForCurrentThread().TryEnqueue([] {
    auto& flushing = state();
    flushing.flushQueued = false;
    flushing.layoutPasses = 0;
    flushing.asks.clear();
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
  });
  current.flushQueued = queued;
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
  const int asks = pending ? current.asks[&view] : ++current.asks[&view];
  bool laidOutNext = false;
  if (current.layoutPasses < kLayoutPassLimit) {
    if (auto panel = panelAbove(view)) {
      panel.InvalidateMeasure();
      laidOutNext = true;
    }
  } else if (!pending) {
    // Past the limit the request waits for the queued task: runFromLayout runs no more passes until then. Many views
    // that each ask once (every multiline input in a window resized, each in a view of its own, gets its pass in a
    // layout iteration of its own) reach the limit too: only a view that asked again after each of the passes is
    // reported.
    ++current.limited;
    if (asks >= kLayoutPassLimit) {
      ++current.repeated;
      reportPassLimit(view);
    }
  }
  if (pending) {
    return;
  }
  current.requests.push_back(shared);
  // A request from the queued task's own passes waits for the layout of its panel, which comes after the frame is drawn
  // and input handled. Another queued task would run first, and views that keep resizing each other would keep the UI
  // thread's queue busy for good: no frame, input or timer would get a turn.
  if (current.fromQueue && laidOutNext) {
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
  return {current.requested, current.requests.size() + current.followUps.size(), current.laidOut, current.mostLayoutPasses, current.limited, current.repeated};
}

void resetMostLayoutPasses() {
  state().mostLayoutPasses = 0;
}

} // namespace LayoutRequests

} // namespace margelo::nitro::renderer
