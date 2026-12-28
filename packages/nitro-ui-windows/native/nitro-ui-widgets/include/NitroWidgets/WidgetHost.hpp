#pragma once
#include <filesystem>
#include <functional>

namespace margelo::nitro::widgets {

/** How the app's executable runs the widget bundle. All of it on the UI thread. */
struct WidgetScript {
  /** Creates a runtime and runs the bundle, which creates a WidgetProvider for each widget. Throws when that fails. */
  std::function<void()> load;
  /** Destroys the runtime. */
  std::function<void()> unload;
};

/** Serves the Widgets Board until the user has removed every widget of the app. Returns the process's exit code. */
int serveWidgets(const WidgetScript& script);

/**
 Draws every widget in each of its sizes, light and dark, into PNG files in `directory`, without installing the app.
 Returns the process's exit code: 1 when one failed.
 */
int previewWidgets(const WidgetScript& script, const std::filesystem::path& directory);

/** Sends the process's output to a log in the app's data folder, because Windows starts the provider without a console. */
void logToFile();

} // namespace margelo::nitro::widgets
