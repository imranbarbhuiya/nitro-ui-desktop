#pragma once

#include <NitroDesktop/HybridNativeDesktopDialogStub.hpp>

namespace margelo::nitro::desktop {

class HybridDesktopDialog final : public HybridNativeDesktopDialogStub {
public:
  HybridDesktopDialog() = delete;
  using ParentWindow = std::optional<std::shared_ptr<HybridNativeDesktopWindowSpec>>;
  using ParentView = std::optional<std::shared_ptr<renderer::HybridViewSpec>>;

  static Promise<OpenDialogResult> showOpenDialog(const OpenDialogOptions& options, const ParentWindow& parentWindow,
                                                  const ParentView& parentView);
  static Promise<SaveDialogResult> showSaveDialog(const SaveDialogOptions& options, const ParentWindow& parentWindow,
                                                  const ParentView& parentView);
  static Promise<MessageBoxResult> showMessageBox(const MessageBoxOptions& options, const ParentWindow& parentWindow,
                                                  const ParentView& parentView);
};

} // namespace margelo::nitro::desktop
