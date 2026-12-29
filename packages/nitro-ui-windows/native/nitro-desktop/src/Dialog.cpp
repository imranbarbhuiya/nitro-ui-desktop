#include <NitroWindows/Prelude.h>
#include <unknwn.h>
#include <ShlObj.h>
#include <commctrl.h>

#include "Attachment.hpp"
#include "DesktopPaths.hpp"
#include "Dialogs.hpp"
#include "ImagePixels.hpp"
#include "NativeElement.hpp"
#include "NativeWindow.hpp"
#include <NitroDesktop/HybridDesktopDialog.hpp>
#include <NitroDesktop/HybridDesktopWindow.hpp>
#include <NitroUIErrors/UncaughtErrorReporter.hpp>
#include <NitroModules/WindowsUIThread.hpp>
#include <NitroUIRenderer/WinView.hpp>
#include <algorithm>
#include <functional>
#include <list>
#include <stdexcept>
#include <string_view>
#include <type_traits>
#include <variant>

namespace margelo::nitro::desktop {
namespace {

using ParentWindow = HybridDesktopDialog::ParentWindow;
using ParentView = HybridDesktopDialog::ParentView;
const HRESULT canceled = HRESULT_FROM_WIN32(ERROR_CANCELLED);

HWND ownerFor(const ParentWindow& window, const ParentView& view) {
  if (window) {
    auto target = std::dynamic_pointer_cast<HybridDesktopWindow>(*window);
    auto hwnd = target ? reinterpret_cast<HWND>(target->nativeHandle()) : nullptr;
    if (!hwnd || !IsWindow(hwnd)) throw std::invalid_argument("The dialog parent window is closed.");
    return hwnd;
  }
  if (view) {
    auto target = std::dynamic_pointer_cast<renderer::WinView>(*view);
    if (target) {
      auto element = target->native().element;
      if (element && renderer::SheetHost::inWindow(element)) {
        if (auto hwnd = renderer::windowForRoot(element.XamlRoot())) return hwnd;
      }
    }
    throw std::invalid_argument("The dialog parent view is not in a window.");
  }
  return nullptr;
}

// A native modal loop can dispatch a window close or even a runtime reload. Only this native
// state and copies of the options go on its stack. All promises stay in the UI thread's queue.
struct Modal {
  HWND owner;
  IFileDialog* picker = nullptr;
  HWND alert = nullptr;
  bool dismissed = false;
};

struct Request {
  HWND owner;
  std::variant<Promise<OpenDialogResult>, Promise<SaveDialogResult>, Promise<MessageBoxResult>> promise;
  std::function<void(Modal&)> present;
  Modal* active = nullptr;
};
std::list<Request> requests;
bool scheduled = false;

void cancel(const Promise<OpenDialogResult>& promise) { promise.resolve(OpenDialogResult(true, {})); }
void cancel(const Promise<SaveDialogResult>& promise) { promise.resolve(SaveDialogResult(true, std::nullopt)); }
void cancel(const Promise<MessageBoxResult>& promise) { promise.resolve(MessageBoxResult(-1)); }

void dismiss(HWND owner) noexcept {
  // Unlink before calling out. Closing a native dialog can synchronously deliver more window messages.
  std::list<Request> removed;
  for (auto it = requests.begin(); it != requests.end();) {
    auto current = it++;
    if (!owner || current->owner == owner) removed.splice(removed.end(), requests, current);
  }
  if (removed.empty()) return;
  auto active = removed.front().active;
  if (active) active->dismissed = true;
  for (auto& request : removed) {
    try {
      std::visit([](const auto& promise) { cancel(promise); }, request.promise);
    } catch (...) {
      nitroui::UncaughtErrorReporter::report(ErrorSource::UICallback, std::current_exception());
    }
  }
  if (active && active->picker) active->picker->Close(canceled);
  if (active && active->alert) SendMessageW(active->alert, WM_CLOSE, 0, 0);
}

std::exception_ptr dialogError() {
  try {
    throw;
  } catch (const winrt::hresult_error& error) {
    return std::make_exception_ptr(std::runtime_error("DesktopDialog: " + winrt::to_string(error.message())));
  } catch (...) {
    return std::current_exception();
  }
}

// Keep a single dispatcher task scheduled while inside Show or TaskDialogIndirect. A new request
// then waits its turn instead of nesting another modal loop and blocking the first one's result.
void presentDialogs() {
  while (!requests.empty()) {
    Modal modal{requests.front().owner};
    requests.front().active = &modal;
    auto present = std::move(requests.front().present);
    try {
      if (modal.owner && !IsWindow(modal.owner)) {
        dismiss(modal.owner);
        continue;
      }
      present(modal);
    } catch (...) {
      nitroui::UncaughtErrorReporter::report(ErrorSource::UICallback, std::current_exception());
    }
  }
  scheduled = false;
}

template <class Result, class Options>
Promise<Result> enqueue(const Options& options, const ParentWindow& window, const ParentView& view,
                        Result (*show)(Modal&, const Options&)) {
  auto promise = Promise<Result>::pending();
  try {
    auto owner = ownerFor(window, view);
    requests.push_back({owner, promise, [options, show](Modal& modal) {
      std::optional<Result> result;
      std::exception_ptr error;
      try {
        result = show(modal, options);
      } catch (...) {
        error = dialogError();
      }
      if (modal.dismissed) return;
      auto completion = std::get<Promise<Result>>(std::move(requests.front().promise));
      requests.pop_front();
      if (error) completion.reject(std::move(error));
      else completion.resolve(std::move(*result));
    }});
    if (!scheduled) {
      scheduled = windows::enqueueOnUIThread(presentDialogs);
      if (!scheduled) throw std::runtime_error("Could not schedule the Windows dialog.");
    }
  } catch (...) {
    if (!scheduled && !requests.empty()) requests.pop_back();
    promise.reject(dialogError());
  }
  return promise;
}

bool invalidFileCharacters(const std::string& text) {
  return text.find_first_of("\\/:*?\"<>|") != std::string::npos ||
         std::any_of(text.begin(), text.end(), [](unsigned char c) { return c < 0x20; });
}

struct Filter {
  std::wstring name;
  std::wstring pattern;
};

bool setFilters(IFileDialog* picker, const std::vector<FileFilter>& filters, bool saving) {
  std::vector<Filter> types;
  std::wstring defaultExtension;
  for (const auto& filter : filters) {
    std::wstring pattern;
    for (const auto& value : filter.extensions) {
      const auto start = value.find_first_not_of(". ");
      if (start == std::string::npos) continue;
      auto extension = value.substr(start, value.find_last_not_of(". ") - start + 1);
      if (extension == "*") continue;
      if (invalidFileCharacters(extension) || extension.find(';') != std::string::npos) {
        throw std::invalid_argument("Dialog filters need file extensions such as 'png' or 'txt'.");
      }
      const auto wide = winrt::to_hstring(extension);
      if (defaultExtension.empty()) defaultExtension = wide;
      if (!pattern.empty()) pattern += L';';
      pattern += L"*.";
      pattern += wide;
    }
    if (!pattern.empty()) types.push_back({std::wstring(winrt::to_hstring(filter.name)), std::move(pattern)});
  }
  if (types.empty()) return false;
  std::vector<COMDLG_FILTERSPEC> specs;
  for (const auto& type : types) {
    specs.push_back({type.name.empty() ? type.pattern.c_str() : type.name.c_str(), type.pattern.c_str()});
  }
  winrt::check_hresult(picker->SetFileTypes(static_cast<UINT>(specs.size()), specs.data()));
  if (saving) winrt::check_hresult(picker->SetDefaultExtension(defaultExtension.c_str()));
  return true;
}

template <class Options>
bool showPicker(Modal& modal, IFileDialog* picker, const Options& options, FILEOPENDIALOGOPTIONS flags) {
  // SetFileTypes is invalid for folder pickers. Restrict Save only when usable filters remain.
  if (options.filters && !(flags & FOS_PICKFOLDERS)) {
    constexpr bool saving = std::is_same_v<Options, SaveDialogOptions>;
    if (setFilters(picker, *options.filters, saving) && saving) flags |= FOS_STRICTFILETYPES;
  }
  FILEOPENDIALOGOPTIONS defaults;
  winrt::check_hresult(picker->GetOptions(&defaults));
  winrt::check_hresult(picker->SetOptions(defaults | flags | FOS_FORCEFILESYSTEM | FOS_PATHMUSTEXIST | FOS_NOCHANGEDIR));
  if (options.title) winrt::check_hresult(picker->SetTitle(winrt::to_hstring(*options.title).c_str()));
  if (options.message && !options.message->empty()) {
    winrt::com_ptr<IFileDialogCustomize> controls;
    winrt::check_hresult(picker->QueryInterface(IID_PPV_ARGS(controls.put())));
    winrt::check_hresult(controls->AddText(1, winrt::to_hstring(*options.message).c_str()));
  }
  if (options.defaultPath && !options.defaultPath->empty()) {
    const auto path = existingLocalPath(*options.defaultPath);
    const auto attributes = GetFileAttributesW(path.c_str());
    if (attributes == INVALID_FILE_ATTRIBUTES || !(attributes & FILE_ATTRIBUTE_DIRECTORY)) {
      throw std::invalid_argument("The dialog defaultPath must be an existing local directory.");
    }
    winrt::com_ptr<IShellItem> folder;
    winrt::check_hresult(SHCreateItemFromParsingName(path.c_str(), nullptr, IID_PPV_ARGS(folder.put())));
    winrt::check_hresult(picker->SetFolder(folder.get()));
  }
  if (modal.dismissed) return false;
  modal.picker = picker;
  const HRESULT result = picker->Show(modal.owner);
  modal.picker = nullptr;
  if (modal.dismissed || result == canceled) return false;
  winrt::check_hresult(result);
  return true;
}

std::string filePath(IShellItem* item) {
  PWSTR path = nullptr;
  const auto status = item->GetDisplayName(SIGDN_FILESYSPATH, &path);
  const std::unique_ptr<wchar_t, decltype(&CoTaskMemFree)> owned(path, &CoTaskMemFree);
  winrt::check_hresult(status);
  if (!path || !*path) throw std::runtime_error("Windows did not return a file system path.");
  return winrt::to_string(std::wstring_view(path));
}

OpenDialogResult openDialog(Modal& modal, const OpenDialogOptions& options) {
  const bool directories = options.canChooseDirectories.value_or(false);
  if (directories == options.canChooseFiles.value_or(true)) {
    throw std::invalid_argument("Windows requires choosing either files or directories.");
  }
  FILEOPENDIALOGOPTIONS flags = directories ? FOS_PICKFOLDERS : FOS_FILEMUSTEXIST;
  if (options.allowsMultipleSelection.value_or(false)) flags |= FOS_ALLOWMULTISELECT;
  winrt::com_ptr<IFileOpenDialog> picker;
  winrt::check_hresult(CoCreateInstance(CLSID_FileOpenDialog, nullptr, CLSCTX_INPROC_SERVER, IID_PPV_ARGS(picker.put())));
  if (!showPicker(modal, picker.get(), options, flags)) return OpenDialogResult(true, {});
  winrt::com_ptr<IShellItemArray> items;
  winrt::check_hresult(picker->GetResults(items.put()));
  DWORD count;
  winrt::check_hresult(items->GetCount(&count));
  std::vector<std::string> paths;
  paths.reserve(count);
  for (DWORD i = 0; i < count; ++i) {
    winrt::com_ptr<IShellItem> item;
    winrt::check_hresult(items->GetItemAt(i, item.put()));
    paths.push_back(filePath(item.get()));
  }
  return OpenDialogResult(false, std::move(paths));
}

SaveDialogResult saveDialog(Modal& modal, const SaveDialogOptions& options) {
  winrt::com_ptr<IFileSaveDialog> picker;
  winrt::check_hresult(CoCreateInstance(CLSID_FileSaveDialog, nullptr, CLSCTX_INPROC_SERVER, IID_PPV_ARGS(picker.put())));
  if (options.defaultFileName && !options.defaultFileName->empty()) {
    const auto& name = *options.defaultFileName;
    const auto wide = winrt::to_hstring(name);
    if (invalidFileCharacters(name) || name.back() == '.' || name.back() == ' ' || renderer::images::isDeviceName(wide.c_str())) {
      throw std::invalid_argument("The dialog defaultFileName must be a file name without a directory.");
    }
    winrt::check_hresult(picker->SetFileName(wide.c_str()));
  }
  if (!showPicker(modal, picker.get(), options, FOS_OVERWRITEPROMPT)) return SaveDialogResult(true, std::nullopt);
  winrt::com_ptr<IShellItem> item;
  winrt::check_hresult(picker->GetResult(item.put()));
  return SaveDialogResult(false, filePath(item.get()));
}

HRESULT CALLBACK alertCallback(HWND hwnd, UINT notification, WPARAM, LPARAM, LONG_PTR data) noexcept {
  auto& modal = *reinterpret_cast<Modal*>(data);
  if (notification == TDN_CREATED) {
    modal.alert = hwnd;
    if (modal.dismissed) PostMessageW(hwnd, WM_CLOSE, 0, 0);
  } else if (notification == TDN_DESTROYED) {
    modal.alert = nullptr;
  }
  return S_OK;
}

MessageBoxResult messageBox(Modal& modal, const MessageBoxOptions& options) {
  const auto title = winrt::to_hstring(options.title);
  const auto message = winrt::to_hstring(options.message.value_or(""));
  TASKDIALOGCONFIG config{sizeof(TASKDIALOGCONFIG)};
  config.hwndParent = modal.owner;
  config.dwFlags = TDF_ALLOW_DIALOG_CANCELLATION;
  if (modal.owner) config.dwFlags |= TDF_POSITION_RELATIVE_TO_WINDOW;
  config.pszWindowTitle = title.c_str();
  config.pszMainInstruction = title.c_str();
  config.pszContent = message.c_str();
  if (options.style == MessageBoxStyle::WARNING) config.pszMainIcon = TD_WARNING_ICON;
  if (options.style == MessageBoxStyle::CRITICAL) config.pszMainIcon = TD_ERROR_ICON;
  config.pfCallback = alertCallback;
  config.lpCallbackData = reinterpret_cast<LONG_PTR>(&modal);

  constexpr int firstButton = 1000;
  const auto count = options.buttons ? options.buttons->size() : 0;
  if (count > 0xffff - firstButton) throw std::invalid_argument("Too many message box buttons.");
  std::vector<std::wstring> labels;
  std::vector<TASKDIALOG_BUTTON> buttons;
  labels.reserve(count);
  bool hasCancel = false;
  for (size_t i = 0; i < count; ++i) {
    const auto& text = (*options.buttons)[i];
    int id = firstButton + static_cast<int>(i);
    if (!hasCancel && text == "Cancel") {
      hasCancel = true;
      id = IDCANCEL; // Escape returns the index of this button.
    }
    auto& label = labels.emplace_back();
    for (const auto c : winrt::to_hstring(text)) {
      if (c == L'&') label += L'&';
      label += c;
    }
    buttons.push_back({id, label.c_str()});
  }
  if (buttons.empty()) buttons.push_back({firstButton, L"OK"});
  config.cButtons = static_cast<UINT>(buttons.size());
  config.pButtons = buttons.data();
  config.nDefaultButton = buttons.front().nButtonID;
  int selected = 0;
  winrt::check_hresult(TaskDialogIndirect(&config, &selected, nullptr, nullptr));
  for (size_t i = 0; i < buttons.size(); ++i) {
    if (buttons[i].nButtonID == selected) return MessageBoxResult(static_cast<double>(i));
  }
  return MessageBoxResult(-1);
}

} // namespace

Promise<OpenDialogResult> HybridDesktopDialog::showOpenDialog(const OpenDialogOptions& options, const ParentWindow& parentWindow,
                                                             const ParentView& parentView) {
  return enqueue(options, parentWindow, parentView, openDialog);
}

Promise<SaveDialogResult> HybridDesktopDialog::showSaveDialog(const SaveDialogOptions& options, const ParentWindow& parentWindow,
                                                             const ParentView& parentView) {
  return enqueue(options, parentWindow, parentView, saveDialog);
}

Promise<MessageBoxResult> HybridDesktopDialog::showMessageBox(const MessageBoxOptions& options, const ParentWindow& parentWindow,
                                                             const ParentView& parentView) {
  return enqueue(options, parentWindow, parentView, messageBox);
}

void dialogs::close(HWND owner) noexcept {
  if (owner) dismiss(owner);
}

void dialogs::teardown() noexcept { dismiss(nullptr); }

} // namespace margelo::nitro::desktop
