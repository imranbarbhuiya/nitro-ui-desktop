// Layers over a window's content that are not the app's: the Debug dev tools (nitro-ui-dev) mark theirs.
#pragma once

#include "WinUI.hpp"

namespace margelo::nitro::renderer {

/**
 Marks `layer`, an element over a window's content that is not the app's, or unmarks it. While the focus is in it, an
 open sheet does not pull the focus back under it (Sheet.cpp), and the window's key listeners and Escape (which asks the
 topmost sheet to dismiss) leave the keys to it (Window.cpp). UI thread.
 */
void setOverlayLayer(const mux::UIElement& layer, bool overlay);
/** Whether `element` is in a layer `setOverlayLayer` marked. */
bool inOverlayLayer(const mux::DependencyObject& element);

} // namespace margelo::nitro::renderer
