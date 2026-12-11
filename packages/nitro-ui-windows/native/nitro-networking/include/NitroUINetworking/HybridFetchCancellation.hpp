#pragma once
#include <NitroUINetworking/HybridFetchCancellationSpec.hpp>
#include <memory>
#include <mutex>
#include <vector>

namespace margelo::nitro::networking {

namespace detail {
  class FetchTask;
}

/** Cancels every request attached to it (an AbortSignal's), including their response bodies. Any thread. */
class HybridFetchCancellation final : public HybridFetchCancellationSpec {
public:
  HybridFetchCancellation() = default;

  bool getCancelled() override;
  void cancel() override;

  /** Attaches a request; false if this was already cancelled (the caller then cancels the request). */
  bool attach(const std::shared_ptr<detail::FetchTask>& task);

private:
  std::mutex _mutex;
  bool _cancelled = false;
  std::vector<std::weak_ptr<detail::FetchTask>> _tasks;
};

} // namespace margelo::nitro::networking
