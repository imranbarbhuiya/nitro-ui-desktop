#include "Attachment.hpp"
#include "DesktopPaths.hpp"
#include <NitroUIErrors/UncaughtErrorReporter.hpp>
#include <winrt/Windows.ApplicationModel.DataTransfer.h>
#include <winrt/Windows.Storage.h>
#include <algorithm>
#include <utility>

namespace margelo::nitro::desktop {

namespace mux = winrt::Microsoft::UI::Xaml;
namespace transfer = winrt::Windows::ApplicationModel::DataTransfer;
namespace storage = winrt::Windows::Storage;
namespace wf = winrt::Windows::Foundation;

struct AttachmentDrag {
  winrt::weak_ref<mux::FrameworkElement> element;
  wf::IInspectable previousCanDrag{nullptr}, previousAllowDrop{nullptr};
  bool dragging = false;
  bool hovering = false;
  uint64_t sourceGeneration = 0;
  uint64_t dropGeneration = 0;
  mux::UIElement::DragStarting_revoker starting;
  mux::UIElement::DropCompleted_revoker completed;
  mux::UIElement::DragLeave_revoker leave;
  mux::UIElement::Drop_revoker drop;
  mux::FrameworkElement::Unloaded_revoker unloaded;
  wf::IInspectable over{nullptr};
};

namespace {
using Operation = transfer::DataPackageOperation;
using Format = transfer::StandardDataFormats;
using WeakState = std::weak_ptr<ViewAttachmentState>;

std::shared_ptr<ViewAttachmentState> active(const WeakState& weak) {
  const auto state = weak.lock();
  return state && !state->detached && state->dragState && !state->view.expired() ? state : nullptr;
}

// A callback can replace itself or detach its view.
template <class Listener, class... Args>
void emit(std::optional<Listener> callback, Args&&... args) noexcept {
  if (!callback) return;
  try {
    callback->callSync(std::forward<Args>(args)...);
  } catch (...) {
    nitroui::UncaughtErrorReporter::report(ErrorSource::UICallback, std::current_exception());
  }
}

void hover(ViewAttachmentState& state, bool over) {
  if (std::exchange(state.dragState->hovering, over) != over) emit(state.onDragHoverChange, over);
}

bool hasItems(const DragDropPayload& payload) {
  return (payload.text && !payload.text->empty()) ||
         std::any_of(payload.files.begin(), payload.files.end(), [](const auto& path) { return !path.empty(); });
}

bool accepts(const mux::DragEventArgs& args) {
  if (!(static_cast<uint32_t>(args.AllowedOperations()) & static_cast<uint32_t>(Operation::Copy))) return false;
  const auto data = args.DataView();
  return data && (data.Contains(Format::Text()) || data.Contains(Format::StorageItems()));
}

// Preserve an unset dependency property too, so disabling a drag source or target restores styling.
void enable(const mux::UIElement& element, const mux::DependencyProperty& property, wf::IInspectable& previous, bool enabled) {
  if (enabled && !previous) {
    previous = element.ReadLocalValue(property);
    element.SetValue(property, winrt::box_value(true));
  } else if (!enabled && previous) {
    if (previous == mux::DependencyProperty::UnsetValue()) element.ClearValue(property);
    else element.SetValue(property, previous);
    previous = nullptr;
  }
}

wf::IAsyncAction writeData(transfer::DataPackage data, DragDropPayload payload) {
  data.RequestedOperation(Operation::Copy);
  if (payload.text && !payload.text->empty()) data.SetText(winrt::to_hstring(*payload.text));
  if (payload.files.empty()) co_return;

  // Resolving the local path and its attributes can block. Return to the originating apartment
  // before writing to the drag's data package.
  winrt::apartment_context ui;
  co_await winrt::resume_background();
  std::vector<storage::IStorageItem> items;
  for (const auto& path : payload.files) {
    if (path.empty()) continue;
    const auto local = existingLocalPath(path);
    const auto attributes = GetFileAttributesW(local.c_str());
    if (attributes == INVALID_FILE_ATTRIBUTES) winrt::throw_last_error();
    if (attributes & FILE_ATTRIBUTE_DIRECTORY) {
      const auto folder = co_await storage::StorageFolder::GetFolderFromPathAsync(local);
      items.push_back(folder.as<storage::IStorageItem>());
    } else {
      const auto file = co_await storage::StorageFile::GetFileFromPathAsync(local);
      items.push_back(file.as<storage::IStorageItem>());
    }
  }
  co_await ui;
  if (!items.empty()) data.SetStorageItems(winrt::single_threaded_vector<storage::IStorageItem>(std::move(items)), true);
}

// The caller awaits this operation with its own DropEvent on the coroutine frame. A source may
// advertise a format it later cannot supply. Still deliver the other format if it is readable.
wf::IAsyncAction readData(transfer::DataPackageView data, DropEvent& event) {
  if (data.Contains(Format::Text())) {
    try {
      event.text = winrt::to_string(co_await data.GetTextAsync());
    } catch (const winrt::hresult_error&) {}
  }
  if (data.Contains(Format::StorageItems())) {
    try {
      const auto items = co_await data.GetStorageItemsAsync();
      for (const auto& item : items) {
        const auto path = item.Path();
        if (!path.empty()) event.files.push_back(winrt::to_string(path));
      }
    } catch (const winrt::hresult_error&) {}
  }
}

struct Deferral {
  mux::DragOperationDeferral value{nullptr};
  ~Deferral() {
    if (!value) return;
    try {
      value.Complete();
    } catch (const winrt::hresult_error&) {
      // The drag or window may have gone away while resolving files.
    }
  }
};

winrt::fire_and_forget startDrag(WeakState weak, mux::DragStartingEventArgs args, DragDropPayload payload, uint64_t generation) {
  Deferral deferral;
  try {
    deferral.value = args.GetDeferral();
    args.AllowedOperations(Operation::Copy);
    co_await writeData(args.Data(), payload);
    if (auto state = active(weak); state && state->dragState->sourceGeneration == generation &&
        state->dragSource == payload && !args.Cancel()) {
      state->dragState->dragging = true;
      emit(state->onDragStart);
      if (!state->detached) co_return;
    }
  } catch (...) {
    // An invalid or no longer accessible file cannot be offered as a storage item.
  }
  try {
    args.Cancel(true);
  } catch (const winrt::hresult_error&) {}
}

winrt::fire_and_forget drop(WeakState weak, mux::DragEventArgs args, wf::Point point, uint64_t generation) {
  Deferral deferral;
  try {
    deferral.value = args.GetDeferral();
    args.AcceptedOperation(Operation::None);
    args.Handled(true);
    DropEvent event(point.X, point.Y, std::nullopt, {});
    co_await readData(args.DataView(), event);
    auto state = active(weak);
    if (!state || !state->acceptsDrop || state->dragState->dropGeneration != generation) co_return;
    if (!event.text && event.files.empty()) co_return;
    args.AcceptedOperation(Operation::Copy);
    emit(state->onDrop, event);
  } catch (...) {
    // A cancelled or expired data package leaves the operation unaccepted.
  }
}

winrt::fire_and_forget roundTrip(DragDropPayload payload, std::function<void(std::optional<DropEvent>)> completed) {
  std::optional<DropEvent> event;
  try {
    if (hasItems(payload)) {
      transfer::DataPackage data;
      co_await writeData(data, std::move(payload));
      event.emplace(10, 20, std::nullopt, std::vector<std::string>{});
      co_await readData(data.GetView(), *event);
    }
  } catch (...) {
    event.reset();
  }
  completed(std::move(event));
}

} // namespace

void ViewAttachmentState::installDrag() {
  const auto target = view.lock();
  if (!target || detached || dragState || (!dragSource && !acceptsDrop)) return;
  const auto element = target->native().element;
  const auto weak = weak_from_this();
  auto drag = std::make_shared<AttachmentDrag>();
  drag->element = winrt::make_weak(element);
  drag->starting = element.DragStarting(winrt::auto_revoke, [weak](const auto& sender, const mux::DragStartingEventArgs& args) {
    auto state = active(weak);
    if (!state || !state->dragSource || !hasItems(*state->dragSource) || args.Cancel()) return;
    // DragStarting can bubble from a child with a drag source of its own.
    if (const auto source = args.OriginalSource(); source && source != sender) return;
    if (!std::exchange(state->dragPress, false)) {
      args.Cancel(true);
      return;
    }
    startDrag(weak, args, *state->dragSource, ++state->dragState->sourceGeneration);
  });
  drag->completed = element.DropCompleted(winrt::auto_revoke, [weak](const auto&, const mux::DropCompletedEventArgs& args) {
    const auto state = active(weak);
    if (!state) return;
    if (std::exchange(state->dragState->dragging, false)) emit(state->onDragEnd, args.DropResult() == Operation::Copy);
    try {
      state->settleHover();
    } catch (...) {
      nitroui::UncaughtErrorReporter::report(ErrorSource::UICallback, std::current_exception());
    }
  });
  // A nested drop target handles the event first. Still observe it to clear a parent's old hover.
  drag->over = winrt::box_value(mux::DragEventHandler([weak](const auto&, const mux::DragEventArgs& args) {
    auto state = active(weak);
    if (!state || !state->acceptsDrop) return;
    const bool eligible = !args.Handled() && accepts(args);
    if (eligible) {
      args.AcceptedOperation(Operation::Copy);
      args.Handled(true);
    }
    hover(*state, eligible);
    if (eligible && (state->detached || !state->acceptsDrop)) args.AcceptedOperation(Operation::None);
  }));
  drag->leave = element.DragLeave(winrt::auto_revoke, [weak](auto&&, auto&&) {
    if (const auto state = active(weak)) hover(*state, false);
  });
  drag->drop = element.Drop(winrt::auto_revoke, [weak](const wf::IInspectable& sender, const mux::DragEventArgs& args) {
    auto state = active(weak);
    if (!state || !state->acceptsDrop) return;
    const auto generation = state->dragState->dropGeneration;
    const auto point = args.GetPosition(sender.as<mux::UIElement>());
    hover(*state, false);
    if (state->detached || !state->acceptsDrop || state->dragState->dropGeneration != generation) {
      args.AcceptedOperation(Operation::None);
    } else if (accepts(args)) {
      drop(weak, args, point, generation);
    }
  });
  drag->unloaded = element.Unloaded(winrt::auto_revoke, [weak](const wf::IInspectable& sender, auto&&) {
    // An in-place reparent can deliver the old Unloaded after the new Loaded.
    if (renderer::SheetHost::inWindow(sender.as<mux::FrameworkElement>())) return;
    if (const auto state = active(weak)) {
      ++state->dragState->dropGeneration;
      ++state->dragState->sourceGeneration;
      state->dragPress = false;
      hover(*state, false);
    }
  });
  dragState = std::move(drag);
  element.AddHandler(mux::UIElement::DragEnterEvent(), dragState->over, true);
  element.AddHandler(mux::UIElement::DragOverEvent(), dragState->over, true);
}

void ViewAttachmentState::updateDrag() {
  installDrag();
  if (!dragState || detached) return;
  const auto element = dragState->element.get();
  if (!element) return;
  const bool source = dragSource && hasItems(*dragSource);
  enable(element, mux::UIElement::CanDragProperty(), dragState->previousCanDrag, source);
  enable(element, mux::UIElement::AllowDropProperty(), dragState->previousAllowDrop, acceptsDrop);
  if (!source) ++dragState->sourceGeneration;
  if (!acceptsDrop) {
    ++dragState->dropGeneration;
    hover(*this, false);
  }
}

void ViewAttachmentState::removeDrag() noexcept {
  const auto drag = std::exchange(dragState, nullptr);
  if (!drag) return;
  try {
    if (const auto element = drag->element.get()) {
      element.RemoveHandler(mux::UIElement::DragEnterEvent(), drag->over);
      element.RemoveHandler(mux::UIElement::DragOverEvent(), drag->over);
      enable(element, mux::UIElement::CanDragProperty(), drag->previousCanDrag, false);
      enable(element, mux::UIElement::AllowDropProperty(), drag->previousAllowDrop, false);
    }
  } catch (const winrt::hresult_error&) {
    // The window has already closed.
  }
}

void HybridDesktopViewAttachment::roundTripDragForTesting(DragDropPayload payload, std::function<void(std::optional<DropEvent>)> completed) {
  roundTrip(std::move(payload), std::move(completed));
}

} // namespace margelo::nitro::desktop
