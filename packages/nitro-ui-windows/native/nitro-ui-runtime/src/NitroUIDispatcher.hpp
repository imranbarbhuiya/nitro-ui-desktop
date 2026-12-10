#pragma once

#include <NitroModules/Dispatcher.hpp>
#include <cstddef>
#include <memory>

namespace margelo::nitro::runtime {

using namespace facebook;

/** Windows port of `NitroUIRuntimeCxx/NitroUIDispatcher`: GCD main queue -> registered DispatcherQueue. */
class NitroUIDispatcher final : public nitro::Dispatcher, public std::enable_shared_from_this<NitroUIDispatcher> {
public:
  explicit NitroUIDispatcher(jsi::Runtime& runtime);

  void runSync(std::function<void()>&& function) override;
  void runAsync(std::function<void()>&& function) override;
  bool isOnDispatcher() override;
  void enterJS(jsi::Runtime& runtime) override;
  void leaveJS(jsi::Runtime& runtime) noexcept override;

  void invalidate() noexcept;

private:
  jsi::Runtime& getRuntime();
  void drainMicrotasks(jsi::Runtime& runtime) noexcept;

  jsi::Runtime* _runtime;
  size_t _entryDepth = 0;
};

} // namespace margelo::nitro::runtime
