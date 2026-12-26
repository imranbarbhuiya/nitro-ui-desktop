#pragma once

#include <NitroDesktop/HybridNativeDesktopClipboardSpec.hpp>

namespace margelo::nitro::desktop {

/** The Windows system clipboard. An empty pasteboard name also selects it. */
class HybridDesktopClipboard final : public HybridNativeDesktopClipboardSpec {
public:
  explicit HybridDesktopClipboard(const std::optional<std::string>& pasteboardName);

  double getChangeCount() override;
  std::optional<std::string> getText() override;
  void setText(const std::string& text) override;
  std::optional<std::string> getHtml() override;
  void setHtml(const std::string& html, const std::optional<std::string>& fallbackText) override;
  std::optional<std::shared_ptr<renderer::HybridImageSpec>> getImage() override;
  void setImage(const std::shared_ptr<renderer::HybridImageSpec>& image) override;
  std::vector<std::string> getFiles() override;
  void setFiles(const std::vector<std::string>& paths) override;
  void clear() override;
  void release() override;
};

} // namespace margelo::nitro::desktop
