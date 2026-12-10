#pragma once
#include <NitroUICore/HybridPerformanceSpec.hpp>
#include <cstdint>

namespace margelo::nitro::core {
class HybridPerformance final : public HybridPerformanceSpec {
public:
  HybridPerformance();
  double getTimeOrigin() override;
  double now() override;

private:
  int64_t _origin;
  double _timeOrigin;
};
} // namespace margelo::nitro::core
