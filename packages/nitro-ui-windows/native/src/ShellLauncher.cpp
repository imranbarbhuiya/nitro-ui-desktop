#include <NitroWindows/Prelude.h>
// The shell's COM interfaces, before the C++/WinRT headers so that winrt::com_ptr works with them.
#include <unknwn.h>
#include <ExDisp.h>
#include <ShlDisp.h>
#include <ShlGuid.h>
#include <ShlObj.h>
#include <oleauto.h>

#include <NitroWindows/ShellLauncher.hpp>
#include <algorithm>
#include <appmodel.h>
#include <array>
#include <cctype>
#include <chrono>
#include <cstdio>
#include <mutex>
#include <stdexcept>
#include <string_view>
#include <thread>
#include <winrt/Windows.Foundation.h>
#include <winrt/Windows.System.h>

#pragma comment(lib, "advapi32")
#pragma comment(lib, "ole32")
#pragma comment(lib, "oleaut32")
#pragma comment(lib, "uuid")

namespace margelo::nitro::windows::shell {

namespace {

/** Longer URLs are refused: no browser takes them, and the conversions below count characters in an `int`. */
constexpr size_t kMaxUrlLength = 32 * 1024;

std::wstring widen(const std::string& text) {
  if (text.empty()) {
    return {};
  }
  const int length = MultiByteToWideChar(CP_UTF8, MB_ERR_INVALID_CHARS, text.data(), static_cast<int>(text.size()), nullptr, 0);
  if (length <= 0) {
    throw std::invalid_argument("The URL is not valid UTF-8.");
  }
  std::wstring result(static_cast<size_t>(length), L'\0');
  MultiByteToWideChar(CP_UTF8, MB_ERR_INVALID_CHARS, text.data(), static_cast<int>(text.size()), result.data(), length);
  return result;
}

std::string lowercase(std::string text) {
  std::transform(text.begin(), text.end(), text.begin(), [](unsigned char c) { return static_cast<char>(std::tolower(c)); });
  return text;
}

/**
 The lowercased scheme of `url` per RFC 3986 (an ASCII letter, then ASCII letters, digits, `+`, `-` or `.`, then `:`), or
 empty when it has none. Single letters are not schemes here: `C:\...` is a drive path.
 */
std::string schemeOf(const std::string& url) {
  const auto colon = url.find(':');
  if (colon == std::string::npos || colon < 2 || !std::isalpha(static_cast<unsigned char>(url[0]))) {
    return {};
  }
  std::string scheme;
  for (size_t index = 0; index < colon; ++index) {
    const auto c = static_cast<unsigned char>(url[index]);
    if (c >= 0x80 || (!std::isalnum(c) && c != '+' && c != '-' && c != '.')) {
      return {};
    }
    scheme += static_cast<char>(std::tolower(c));
  }
  return scheme;
}

/**
 Schemes Windows hands to system tools that can run code, install apps or reach file shares: search (`search-ms:`,
 `search:`), the support diagnostic tool (`ms-msdt:`), Office's command handler (`ms-officecmd:`), compiled help (`its:`,
 `ms-its:`, `mk:`), Help and Support (`hcp:`), App Installer (`ms-appinstaller:`) and the account setup host (`ms-cxh:`,
 `ms-cxh-full:`). Best effort: Windows and installed apps register more schemes than a list can know, so an app that
 opens URLs from untrusted input should check them against the schemes it expects first.
 */
constexpr std::array<std::string_view, 11> kDangerousSchemes = {
    "search-ms", "search", "ms-msdt", "ms-officecmd", "its", "ms-its", "mk", "hcp", "ms-appinstaller", "ms-cxh", "ms-cxh-full"};

/** The schemes an elevated app opens, through Explorer: the browser and the mail client. */
constexpr std::array<std::string_view, 3> kShellSchemes = {"http", "https", "mailto"};

int hexValue(char c) {
  if (c >= '0' && c <= '9') {
    return c - '0';
  }
  c = static_cast<char>(std::tolower(static_cast<unsigned char>(c)));
  return c >= 'a' && c <= 'f' ? c - 'a' + 10 : -1;
}

std::string percentDecode(std::string_view text) {
  std::string result;
  for (size_t index = 0; index < text.size(); ++index) {
    if (text[index] == '%' && index + 2 < text.size() && hexValue(text[index + 1]) >= 0 && hexValue(text[index + 2]) >= 0) {
      result += static_cast<char>(hexValue(text[index + 1]) * 16 + hexValue(text[index + 2]));
      index += 2;
    } else {
      result += text[index];
    }
  }
  return result;
}

/** Whether a query has a field whose key, decoded and trimmed, starts with `attach` (`attach`, `attachment`, `attach[]`). */
bool hasAttachField(std::string_view query) {
  size_t start = 0;
  while (start <= query.size()) {
    auto end = query.find_first_of("&;", start);
    if (end == std::string_view::npos) {
      end = query.size();
    }
    const auto field = query.substr(start, end - start);
    auto key = lowercase(percentDecode(field.substr(0, field.find('='))));
    const auto blank = [](char c) { return static_cast<unsigned char>(c) <= 0x20 || c == 0x7f; };
    key.erase(key.begin(), std::find_if_not(key.begin(), key.end(), blank));
    key.erase(std::find_if_not(key.rbegin(), key.rend(), blank).base(), key.end());
    if (key.rfind("attach", 0) == 0) {
      return true;
    }
    start = end + 1;
  }
  return false;
}

/**
 Whether a mailto: URL asks the mail client to attach a file. mailto: has no fragment (RFC 6068), so everything after the
 first `?` counts, and the query is checked as written and decoded once and twice, since a client may decode before it
 splits on `&`, `;` and `=`.
 */
bool mailtoAttaches(const std::string& url) {
  const auto question = url.find('?');
  if (question == std::string::npos) {
    return false;
  }
  std::string query = url.substr(question + 1);
  for (int pass = 0; pass < 3; ++pass) {
    if (hasAttachField(query)) {
      return true;
    }
    query = percentDecode(query);
  }
  return false;
}

std::string refusal(const std::string& url, const std::string& caller) {
  if (url.size() > kMaxUrlLength) {
    return caller + " does not open URLs longer than 32 KB.";
  }
  // Whitespace and control characters (a NUL included) are not part of a URL, and shells and handlers split or cut at
  // them.
  if (std::any_of(url.begin(), url.end(), [](char c) { return static_cast<unsigned char>(c) <= 0x20 || c == 0x7f; })) {
    return caller + " does not open URLs with spaces or control characters. Percent-encode them.";
  }
  // Not part of a URL either, and the launcher passes it on as it is: in a handler registered as `"%1"`, it ends the
  // argument there.
  if (url.find('"') != std::string::npos) {
    return caller + " does not open URLs with a raw quote (\"). Percent-encode it as %22.";
  }
  const auto scheme = schemeOf(url);
  if (scheme.empty()) {
    return url + " has no scheme. Pass an absolute URL such as https://example.com.";
  }
  if (scheme == "file") {
    return caller + " does not open file URLs (" + url + "). Use DesktopShell.openPath from nitro-ui-desktop to open files.";
  }
  if (scheme == "shell") {
    return caller + " does not open shell: URLs (" + url + ").";
  }
  if (std::find(kDangerousSchemes.begin(), kDangerousSchemes.end(), scheme) != kDangerousSchemes.end()) {
    return caller + " does not open " + scheme + ": URLs (" + url + "): Windows opens them with system tools that can run code.";
  }
  if (scheme == "mailto" && mailtoAttaches(url)) {
    return caller + " does not open mailto: URLs that attach files (" + url + ").";
  }
  return {};
}

std::mutex testSchemeMutex;
std::string testScheme;

std::exception_ptr failure(const std::string& message) {
  return std::make_exception_ptr(std::runtime_error(message));
}

std::string hex(int32_t code) {
  char buffer[16];
  std::snprintf(buffer, sizeof(buffer), "0x%08lx", static_cast<unsigned long>(code));
  return buffer;
}

/** An STA for this thread, as the shell's COM objects ask for, with OLE1 DDE off; left when it goes out of scope. */
class ShellApartment {
public:
  ShellApartment() : _result(CoInitializeEx(nullptr, COINIT_APARTMENTTHREADED | COINIT_DISABLE_OLE1DDE)) {
    winrt::check_hresult(_result);
  }
  ~ShellApartment() {
    if (SUCCEEDED(_result)) {
      CoUninitialize();
    }
  }
  ShellApartment(const ShellApartment&) = delete;
  ShellApartment& operator=(const ShellApartment&) = delete;

private:
  HRESULT _result;
};

/** A VARIANT that clears itself. */
struct Variant : VARIANT {
  Variant() { VariantInit(this); }
  explicit Variant(const wchar_t* text) : Variant() {
    vt = VT_BSTR;
    bstrVal = SysAllocString(text);
  }
  explicit Variant(LONG number) : Variant() {
    vt = VT_I4;
    lVal = number;
  }
  ~Variant() { VariantClear(this); }
  Variant(const Variant&) = delete;
  Variant& operator=(const Variant&) = delete;
};

/** The full path of the executable whose process owns `window`, as `C:\Windows\explorer.exe`; empty if it cannot be read. */
std::wstring windowExecutable(HWND window) {
  DWORD pid = 0;
  if (GetWindowThreadProcessId(window, &pid) == 0) {
    return {};
  }
  const HANDLE process = OpenProcess(PROCESS_QUERY_LIMITED_INFORMATION, FALSE, pid);
  if (process == nullptr) {
    return {};
  }
  wchar_t path[MAX_PATH] = {};
  DWORD size = MAX_PATH;
  const bool read = QueryFullProcessImageNameW(process, 0, path, &size) != 0;
  CloseHandle(process);
  return read ? std::wstring(path, size) : std::wstring();
}

/** Explorer's executable, `%WINDIR%\explorer.exe`; empty if the Windows folder cannot be read. */
std::wstring explorerExecutable() {
  wchar_t folder[MAX_PATH] = {};
  const UINT length = GetSystemWindowsDirectoryW(folder, MAX_PATH);
  return length == 0 || length >= MAX_PATH ? std::wstring() : std::wstring(folder, length) + L"\\explorer.exe";
}

} // namespace

/**
 Hands `target` to Explorer's own ShellExecute (the desktop folder view's `IShellDispatch2`), so the handler runs with
 Explorer's token instead of this elevated one: a browser started elevated would run, elevated, whatever an unelevated
 process put in its registered command. Explorer opens it asynchronously, so this returns once Explorer has it.
 */
void openThroughExplorer(const std::wstring& target, const std::string& description) {
  const auto unavailable = [&description](const std::string& why) {
    return std::runtime_error("An elevated app uses Explorer to avoid launching another app elevated, and " + why + " (" +
                              description + ").");
  };
  // Without a desktop shell window there is no Explorer to ask, and creating ShellWindows would start a stand-in. Another
  // program can be the shell (a kiosk's, or a session's whose Explorer did not start): it is not Explorer either.
  const HWND shellWindow = GetShellWindow();
  if (shellWindow == nullptr) {
    throw unavailable("Explorer is not running: there is no desktop shell window");
  }
  if (const std::wstring owner = windowExecutable(shellWindow); owner.empty() || _wcsicmp(owner.c_str(), explorerExecutable().c_str()) != 0) {
    throw unavailable("Explorer is not running: the desktop shell window belongs to " +
                      (owner.empty() ? std::string("a process whose name could not be read") : winrt::to_string(owner)));
  }
  try {
    winrt::com_ptr<IShellWindows> windows;
    const HRESULT created = CoCreateInstance(CLSID_ShellWindows, nullptr, CLSCTX_LOCAL_SERVER, __uuidof(IShellWindows), windows.put_void());
    if (created == REGDB_E_CLASSNOTREG || created == CO_E_SERVER_EXEC_FAILURE) {
      throw unavailable("Explorer is not running: its window list could not be reached (" + hex(created) + ")");
    }
    // Anything else (access denied, COM not initialized) keeps its own HRESULT in the error.
    winrt::check_hresult(created);
    Variant desktopLocation(static_cast<LONG>(CSIDL_DESKTOP));
    Variant none;
    long window = 0;
    winrt::com_ptr<IDispatch> desktop;
    // Explorer lists its desktop once the desktop's folder view is up, which can be a moment after its shell window at
    // sign-in, and not at all while a first sign-in's setup screens are up.
    HRESULT found = S_FALSE;
    for (int attempt = 0; attempt < 10; ++attempt) {
      desktop = nullptr;
      found = windows->FindWindowSW(&desktopLocation, &none, SWC_DESKTOP, &window, SWFO_NEEDDISPATCH, desktop.put());
      if (found == S_OK && desktop != nullptr) {
        break;
      }
      std::this_thread::sleep_for(std::chrono::milliseconds(200));
    }
    if (found != S_OK || desktop == nullptr) {
      throw unavailable("Explorer's desktop is not up: Explorer runs, but lists no desktop folder view (" + hex(found) + ")");
    }
    winrt::com_ptr<IShellBrowser> browser;
    winrt::check_hresult(desktop.as<IServiceProvider>()->QueryService(SID_STopLevelBrowser, IID_PPV_ARGS(browser.put())));
    winrt::com_ptr<IShellView> view;
    winrt::check_hresult(browser->QueryActiveShellView(view.put()));
    winrt::com_ptr<IDispatch> background;
    winrt::check_hresult(view->GetItemObject(SVGIO_BACKGROUND, IID_PPV_ARGS(background.put())));
    winrt::com_ptr<IDispatch> application;
    winrt::check_hresult(background.as<IShellFolderViewDual>()->get_Application(application.put()));
    const auto shell = application.as<IShellDispatch2>();

    Variant file(target.c_str());
    Variant verb(L"open");
    Variant show(static_cast<LONG>(SW_SHOWNORMAL));
    winrt::check_hresult(shell->ShellExecute(file.bstrVal, none, none, verb, show));
  } catch (const winrt::hresult_error& error) {
    throw std::runtime_error("Explorer could not open " + description + " (" + hex(error.code()) + ").");
  }
}

namespace {

/** Opens `target` through Explorer on a thread of its own, an STA. Any error, one thrown there included, rejects the promise. */
void openThroughExplorerAsync(Promise<bool> promise, std::string url, std::wstring target) {
  std::thread([promise = std::move(promise), url = std::move(url), target = std::move(target)] {
    try {
      const ShellApartment apartment;
      openThroughExplorer(target, url);
      promise.resolve(true);
    } catch (...) {
      promise.reject(std::current_exception());
    }
  }).detach();
}

/**
 The URI as Explorer gets it: Uri.AbsoluteUri keeps a `"` as it is, and the handler's command line quotes the URL as
 `"%1"`, so a quote would end the argument there. Quotes, spaces and control characters are percent-encoded: a second
 layer, as `refusal` already keeps all of them out.
 */
std::wstring shellArgument(const winrt::Windows::Foundation::Uri& uri) {
  std::wstring result;
  for (const wchar_t c : uri.AbsoluteUri()) {
    if (c == L'"' || c <= L' ' || c == 0x7f) {
      wchar_t escaped[4];
      std::swprintf(escaped, std::size(escaped), L"%%%02X", static_cast<unsigned>(c));
      result += escaped;
    } else {
      result += c;
    }
  }
  return result;
}

} // namespace

std::string refusalFor(const std::string& url) {
  return refusal(url, "Linking.openURL");
}

bool isElevated() {
  HANDLE token = nullptr;
  if (!OpenProcessToken(GetCurrentProcess(), TOKEN_QUERY, &token)) {
    // If elevation is unknown, never launch a handler with this process's token.
    return true;
  }
  TOKEN_ELEVATION elevation{};
  DWORD size = 0;
  const bool elevated = !GetTokenInformation(token, TokenElevation, &elevation, sizeof(elevation), &size) || elevation.TokenIsElevated != 0;
  CloseHandle(token);
  return elevated;
}

void setShellSchemeForTesting(const std::string& scheme) {
  const std::lock_guard lock(testSchemeMutex);
  testScheme = lowercase(scheme);
}

Promise<bool> openUrl(const std::string& url, UrlApi api) {
  auto promise = Promise<bool>::pending();
  try {
    const std::string caller = api == UrlApi::Linking ? "Linking.openURL" : "DesktopShell.openUrl";
    if (const auto reason = refusal(url, caller); !reason.empty()) {
      throw std::invalid_argument(reason);
    }
    winrt::Windows::Foundation::Uri uri{nullptr};
    try {
      uri = winrt::Windows::Foundation::Uri(widen(url));
    } catch (const winrt::hresult_error&) {
      throw std::invalid_argument(url + " is not a valid URL.");
    }
    // The checks above read the scheme from the string; what is opened is the parsed URI, so the two must agree.
    const auto scheme = schemeOf(url);
    if (const auto parsed = lowercase(winrt::to_string(uri.SchemeName())); parsed != scheme) {
      throw std::invalid_argument(url + " is not a valid URL: Windows reads its scheme as " + parsed + ".");
    }

    // Windows.System.Launcher is not for elevated processes (a terminal run as administrator, a hosted CI runner), so an
    // elevated one opens web and mail URLs through Explorer instead, and nothing else. Deciding up front means a launch
    // the launcher canceled or refused never falls back to Explorer. setShellSchemeForTesting forces the Explorer path.
    std::string forcedScheme;
    if (api == UrlApi::Linking) {
      const std::lock_guard lock(testSchemeMutex);
      forcedScheme = testScheme;
    }
    if (!forcedScheme.empty() || isElevated()) {
      const bool allowed =
          std::find(kShellSchemes.begin(), kShellSchemes.end(), scheme) != kShellSchemes.end() || (!forcedScheme.empty() && scheme == forcedScheme);
      if (!allowed) {
        throw std::invalid_argument("An elevated app opens only http, https and mailto URLs with " + caller + " (" + url + ").");
      }
      openThroughExplorerAsync(promise, url, shellArgument(uri));
      return promise;
    }

    winrt::Windows::Foundation::IAsyncOperation<bool> launch{nullptr};
    try {
      launch = winrt::Windows::System::Launcher::LaunchUriAsync(uri);
    } catch (const winrt::hresult_error& error) {
      throw std::runtime_error("Windows could not open " + url + " (" + hex(error.code()) + ").");
    }
    // No fallback from here: a canceled launch, or one the launcher refused, must not open the URL another way.
    launch.Completed([promise, url](auto const& operation, winrt::Windows::Foundation::AsyncStatus status) {
      using winrt::Windows::Foundation::AsyncStatus;
      try {
        if (status == AsyncStatus::Completed) {
          promise.resolve(operation.GetResults());
        } else if (status == AsyncStatus::Canceled) {
          promise.reject(failure("Opening " + url + " was canceled."));
        } else {
          promise.reject(failure("Windows could not open " + url + " (" + hex(operation.ErrorCode()) + ")."));
        }
      } catch (...) {
        promise.reject(std::current_exception());
      }
    });
  } catch (...) {
    promise.reject(std::current_exception());
  }
  return promise;
}

Promise<bool> canOpenUrl(const std::string& url) {
  auto promise = Promise<bool>::pending();
  try {
    winrt::Windows::Foundation::Uri uri{nullptr};
    try {
      uri = winrt::Windows::Foundation::Uri(widen(url));
    } catch (const winrt::hresult_error&) {
      throw std::invalid_argument(url + " is not a valid URL.");
    }
    const auto scheme = schemeOf(url);
    if (!refusalFor(url).empty() || lowercase(winrt::to_string(uri.SchemeName())) != scheme ||
        (isElevated() && std::find(kShellSchemes.begin(), kShellSchemes.end(), scheme) == kShellSchemes.end())) {
      promise.resolve(false);
      return promise;
    }
    namespace system = winrt::Windows::System;
    const auto query = system::Launcher::QueryUriSupportAsync(uri, system::LaunchQuerySupportType::Uri);
    query.Completed([promise, url](auto const& operation, winrt::Windows::Foundation::AsyncStatus status) {
      try {
        if (status == winrt::Windows::Foundation::AsyncStatus::Completed) {
          promise.resolve(operation.GetResults() == system::LaunchQuerySupportStatus::Available);
        } else {
          promise.reject(failure("Windows could not look up an app for " + url + " (" + hex(operation.ErrorCode()) + ")."));
        }
      } catch (...) {
        promise.reject(std::current_exception());
      }
    });
  } catch (...) {
    promise.reject(std::current_exception());
  }
  return promise;
}

Promise<bool> openAppSettings() {
  auto promise = Promise<bool>::pending();
  try {
    UINT32 length = 0;
    const bool packaged = GetCurrentPackageFullName(&length, nullptr) != APPMODEL_ERROR_NO_PACKAGE;
    const std::wstring page = packaged ? L"ms-settings:appsfeatures-app" : L"ms-settings:appsfeatures";
    if (isElevated()) {
      openThroughExplorerAsync(promise, winrt::to_string(page), page);
      return promise;
    }
    const auto launch = winrt::Windows::System::Launcher::LaunchUriAsync(winrt::Windows::Foundation::Uri(page));
    launch.Completed([promise](auto const& operation, winrt::Windows::Foundation::AsyncStatus status) {
      try {
        if (status == winrt::Windows::Foundation::AsyncStatus::Completed) {
          promise.resolve(operation.GetResults());
        } else {
          promise.reject(failure("Windows Settings could not be opened (" + hex(operation.ErrorCode()) + ")."));
        }
      } catch (...) {
        promise.reject(std::current_exception());
      }
    });
  } catch (...) {
    promise.reject(std::current_exception());
  }
  return promise;
}

} // namespace margelo::nitro::windows::shell
