#include <NitroUICore/HybridPerformance.hpp>
#include <chrono>
#include <windows.h>

namespace margelo::nitro::core {
namespace {
  // QueryPerformanceCounter is monotonic and keeps counting across sleep.
  int64_t ticks() {
    LARGE_INTEGER value;
    QueryPerformanceCounter(&value);
    return value.QuadPart;
  }
  double frequency() {
    static const double value = [] {
      LARGE_INTEGER f;
      QueryPerformanceFrequency(&f);
      return static_cast<double>(f.QuadPart);
    }();
    return value;
  }
} // namespace

HybridPerformance::HybridPerformance() : _origin(ticks()) {
  const auto wallTime = std::chrono::system_clock::now().time_since_epoch();
  _timeOrigin = std::chrono::duration<double, std::milli>(wallTime).count();
}
double HybridPerformance::getTimeOrigin() {
  return _timeOrigin;
}
double HybridPerformance::now() {
  return static_cast<double>(ticks() - _origin) * 1000.0 / frequency();
}
} // namespace margelo::nitro::core
