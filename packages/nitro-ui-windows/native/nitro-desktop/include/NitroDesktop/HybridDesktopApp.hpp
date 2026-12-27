#pragma once

#include <NitroDesktop/HybridNativeDesktopAppStub.hpp>

namespace margelo::nitro::desktop {

class HybridDesktopApp final : public HybridNativeDesktopAppStub {
public:
  HybridDesktopApp() = delete;
  static void setDockBadge(const std::string& label);
  static std::string getDockBadge();
  static double bounceDock(BounceType type);
  static void cancelBounceDock(double requestId);
  static void hide();
  static void show();
  static void activate();
  static ActivationPolicy getActivationPolicy();
  static bool setActivationPolicy(ActivationPolicy policy);
  static void quit();
  static LaunchAtLoginStatus getLaunchAtLoginStatus();
  static bool setLaunchAtLogin(bool enabled);
  static bool requestSingleInstanceLock(const std::string& lockName);
  static void releaseSingleInstanceLock();
  static DesktopSubscription addOnSecondInstanceListener(const Callback<void(const std::vector<std::string>&)>& listener);
  static DesktopSubscription addOnOpenFilesListener(const Callback<void(const std::vector<std::string>&)>& listener);
  static DesktopSubscription addOnOpenUrlListener(const Callback<void(const std::string&)>& listener);
  static void setShouldQuitHandler(const std::optional<Callback<bool()>>& handler);
  static void addRecentDocument(const std::string& path);
  static void clearRecentDocuments();
  static std::string getPath(SystemPathName name);
  static std::string getLocale();
  static std::vector<std::string> getPreferredLanguages();
  static bool isReducedMotionEnabled();
  static double getAccentColor();
  static std::vector<DisplayInfo> getScreens();
  static DesktopSubscription addOnScreensChangedListener(const Callback<void(const std::vector<DisplayInfo>&)>& listener);
  static DesktopSubscription addOnPowerEventListener(const Callback<void(PowerEventType)>& listener);
};

} // namespace margelo::nitro::desktop
