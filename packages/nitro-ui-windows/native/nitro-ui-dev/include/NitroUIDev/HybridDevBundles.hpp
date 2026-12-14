#pragma once
#include <NitroUIDev/HybridDevBundlesStub.hpp>
#include <optional>
#include <string>

namespace margelo::nitro::dev {

/** The Debug dev session's server and the launcher that picks it. Debug builds only. */
class HybridDevBundles final : public HybridDevBundlesStub {
public:
  HybridDevBundles() = delete;

  static std::string getServerURL();
  static bool isSavedBundle();
  static bool hasAppBundle();
  static void showLauncher(const Callback<void(const std::string&, bool)>& onOpen, const std::optional<Callback<void()>>& onClose);
  static void openAfterRestart(const std::string& serverURL, bool useSavedBundle);
  static void hideLauncher();
};

} // namespace margelo::nitro::dev
