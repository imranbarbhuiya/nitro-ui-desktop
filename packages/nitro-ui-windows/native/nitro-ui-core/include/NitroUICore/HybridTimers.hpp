#pragma once
#include <NitroUICore/HybridTimersSpec.hpp>
#include <memory>
#include <unordered_map>

namespace margelo::nitro::core {

/**
 Timers on Win32 thread-pool timers. A timer tick posts to the registered UI thread, which runs the
 callback unless the timer was cleared in the meantime. All bookkeeping happens on the UI thread.
 */
class HybridTimers final : public HybridTimersSpec {
public:
  HybridTimers();
  ~HybridTimers() override;

  double setTimeout(const Callback<void()>& callback, double ms) override;
  void clearTimeout(double id) override;
  double setInterval(const Callback<void()>& callback, double ms) override;
  void clearInterval(double id) override;
  void dispose() override;

  struct Timer;

private:
  double schedule(const Callback<void()>& callback, double ms, bool repeats);
  void cancel(double id);

  std::shared_ptr<std::unordered_map<uint32_t, std::shared_ptr<Timer>>> _timers;
  uint32_t _nextId = 1;
};

} // namespace margelo::nitro::core
