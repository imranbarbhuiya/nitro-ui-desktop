#pragma once
#include <NitroUINetworking/HybridResponseSpec.hpp>
#include <memory>

namespace margelo::nitro::networking {

namespace detail {
  class FetchTask;
}

/** A response head, and its body as it downloads: whole (`arrayBuffer`, `text`, `json`) or in chunks (`readBodyChunk`). */
class HybridResponse final : public HybridResponseSpec {
public:
  explicit HybridResponse(std::shared_ptr<detail::FetchTask> task);
  /** Nothing can read the body any more: stops downloading it. */
  ~HybridResponse() override;

  std::unordered_map<std::string, std::string> getHeaders() override;
  std::vector<ResponseHeader> getHeaderEntries() override;
  double getStatus() override;
  bool getOk() override;
  std::string getStatusText() override;
  std::string getUrl() override;
  bool getRedirected() override;
  ResponseType getType() override;
  bool getBodyUsed() override;

  Promise<ArrayBuffer> arrayBuffer() override;
  Promise<AnyJSON> json() override;
  Promise<std::string> text() override;
  Promise<std::optional<ArrayBuffer>> readBodyChunk() override;
  void cancelBody() override;

private:
  std::shared_ptr<detail::FetchTask> _task;
};

} // namespace margelo::nitro::networking
