#include <NitroWindows/Prelude.h>
#include <unknwn.h>
#include <ShlObj.h>
#include <Shellapi.h>

#include "DesktopPaths.hpp"
#include "ImagePixels.hpp"
#include <NitroDesktop/HybridDesktopShell.hpp>
#include <NitroWindows/ShellLauncher.hpp>
#include <algorithm>
#include <memory>
#include <stdexcept>
#include <string_view>
#include <thread>
#include <type_traits>
#include <winrt/base.h>

namespace margelo::nitro::desktop {

/**
 A drive-qualified local path. Reject shell names, URLs, devices, alternate data streams and ambiguous components
 before giving the path to either Win32 or the shell. In particular a trailing dot or space could name another file.
 */
std::wstring existingLocalPath(const std::string& path) {
  if (path.size() < 3 || path.size() > 4 * 32767 || !((path[0] >= 'A' && path[0] <= 'Z') || (path[0] >= 'a' && path[0] <= 'z')) ||
      path[1] != ':' || (path[2] != '\\' && path[2] != '/') || path.find_first_of(":<>\"|?*", 2) != std::string::npos ||
      std::any_of(path.begin(), path.end(), [](unsigned char c) { return c < 0x20; })) {
    throw std::invalid_argument("Expected an absolute local path such as C:\\Documents\\notes.txt.");
  }

  const int size = MultiByteToWideChar(CP_UTF8, MB_ERR_INVALID_CHARS, path.data(), static_cast<int>(path.size()), nullptr, 0);
  if (size <= 0 || size >= 32767) {
    throw std::invalid_argument("Expected a valid UTF-8 path within the Windows path length limit.");
  }
  std::wstring target(size, L'\0');
  MultiByteToWideChar(CP_UTF8, MB_ERR_INVALID_CHARS, path.data(), static_cast<int>(path.size()), target.data(), size);
  std::replace(target.begin(), target.end(), L'/', L'\\');
  while (target.size() > 3 && target.back() == L'\\') {
    target.pop_back();
  }
  for (size_t start = 3; start < target.size();) {
    const auto end = target.find(L'\\', start);
    const auto name = target.substr(start, end - start);
    if (name.empty() || name.back() == L'.' || name.back() == L' ' || renderer::images::isDeviceName(name)) {
      throw std::invalid_argument("A path cannot include empty, ambiguous or reserved device names.");
    }
    if (end == std::wstring::npos) break;
    start = end + 1;
  }
  if (GetDriveTypeW(target.substr(0, 3).c_str()) == DRIVE_REMOTE) {
    throw std::invalid_argument("Expected a path on a local drive.");
  }
  if (GetFileAttributesW(target.c_str()) == INVALID_FILE_ATTRIBUTES) {
    const auto error = GetLastError();
    if (error == ERROR_FILE_NOT_FOUND || error == ERROR_PATH_NOT_FOUND || error == ERROR_INVALID_DRIVE) {
      throw std::invalid_argument("Path does not exist: '" + path + "'.");
    }
    winrt::throw_hresult(HRESULT_FROM_WIN32(error));
  }
  return target;
}

namespace {

/** The shell runs file operations on a single-threaded COM apartment. Keep file access and handlers off the UI thread. */
template <typename Result, typename Task>
Promise<Result> runInShell(Task task) {
  auto promise = Promise<Result>::pending();
  std::thread([promise, task = std::move(task)] {
    try {
      winrt::init_apartment(winrt::apartment_type::single_threaded);
      struct Apartment {
        ~Apartment() { winrt::uninit_apartment(); }
      } apartment;
      promise.resolve(task());
    } catch (const winrt::hresult_error& error) {
      promise.reject(std::make_exception_ptr(std::runtime_error("DesktopShell: " + winrt::to_string(error.message()))));
    } catch (...) {
      promise.reject(std::current_exception());
    }
  }).detach();
  return promise;
}

/**
 FOFX_RECYCLEONDELETE asks the shell to recycle. Reject a direct delete before it happens, including when the shell
 decides to retry without recycling. DeleteItem only queues the request. PostDeleteItem reports its actual result.
 */
struct RecycleSink : winrt::implements<RecycleSink, IFileOperationProgressSink, winrt::non_agile> {
  bool refused = false;
  HRESULT result = E_PENDING;
  winrt::com_ptr<IShellItem> recycled;

  HRESULT STDMETHODCALLTYPE PreDeleteItem(DWORD flags, IShellItem*) noexcept override {
    if ((flags & TSF_DELETE_RECYCLE_IF_POSSIBLE) == 0) {
      refused = true;
      return E_ABORT;
    }
    return S_OK;
  }

  HRESULT STDMETHODCALLTYPE PostDeleteItem(DWORD, IShellItem*, HRESULT status, IShellItem* destination) noexcept override {
    result = status;
    recycled.copy_from(destination);
    return S_OK;
  }

