// How a process of the app asks its widget provider for new timelines: one named event per widget kind.
#pragma once

#include <functional>
#include <memory>
#include <string>
#include <vector>

namespace margelo::nitro::widgets {

/** This process runs the widgets themselves. Their JavaScript may read the app's data but not change it, as on macOS. */
void becomeProvider();
bool isProvider();

/** Asks the provider for new timelines of `kinds`, starting it if a widget is placed and it does not run. Does nothing in the provider, whose `timeline()` would run forever. Any thread, does not wait. */
void requestReload(std::vector<std::string> kinds);

/** The provider's end. `onReload` runs on a pool thread with the kind, until the listener is destroyed. */
class ReloadListener {
public:
  ReloadListener(const std::vector<std::string>& kinds, std::function<void(const std::string&)> onReload);
  ~ReloadListener();
  ReloadListener(const ReloadListener&) = delete;
  ReloadListener& operator=(const ReloadListener&) = delete;

private:
  struct Wait;
  std::vector<std::unique_ptr<Wait>> _waits;
};

} // namespace margelo::nitro::widgets
