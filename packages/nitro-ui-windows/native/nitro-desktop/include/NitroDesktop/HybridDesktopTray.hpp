#pragma once

// winnt.h defines DELETE, also a member of the generated MenuItemRole enum.
#pragma push_macro("DELETE")
#undef DELETE
#include <NitroDesktop/HybridNativeDesktopTraySpec.hpp>
#pragma pop_macro("DELETE")

namespace margelo::nitro::desktop {

struct DesktopTrayState;

class HybridDesktopTray final : public HybridNativeDesktopTraySpec {
public:
  explicit HybridDesktopTray(const TrayOptions& options);

  bool getIsRemoved() override;
  std::string getTitle() override;
  void setTitle(const std::string& title) override;
  std::string getTooltip() override;
  void setTooltip(const std::string& tooltip) override;
  void setIconFromFile(const std::string& path, bool isTemplate) override;
  void setIconFromImage(const std::shared_ptr<renderer::HybridImageSpec>& image, bool isTemplate) override;
  void setIconFromSymbol(const std::string& symbolName, bool isTemplate) override;
  void setMenu(const std::vector<FlatMenuItem>& items, const Callback<void(const std::string&)>& onClick) override;
  void clearMenu() override;
  void setOnClickListener(const std::optional<Callback<void(TrayClickButton)>>& listener) override;
  void remove() override;

private:
  std::shared_ptr<DesktopTrayState> active() const;
  // The UI thread owns the tray until remove() or reload, even if Hermes collects this wrapper.
  std::weak_ptr<DesktopTrayState> _state;
};

} // namespace margelo::nitro::desktop
