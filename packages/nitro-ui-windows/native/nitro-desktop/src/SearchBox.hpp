// A text box with a search icon and a clear button: the search field and the toolbar's search items. UI thread only.
#pragma once

#include "ControlledText.hpp"

namespace margelo::nitro::desktop {

struct SearchBox {
  /** `onClear` hears of a press of the clear button. */
  SearchBox(ControlledText::Listener listener, std::function<void()> onClear);
  SearchBox(const SearchBox&) = delete;
  SearchBox& operator=(const SearchBox&) = delete;

  controls::Grid root;
  controls::TextBox box;
  controls::FontIcon icon;
  std::shared_ptr<ControlledText> text;

  void setSize(ControlSize size);

private:
  controls::TextBox::TextChanged_revoker _changed;
  mux::FrameworkElement::Loaded_revoker _loaded;
  primitives::ButtonBase::Click_revoker _clear;
};

} // namespace margelo::nitro::desktop
