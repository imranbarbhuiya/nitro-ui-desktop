#include <NitroModules/WindowsUIThread.hpp>
#include <NitroUICore/HybridTimers.hpp>
#include <NitroUIErrors/UncaughtErrorReporter.hpp>
#include <atomic>
#include <cmath>
#include <limits>
#include <windows.h>

namespace margelo::nitro::core {

struct HybridTimers::Timer {
  Callback<void()> callback;
  bool repeats = false;
  std::atomic<bool> cancelled{false};
  // Set while a tick waits on the UI thread, so a busy UI thread gets one late call, not a burst.
  std::atomic<bool> tickQueued{false};
  PTP_TIMER handle = nullptr;
  uint32_t id = 0;
  std::weak_ptr<std::unordered_map<uint32_t, std::shared_ptr<Timer>>> owner;
  // Keeps the timer alive while the thread pool may still call back.
  std::shared_ptr<Timer> self;

  explicit Timer(const Callback<void()>& cb) : callback(cb) {}
};

namespace {
  // Same normalization as the spec: non-finite, negative or > 2^31-1 become zero.
  DWORD normalize(double ms) {
    if (!std::isfinite(ms) || ms < 0 || ms > static_cast<double>(std::numeric_limits<int32_t>::max())) {
      return 0;
    }
    return static_cast<DWORD>(ms);
  }

  void release(const std::shared_ptr<HybridTimers::Timer>& timer);

  void CALLBACK onTick(PTP_CALLBACK_INSTANCE, PVOID context, PTP_TIMER) {
    auto* timer = static_cast<HybridTimers::Timer*>(context);
    if (timer->cancelled) {
      return;
    }
    std::shared_ptr<HybridTimers::Timer> strong = timer->self;
    if (strong == nullptr || strong->tickQueued.exchange(true)) {
      return;
    }
    nitro::windows::enqueueOnUIThread([strong] {
      strong->tickQueued = false;
      if (strong->cancelled) {
        return;
      }
      if (!strong->repeats) {
        if (auto timers = strong->owner.lock()) {
          timers->erase(strong->id);
        }
        // Fired once: close the pool timer and drop `self` (safe here, on the UI thread). `strong` keeps the
        // callback alive until it returns.
        release(strong);
      }
      // Called in this task, not in one of its own that a clearTimeout in between could no longer stop.
      try {
        strong->callback.callSync();
      } catch (...) {
        nitroui::UncaughtErrorReporter::report(ErrorSource::Timer, std::current_exception());
      }
    });
  }

  void release(const std::shared_ptr<HybridTimers::Timer>& timer) {
    timer->cancelled = true;
    if (timer->handle != nullptr) {
      SetThreadpoolTimer(timer->handle, nullptr, 0, 0);
      // Never wait from inside a callback; the pool may still be delivering a tick, which then
      // sees `cancelled` and returns.
      WaitForThreadpoolTimerCallbacks(timer->handle, TRUE);
      CloseThreadpoolTimer(timer->handle);
      timer->handle = nullptr;
    }
    timer->self.reset();
  }
} // namespace

HybridTimers::HybridTimers() : _timers(std::make_shared<std::unordered_map<uint32_t, std::shared_ptr<Timer>>>()) {}

HybridTimers::~HybridTimers() {
  dispose();
}

double HybridTimers::schedule(const Callback<void()>& callback, double ms, bool repeats) {
  DWORD delay = normalize(ms);
  if (repeats && delay < 1) {
    delay = 1;
  }
  auto timer = std::make_shared<Timer>(callback);
  timer->repeats = repeats;
  timer->id = _nextId++;
  timer->owner = _timers;
  timer->self = timer;
  timer->handle = CreateThreadpoolTimer(&onTick, timer.get(), nullptr);
  if (timer->handle == nullptr) {
    throw std::runtime_error("CreateThreadpoolTimer failed");
  }
  // Relative due time in 100 ns units (negative = relative).
  ULARGE_INTEGER due;
  due.QuadPart = static_cast<ULONGLONG>(-static_cast<LONGLONG>(delay) * 10'000);
  FILETIME dueTime;
  dueTime.dwLowDateTime = due.LowPart;
  dueTime.dwHighDateTime = due.HighPart;
  (*_timers)[timer->id] = timer;
  SetThreadpoolTimer(timer->handle, &dueTime, repeats ? delay : 0, 0);
  return static_cast<double>(timer->id);
}

void HybridTimers::cancel(double id) {
  if (!std::isfinite(id) || id < 1) {
    return;
  }
  auto found = _timers->find(static_cast<uint32_t>(id));
  if (found == _timers->end()) {
    return;
  }
  auto timer = found->second;
  _timers->erase(found);
  release(timer);
}

double HybridTimers::setTimeout(const Callback<void()>& callback, double ms) {
  return schedule(callback, ms, false);
}
void HybridTimers::clearTimeout(double id) {
  cancel(id);
}
double HybridTimers::setInterval(const Callback<void()>& callback, double ms) {
  return schedule(callback, ms, true);
}
void HybridTimers::clearInterval(double id) {
  cancel(id);
}

void HybridTimers::dispose() {
  auto timers = std::move(*_timers);
  _timers->clear();
  for (auto& [id, timer] : timers) {
    release(timer);
  }
}

} // namespace margelo::nitro::core
