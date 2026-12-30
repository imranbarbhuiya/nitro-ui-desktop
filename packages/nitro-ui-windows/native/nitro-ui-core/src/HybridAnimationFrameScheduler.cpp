#include <NitroModules/WindowsUIThread.hpp>
#include <NitroUICore/HybridAnimationFrameScheduler.hpp>
#include <NitroUIErrors/UncaughtErrorReporter.hpp>
#include <atomic>
#include <cmath>
#include <mutex>
#include <vector>
#include <windows.h>

namespace margelo::nitro::core {

namespace {
  std::mutex sourceMutex;
  std::shared_ptr<FrameSource> frameSource;

  double nowMs() {
    static const double frequency = [] {
      LARGE_INTEGER f;
      QueryPerformanceFrequency(&f);
      return static_cast<double>(f.QuadPart);
    }();
    LARGE_INTEGER value;
    QueryPerformanceCounter(&value);
    return static_cast<double>(value.QuadPart) * 1000.0 / frequency;
  }
} // namespace

void setFrameSource(std::shared_ptr<FrameSource> source) {
  std::scoped_lock lock(sourceMutex);
  frameSource = std::move(source);
}

struct HybridAnimationFrameScheduler::State : std::enable_shared_from_this<State> {
  std::map<uint32_t, Callback<void(double)>> pending;
  uint32_t nextId = 1;
  double origin = nowMs();
  bool running = false;
  bool disposed = false;
  std::shared_ptr<FrameSource> source;
  PTP_TIMER fallback = nullptr;
  // Set while a fallback tick waits on the UI thread, so a busy UI thread gets one catch-up frame, not a burst.
  std::atomic<bool> fallbackTickQueued{false};

  void tick() {
    if (disposed || pending.empty()) {
      stop();
      return;
    }
    const double timestamp = nowMs() - origin;
    std::vector<uint32_t> ids;
    ids.reserve(pending.size());
    for (const auto& [id, callback] : pending) {
      ids.push_back(id);
    }
    // Each request is removed just before its call: a callback can cancel a later one of the same frame, and the ones it
    // requests wait for the next frame.
    for (const uint32_t id : ids) {
      const auto request = pending.extract(id);
      if (request.empty()) {
        continue;
      }
      try {
        request.mapped().callSync(timestamp);
      } catch (...) {
        nitroui::UncaughtErrorReporter::report(ErrorSource::AnimationFrame, std::current_exception());
      }
    }
    if (pending.empty()) {
      stop();
    }
  }

  void start() {
    if (running || disposed) {
      return;
    }
    running = true;
    {
      std::scoped_lock lock(sourceMutex);
      source = frameSource;
    }
    std::weak_ptr<State> weak = weak_from_this();
    if (source != nullptr) {
      source->start([weak] {
        if (auto state = weak.lock()) {
          state->tick();
        }
      });
      return;
    }
    // Console fallback: 16 ms thread-pool timer posting to the UI thread.
    auto* holder = new std::weak_ptr<State>(weak);
    fallback = CreateThreadpoolTimer(
        [](PTP_CALLBACK_INSTANCE, PVOID context, PTP_TIMER) {
          auto weakState = *static_cast<std::weak_ptr<State>*>(context);
          auto queued = weakState.lock();
          if (queued == nullptr || queued->fallbackTickQueued.exchange(true)) {
            return;
          }
          nitro::windows::enqueueOnUIThread([weakState] {
            if (auto state = weakState.lock()) {
              state->fallbackTickQueued = false;
              state->tick();
            }
          });
        },
        holder, nullptr);
    FILETIME due{};
    ULARGE_INTEGER value;
    value.QuadPart = static_cast<ULONGLONG>(-160'000LL);
    due.dwLowDateTime = value.LowPart;
    due.dwHighDateTime = value.HighPart;
    SetThreadpoolTimer(fallback, &due, 16, 0);
    fallbackContext = holder;
  }

  void stop() {
    if (!running) {
      return;
    }
    running = false;
    if (source != nullptr) {
      source->stop();
      source.reset();
    }
    if (fallback != nullptr) {
      SetThreadpoolTimer(fallback, nullptr, 0, 0);
      WaitForThreadpoolTimerCallbacks(fallback, TRUE);
      CloseThreadpoolTimer(fallback);
      fallback = nullptr;
      delete static_cast<std::weak_ptr<State>*>(fallbackContext);
      fallbackContext = nullptr;
    }
  }

  void* fallbackContext = nullptr;
};

HybridAnimationFrameScheduler::HybridAnimationFrameScheduler() : _state(std::make_shared<State>()) {}

HybridAnimationFrameScheduler::~HybridAnimationFrameScheduler() {
  dispose();
}

double HybridAnimationFrameScheduler::requestAnimationFrame(const Callback<void(double)>& callback) {
  const uint32_t id = _state->nextId++;
  _state->pending.emplace(id, callback);
  _state->start();
  return static_cast<double>(id);
}

void HybridAnimationFrameScheduler::cancelAnimationFrame(double id) {
  if (!std::isfinite(id) || id < 1) {
    return;
  }
  _state->pending.erase(static_cast<uint32_t>(id));
}

void HybridAnimationFrameScheduler::dispose() {
  if (_state->disposed) {
    return;
  }
  _state->disposed = true;
  _state->pending.clear();
  _state->stop();
}

} // namespace margelo::nitro::core
