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
  /** The version of the app bundle that runs, which the dev server compares with its own; nullopt from an older server. */
  static std::optional<std::string> getBundleID();
  /** Whether the saved bundle runs because the server did not answer. */
  static bool isOfflineBundle();
  static bool hasAppBundle();
  static void showLauncher(const Callback<void(const std::string&)>& onOpen, const std::optional<Callback<void()>>& onClose);
  static void openAfterRestart(const std::string& serverURL);
  static void hideLauncher();
};

} // namespace margelo::nitro::dev
