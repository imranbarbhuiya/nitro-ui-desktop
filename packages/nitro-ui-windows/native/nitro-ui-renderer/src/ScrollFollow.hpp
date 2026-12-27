#pragma once
#include "NativeElement.hpp"

namespace margelo::nitro::renderer {

/** Marks `content` as a list's scrolled content, so the scroll views' touch rules (followContent) apply to the list. */
void markListContent(const mux::Controls::Canvas& content);

/** Focus empty space in a scroll view or list without stealing a press that focused a child. */
void focusScrollerOnPress(const mux::Controls::ScrollViewer& viewer, const mux::Input::PointerRoutedEventArgs& args);

/**
 An axis scrolls when the content is larger than the view along it, and touch drags along an axis with nothing to scroll
 go to the scroll views around this one (see ScrollView.cpp). For a scroll view's or a list's own ScrollViewer.
 */
void followContent(const mux::Controls::ScrollViewer& viewer);

/** The scroll views and lists inside `element` follow again: whether `element` scrolls along an axis changed. */
void followDescendants(const mux::DependencyObject& element);

} // namespace margelo::nitro::renderer
