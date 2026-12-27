#pragma once
#include <NitroUICore/HybridApplicationLifecycleSpec.hpp>
#include <memory>

namespace margelo::nitro::core {

/** `Application.state`: `appActivity()` with change events. Returning from the background passes through `inactive`. */
class HybridApplicationLifecycle final : public HybridApplicationLifecycleSpec {
public:
  HybridApplicationLifecycle();
  ~HybridApplicationLifecycle() override;

  ApplicationState getState() override;
  ListenerSubscription addOnStateChangedListener(const Callback<void(ApplicationState)>& listener) override;
  void dispose() override;

private:
  struct Listeners;
  std::shared_ptr<Listeners> _listeners;
};

} // namespace margelo::nitro::core