  HRESULT STDMETHODCALLTYPE StartOperations() noexcept override { return S_OK; }
  HRESULT STDMETHODCALLTYPE FinishOperations(HRESULT) noexcept override { return S_OK; }
  HRESULT STDMETHODCALLTYPE PreRenameItem(DWORD, IShellItem*, LPCWSTR) noexcept override { return S_OK; }
  HRESULT STDMETHODCALLTYPE PostRenameItem(DWORD, IShellItem*, LPCWSTR, HRESULT, IShellItem*) noexcept override { return S_OK; }
  HRESULT STDMETHODCALLTYPE PreMoveItem(DWORD, IShellItem*, IShellItem*, LPCWSTR) noexcept override { return S_OK; }
  HRESULT STDMETHODCALLTYPE PostMoveItem(DWORD, IShellItem*, IShellItem*, LPCWSTR, HRESULT, IShellItem*) noexcept override { return S_OK; }
  HRESULT STDMETHODCALLTYPE PreCopyItem(DWORD, IShellItem*, IShellItem*, LPCWSTR) noexcept override { return S_OK; }
  HRESULT STDMETHODCALLTYPE PostCopyItem(DWORD, IShellItem*, IShellItem*, LPCWSTR, HRESULT, IShellItem*) noexcept override { return S_OK; }
  HRESULT STDMETHODCALLTYPE PreNewItem(DWORD, IShellItem*, LPCWSTR) noexcept override { return S_OK; }
  HRESULT STDMETHODCALLTYPE PostNewItem(DWORD, IShellItem*, LPCWSTR, LPCWSTR, DWORD, HRESULT, IShellItem*) noexcept override { return S_OK; }
  HRESULT STDMETHODCALLTYPE UpdateProgress(UINT, UINT) noexcept override { return S_OK; }
  HRESULT STDMETHODCALLTYPE ResetTimer() noexcept override { return S_OK; }
  HRESULT STDMETHODCALLTYPE PauseTimer() noexcept override { return S_OK; }
  HRESULT STDMETHODCALLTYPE ResumeTimer() noexcept override { return S_OK; }
};

std::string recycle(const std::wstring& target) {
  const auto rootName = target.substr(3, target.find(L'\\', 3) - 3);
  if (target.size() == 3 || _wcsicmp(rootName.c_str(), L"$Recycle.Bin") == 0 || GetDriveTypeW(target.substr(0, 3).c_str()) != DRIVE_FIXED) {
    throw std::invalid_argument("DesktopShell.moveToTrash needs a file or folder on a local fixed drive.");
  }
  winrt::com_ptr<IShellItem> item;
  winrt::check_hresult(SHCreateItemFromParsingName(target.c_str(), nullptr, IID_PPV_ARGS(item.put())));
  winrt::com_ptr<IFileOperation> operation;
  winrt::check_hresult(CoCreateInstance(CLSID_FileOperation, nullptr, CLSCTX_INPROC_SERVER, IID_PPV_ARGS(operation.put())));
  const auto sink = winrt::make_self<RecycleSink>();
  // Do not answer Yes automatically if the shell would have to destroy the item. Do not include associated files.
  constexpr DWORD flags = FOFX_RECYCLEONDELETE | FOFX_ADDUNDORECORD | FOF_NO_CONNECTED_ELEMENTS | FOF_SILENT | FOF_WANTNUKEWARNING |
                          FOF_NOERRORUI | FOFX_EARLYFAILURE;
  winrt::check_hresult(operation->SetOperationFlags(flags));
  winrt::check_hresult(operation->DeleteItem(item.get(), sink.get()));
  const auto performed = operation->PerformOperations();
  if (sink->refused) {
    throw std::runtime_error("DesktopShell.moveToTrash refused a permanent delete because the Recycle Bin is unavailable.");
  }
  winrt::check_hresult(performed);
  BOOL aborted = FALSE;
  winrt::check_hresult(operation->GetAnyOperationsAborted(&aborted));
  if (aborted) {
    throw std::runtime_error("DesktopShell.moveToTrash was canceled.");
  }
  winrt::check_hresult(sink->result);
  if (!sink->recycled) {
    throw std::runtime_error("Windows did not report a recycled item.");
  }
  // Like macOS, return an empty string when the system provides no file-system path for the recycled item.
  PWSTR path = nullptr;
  const auto status = sink->recycled->GetDisplayName(SIGDN_FILESYSPATH, &path);
  const std::unique_ptr<wchar_t, decltype(&CoTaskMemFree)> owned(path, &CoTaskMemFree);
  return SUCCEEDED(status) && path != nullptr ? winrt::to_string(std::wstring_view(path)) : std::string();
}

} // namespace

Promise<bool> HybridDesktopShell::openUrl(const std::string& url) {
  return windows::shell::openUrl(url, windows::shell::UrlApi::DesktopShell);
}

Promise<bool> HybridDesktopShell::openPath(const std::string& path) {
  return runInShell<bool>([path] {
    const auto target = existingLocalPath(path);
    if (windows::shell::isElevated()) {
      windows::shell::openThroughExplorer(target, path);
      return true;
    }
    SHELLEXECUTEINFOW info{};
    info.cbSize = sizeof(info);
    info.fMask = SEE_MASK_NOASYNC | SEE_MASK_FLAG_NO_UI;
    info.lpVerb = L"open";
    info.lpFile = target.c_str();
    info.nShow = SW_SHOWNORMAL;
    return ShellExecuteExW(&info) != FALSE;
  });
}

void HybridDesktopShell::revealInFileManager(const std::string& path) {
  try {
    const auto target = existingLocalPath(path);
    PIDLIST_ABSOLUTE id = nullptr;
    winrt::check_hresult(SHParseDisplayName(target.c_str(), nullptr, &id, 0, nullptr));
    const std::unique_ptr<std::remove_pointer_t<PIDLIST_ABSOLUTE>, decltype(&CoTaskMemFree)> owned(id, &CoTaskMemFree);
    // With a zero selection count the absolute PIDL names the item to select in its parent.
    winrt::check_hresult(SHOpenFolderAndSelectItems(id, 0, nullptr, 0));
  } catch (const winrt::hresult_error& error) {
    throw std::runtime_error("DesktopShell.revealInFileManager: " + winrt::to_string(error.message()));
  }
}

Promise<std::string> HybridDesktopShell::moveToTrash(const std::string& path) {
  return runInShell<std::string>([path] { return recycle(existingLocalPath(path)); });
}

} // namespace margelo::nitro::desktop
