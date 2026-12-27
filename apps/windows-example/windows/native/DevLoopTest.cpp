// The dev loop test's in-app side, compiled into Debug builds only (the dev loop is not in Release).
//
// scripts/devLoopTest.ts starts `nitro-ui-windows start` on a free loopback port and launches the Debug app against it
// with -NitroUITestRun YES and NITRO_WINDOWS_DEV_TEST:
//
//   app       Fast Refresh, the error sheet (console errors symbolicated by the dev server, build errors), the dev menu
//             (Ctrl+D), Ctrl+R, the toast when the dev server stops and the reload when it is back, nothing saved for
//             a test run, and the dev downloads' counters at exit.
//   launcher  Launched against a port nothing listens on: the dev server launcher shows the error, a URL typed through
//             UI Automation connects, and the app loads.
//   cli       Launched by `nitro-ui-windows run --attach --server <url>` rather than directly: run passes the server it
//             was given and the app arguments after `--`, and the app loads from that server.
//
// What only the script can do (edit src/DevLoopProbe.tsx, stop and start the dev server) the app asks for with a
// `NITRO_DEV_TEST_REQUEST <n> <action>` line on stdout; the script writes `ack-<n>` into NITRO_WINDOWS_DEV_TEST_DIR when it
// is done. Every check polls for what it expects. Input goes only to this app: UI Automation calls on its own
// elements and keyboard messages posted to its own window. Prints `DEV_TEST <PASS|FAIL> <name>: <detail>` lines and
// `DEV_TEST_SUMMARY passed=<n> failed=<n> skipped=0`.
#if defined(NITRO_WINDOWS_DEV_TOOLS)

#include "DevHttp.hpp"
#include "NativeWindow.hpp"
#include "DevInternal.hpp"
#include <NitroModules/WindowsUIThread.hpp>
#include <NitroUIRenderer/HybridWindow.hpp>
#include <NitroWindows/AppHost.hpp>
#include <UIAutomation.h>

#include <algorithm>
#include <cstdio>
#include <filesystem>
#include <fstream>
#include <functional>
#include <optional>
#include <string>
#include <thread>
#include <utility>
#include <tuple>
#include <vector>

namespace {

using margelo::nitro::windows::AppHost;
namespace dev = margelo::nitro::dev;

std::wstring env(const wchar_t* name) {
  wchar_t buffer[2048];
  const DWORD length = GetEnvironmentVariableW(name, buffer, static_cast<DWORD>(std::size(buffer)));
  return length > 0 && length < std::size(buffer) ? std::wstring(buffer, length) : std::wstring();
}

std::string narrow(BSTR text) {
  return text == nullptr ? std::string() : winrt::to_string(std::wstring_view(text, SysStringLen(text)));
}

std::string format(const char* pattern, auto... values) {
  char buffer[512];
  std::snprintf(buffer, sizeof(buffer), pattern, values...);
  return buffer;
}

/** The visible top-level windows of this process: the app's window and the dev server launcher's. */
std::vector<HWND> processWindows() {
  std::vector<HWND> windows;
  EnumWindows(
      [](HWND window, LPARAM context) -> BOOL {
        DWORD process = 0;
        GetWindowThreadProcessId(window, &process);
        if (process == GetCurrentProcessId() && IsWindowVisible(window)) {
          reinterpret_cast<std::vector<HWND>*>(context)->push_back(window);
        }
        return TRUE;
      },
      reinterpret_cast<LPARAM>(&windows));
  return windows;
}

/** The window title, for finding the launcher ("<app> – Dev Server"). */
std::wstring windowTitle(HWND window) {
  wchar_t title[256];
  const int length = GetWindowTextW(window, title, static_cast<int>(std::size(title)));
  return std::wstring(title, static_cast<size_t>(std::max(length, 0)));
}

/** What a UI Automation look found: whether it matched, and what it saw (for the check's detail). */
struct Seen {
  bool ok = false;
  std::string detail;
};

/** A UI Automation client and the elements of this process's windows. */
struct Uia {
  IUIAutomation& automation;
  std::vector<winrt::com_ptr<IUIAutomationElement>> roots;

  winrt::com_ptr<IUIAutomationCondition> condition(PROPERTYID property, const std::wstring& value) const {
    VARIANT variant{};
    variant.vt = VT_BSTR;
    variant.bstrVal = SysAllocString(value.c_str());
    winrt::com_ptr<IUIAutomationCondition> created;
    const HRESULT result = automation.CreatePropertyCondition(property, variant, created.put());
    VariantClear(&variant);
    winrt::check_hresult(result);
    return created;
  }

  winrt::com_ptr<IUIAutomationElement> find(PROPERTYID property, const std::wstring& value) const {
    const auto byValue = condition(property, value);
    for (const auto& root : roots) {
      winrt::com_ptr<IUIAutomationElement> element;
      if (SUCCEEDED(root->FindFirst(TreeScope_Descendants, byValue.get(), element.put())) && element != nullptr) {
        return element;
      }
    }
    return nullptr;
  }

  winrt::com_ptr<IUIAutomationElement> byId(const std::wstring& id) const {
    return find(UIA_AutomationIdPropertyId, id);
  }

  winrt::com_ptr<IUIAutomationElement> byName(const std::wstring& name) const {
    return find(UIA_NamePropertyId, name);
  }

  static std::string name(IUIAutomationElement& element) {
    BSTR value = nullptr;
    std::string result;
    if (SUCCEEDED(element.get_CurrentName(&value))) {
      result = narrow(value);
      SysFreeString(value);
    }
    return result;
  }

  /** The names of `element` and every element under it, joined with " | ". */
  std::string names(IUIAutomationElement& element) const {
    winrt::com_ptr<IUIAutomationCondition> all;
    winrt::check_hresult(automation.CreateTrueCondition(all.put()));
    winrt::com_ptr<IUIAutomationElementArray> found;
    std::string joined = name(element);
    if (SUCCEEDED(element.FindAll(TreeScope_Descendants, all.get(), found.put())) && found != nullptr) {
      int count = 0;
      found->get_Length(&count);
      for (int index = 0; index < count; ++index) {
        winrt::com_ptr<IUIAutomationElement> child;
        if (SUCCEEDED(found->GetElement(index, child.put())) && child != nullptr) {
          const auto text = name(*child);
          if (!text.empty()) {
            joined += " | " + text;
          }
        }
      }
    }
    return joined;
  }

  static bool invoke(IUIAutomationElement& element) {
    winrt::com_ptr<IUIAutomationInvokePattern> pattern;
    return SUCCEEDED(element.GetCurrentPatternAs(UIA_InvokePatternId, __uuidof(IUIAutomationInvokePattern), pattern.put_void())) && pattern != nullptr &&
           SUCCEEDED(pattern->Invoke());
  }

  static bool select(IUIAutomationElement& element) {
    winrt::com_ptr<IUIAutomationSelectionItemPattern> pattern;
    return SUCCEEDED(element.GetCurrentPatternAs(UIA_SelectionItemPatternId, __uuidof(IUIAutomationSelectionItemPattern), pattern.put_void())) &&
           pattern != nullptr && SUCCEEDED(pattern->Select());
  }

  static bool focus(IUIAutomationElement& element) {
    return SUCCEEDED(element.SetFocus());
  }

  static bool setValue(IUIAutomationElement& element, const std::wstring& value) {
    winrt::com_ptr<IUIAutomationValuePattern> pattern;
    if (FAILED(element.GetCurrentPatternAs(UIA_ValuePatternId, __uuidof(IUIAutomationValuePattern), pattern.put_void())) || pattern == nullptr) {
      return false;
    }
    BSTR text = SysAllocString(value.c_str());
    const HRESULT result = pattern->SetValue(text);
    SysFreeString(text);
    return SUCCEEDED(result);
  }
};

/**
 Runs `work` with a UI Automation client on a worker thread (a client on the UI thread would wait on providers that run
 on that same thread), then `done` with what it saw on the UI thread.
 */
void runUia(std::function<Seen(Uia&)> work, std::function<void(Seen)> done) {
  const auto windows = processWindows();
  std::thread([windows, work = std::move(work), done = std::move(done)] {
    Seen seen;
    const HRESULT apartment = CoInitializeEx(nullptr, COINIT_MULTITHREADED);
    try {
      winrt::com_ptr<IUIAutomation> automation;
      winrt::check_hresult(CoCreateInstance(__uuidof(CUIAutomation), nullptr, CLSCTX_INPROC_SERVER, __uuidof(IUIAutomation), automation.put_void()));
      Uia uia{*automation, {}};
      for (const HWND window : windows) {
        winrt::com_ptr<IUIAutomationElement> root;
        if (SUCCEEDED(automation->ElementFromHandle(window, root.put())) && root != nullptr) {
          uia.roots.push_back(std::move(root));
        }
      }
      seen = work(uia);
    } catch (const winrt::hresult_error& error) {
      seen = {false, format("UI Automation failed: 0x%08lx", static_cast<unsigned long>(error.code()))};
    } catch (const std::exception& error) {
      seen = {false, error.what()};
    }
    if (SUCCEEDED(apartment)) {
      CoUninitialize();
    }
    margelo::nitro::windows::enqueueOnUIThread([done, seen] { done(seen); });
  }).detach();
}

/** The child window XAML reads keyboard messages from: posting to it reaches only this app's window. */
HWND inputSite(HWND window) {
  HWND found = nullptr;
  EnumChildWindows(
      window,
      [](HWND child, LPARAM context) -> BOOL {
        wchar_t name[128];
        GetClassNameW(child, name, static_cast<int>(std::size(name)));
        if (std::wstring_view(name).find(L"InputSite") != std::wstring_view::npos) {
          *reinterpret_cast<HWND*>(context) = child;
          return FALSE;
        }
        return TRUE;
      },
      reinterpret_cast<LPARAM>(&found));
  return found;
}

LPARAM keyData(UINT key) {
  return 1 | (static_cast<LPARAM>(MapVirtualKeyW(key, MAPVK_VK_TO_VSC)) << 16);
}

constexpr LPARAM kWasDown = static_cast<LPARAM>(1) << 30;

void postKey(HWND target, UINT key) {
  PostMessageW(target, WM_KEYDOWN, key, keyData(key));
  PostMessageW(target, WM_KEYUP, key, keyData(key) | kWasDown | (static_cast<LPARAM>(1) << 31));
}

enum class Mode { App, Launcher, Cli };

class DevLoopTest {
public:
  using Done = std::function<void()>;
  using Step = std::function<void(Done)>;

  explicit DevLoopTest(Mode mode) : _mode(mode) {}

  void start() {
    _directory = env(L"NITRO_WINDOWS_DEV_TEST_DIR");
    _serverURL = winrt::to_string(env(L"NITRO_WINDOWS_DEV_TEST_SERVER"));
    _stubURL = winrt::to_string(env(L"NITRO_WINDOWS_DEV_TEST_STUB_SERVER"));
    if (_mode == Mode::Cli) {
      _steps = {
          [this](Done done) { checkLaunchedByRun(std::move(done)); },
          [this](Done done) { checkLoaded(std::move(done)); },
      };
    } else if (_mode == Mode::Launcher) {
      _steps = {
          [this](Done done) { checkServerAddresses(std::move(done)); },
          [this](Done done) { checkLauncherError(std::move(done)); },
          [this](Done done) { checkLauncherKeepsTyping(std::move(done)); },
          [this](Done done) { checkLauncherHidesUserInfo(std::move(done)); },
          [this](Done done) { checkDownloadWithoutWorker(std::move(done)); },
          [this](Done done) { checkLauncherConnect(std::move(done)); },
          [this](Done done) { checkMalformedBuildError(std::move(done)); },
      };
    } else {
      _steps = {
          [this](Done done) { checkLoaded(std::move(done)); },
          [this](Done done) { checkFastRefresh(std::move(done)); },
          [this](Done done) { checkConsoleError(std::move(done)); },
          [this](Done done) { checkBuildError(std::move(done)); },
          [this](Done done) { checkMenu(std::move(done)); },
          [this](Done done) { checkControlR(std::move(done)); },
          [this](Done done) { checkReloadKeepsChosenServer(std::move(done)); },
          [this](Done done) { checkSwitchServerDuringReload(std::move(done)); },
          [this](Done done) { checkRuntimeLauncherEndsWithIt(std::move(done)); },
          [this](Done done) { checkAppReloadClearsErrors(std::move(done)); },
          [this](Done done) { checkDevToolsOverAppSheet(std::move(done)); },
          [this](Done done) { checkDisconnect(std::move(done)); },
          [this](Done done) { checkNothingSaved(std::move(done)); },
      };
    }
    // The checks this mode makes, by name: scripts/devLoopTest.ts says which never reported (and the app, a check it
    // reports that is not here).
    if (_mode == Mode::Cli) {
      _plan = {
          "cli: run launches the app with the server it was given, then the arguments after --",
          "dev loop: the app loads its bundle from the dev server",
          "dev loop: the loading indicator goes once the app rendered",
          "dev loop: the Dev tab shows the probe",
      };
    } else if (_mode == Mode::Launcher) {
      _plan = {
          "launcher: server addresses with a user name, a query, a fragment, a backslash, a space or a bad port are refused, and [::1], a path, a trailing slash and no scheme are taken",
          "launcher: an unreachable dev server shows the launcher with the error",
          "launcher: an error or a warning while the list shows keeps the typed text and the focus, and does not activate it again",
          "launcher: a typed address with a user name and password is refused with an error that shows neither, and the address box for an address refused at launch holds neither",
          "launcher: a download whose thread cannot start ends the load with the error, and no loading indicator stays",
          "launcher: a URL typed through UI Automation connects and the app loads",
          "dev loop: the loading indicator shows while a bundle downloads",
          "launcher: a malformed build error from the server ends the load with the build error",
          "errors: a stack the dev server cannot symbolicate says so",
      };
    } else {
      _plan = {
          "dev loop: the app loads its bundle from the dev server",
          "dev loop: the loading indicator goes once the app rendered",
          "dev loop: the Dev tab shows the probe",
          "fast refresh: an edit to a component shows without a reload",
          "fast refresh: the edited component keeps its state, and the indicator goes",
          "errors: console.error shows the error sheet with frames symbolicated to the source file",
          "errors: Dismiss closes the sheet and the banner counts the error",
          "errors: the banner opens the sheet again",
          "errors: Dismiss closes the reopened sheet",
          "errors: a syntax error shows the dev server's build error, which cannot be dismissed",
          "errors: fixing the syntax error hides the build error and the app shows the fixed code",
          "dev menu: Ctrl+D opens it, connected to the dev server",
          "dev menu: Escape closes it",
          "dev loop: Ctrl+R held down reloads the app from the dev server once",
          "dev loop: a reload while a chosen server downloads loads that server, and ends the superseded download",
          "dev loop: a server picked from the list opened during a reload loads, after the new runtime started",
          "dev loop: a list the old runtime opened closes with it",
          "dev loop: the app's own reload clears the old runtime's errors, build error and toast, and what it reports while it is torn down",
          "dev menu: over an app sheet it takes and keeps the focus, Escape closes it only, and the focus goes back",
          "errors: over an app sheet the error sheet takes and keeps the focus, Escape dismisses it only, and the focus goes back",
          "errors: two console errors in one turn over an app sheet: the error sheet takes the focus, and Escape dismisses it only",
          "dev loop: a toast says when the dev server stops",
          "dev loop: the app reconnects to the restarted dev server and keeps running while its code is the same",
          "dev loop: the app reloads from the restarted dev server when its code changed meanwhile",
          "dev loop: a test run saves no bundle and does not remember its server",
      };
    }
    for (const auto& name : _plan) {
      std::printf("DEV_TEST_PLAN %s\n", name.c_str());
    }
    std::fflush(stdout);
    AppHost::after(kRunLimit, [this] {
      if (!_finished) {
        record("the dev loop test finishes in time", false, "timed out in step " + std::to_string(_next));
        finish();
      }
    });
    AppHost::onTornDown([this] { checkTeardown(); });
    runNext();
  }

private:
  /** Generous: the hosted runner is slower, and the dev server builds the bundle again for some steps. */
  static constexpr double kWait = 30'000;
  static constexpr double kRunLimit = 420'000;
  static constexpr double kPoll = 100;

  void record(const std::string& name, bool passed, const std::string& detail) {
    // A pass the plan does not list is a check the plan has fallen behind: it fails, so the plan is kept up to date.
    const bool planned = std::find(_plan.begin(), _plan.end(), name) != _plan.end();
    passed = passed && planned;
    (passed ? _passed : _failed)++;
    std::printf("DEV_TEST %s %s: %s%s\n", passed ? "PASS" : "FAIL", name.c_str(), detail.c_str(), planned ? "" : " (not in this mode's DEV_TEST_PLAN)");
    std::fflush(stdout);
  }

  void runNext() {
    if (_finished) {
      return;
    }
    if (_next >= _steps.size()) {
      finish();
      return;
    }
    auto step = _steps[_next++];
    try {
      step([this] { AppHost::after(0, [this] { runNext(); }); });
    } catch (const std::exception& error) {
      record("step " + std::to_string(_next) + " runs", false, error.what());
      AppHost::after(0, [this] { runNext(); });
    } catch (const winrt::hresult_error& error) {
      record("step " + std::to_string(_next) + " runs", false, winrt::to_string(error.message()));
      AppHost::after(0, [this] { runNext(); });
    }
  }

  void finish() {
    if (_finished) {
      return;
    }
    _finished = true;
    std::printf("DEV_TEST_SUMMARY passed=%d failed=%d skipped=0\n", _passed, _failed);
    std::fflush(stdout);
    AppHost::exit(_failed == 0 ? 0 : 2);
  }

  /**
   At exit, after the runtime is gone: the dev downloads were all restricted, no worker is left, and the scripts this run
   downloaded are deleted.
   */
  void checkTeardown() {
    const auto stats = dev::httpStats();
    const bool requests = stats.opened > 0 && stats.opened == stats.restricted && stats.workersRunning == 0;
    std::printf("DEV_TEST %s dev requests go through fetch's policy and stop at exit: %s\n", requests ? "PASS" : "FAIL",
                format("%llu opened, %llu restricted, %llu workers running", static_cast<unsigned long long>(stats.opened), static_cast<unsigned long long>(stats.restricted), static_cast<unsigned long long>(stats.workersRunning)).c_str());
    const auto scripts = dev::scriptStats();
    const bool deleted = scripts.created > 0 && scripts.left == 0;
    std::printf("DEV_TEST %s the downloaded scripts are deleted by the exit: %s\n", deleted ? "PASS" : "FAIL",
                format("%llu downloaded, %llu left", static_cast<unsigned long long>(scripts.created), static_cast<unsigned long long>(scripts.left)).c_str());
    std::printf("DEV_TEST_TEARDOWN failed=%d\n", (requests ? 0 : 1) + (deleted ? 0 : 1));
    std::fflush(stdout);
    if (!requests || !deleted) {
      AppHost::setExitCode(2);
    }
  }

  /** Polls `look` (UI Automation, on a worker) until it matches or `timeout` ms passed. */
  void until(std::function<Seen(Uia&)> look, std::function<void(Seen)> then, double timeout = kWait) {
    poll(std::move(look), std::move(then), GetTickCount64() + static_cast<ULONGLONG>(timeout));
  }

  void poll(std::function<Seen(Uia&)> look, std::function<void(Seen)> then, ULONGLONG deadline) {
    runUia(look, [this, look, then = std::move(then), deadline](Seen seen) mutable {
      if (seen.ok || GetTickCount64() >= deadline) {
        if (!seen.ok) {
          seen.detail += " (still not there after the wait)";
        }
        then(seen);
        return;
      }
      AppHost::after(kPoll, [this, look = std::move(look), then = std::move(then), deadline]() mutable { poll(std::move(look), std::move(then), deadline); });
    });
  }

  /** Polls a native condition every 100 ms. */
  void waitFor(std::function<bool()> predicate, std::function<void(bool)> then, double timeout = kWait) {
    waitPoll(std::move(predicate), std::move(then), GetTickCount64() + static_cast<ULONGLONG>(timeout));
  }

  void waitPoll(std::function<bool()> predicate, std::function<void(bool)> then, ULONGLONG deadline) {
    const bool met = predicate();
    if (met || GetTickCount64() >= deadline) {
      then(met);
      return;
    }
    AppHost::after(kPoll, [this, predicate = std::move(predicate), then = std::move(then), deadline]() mutable {
      waitPoll(std::move(predicate), std::move(then), deadline);
    });
  }

  /** Asks the script for `action` and calls `then(acknowledged)` once it is done. */
  void request(const std::string& action, std::function<void(bool)> then) {
    const int number = ++_requests;
    std::printf("NITRO_DEV_TEST_REQUEST %d %s\n", number, action.c_str());
    std::fflush(stdout);
    const auto ack = std::filesystem::path(_directory) / ("ack-" + std::to_string(number));
    waitFor([ack] { return std::filesystem::exists(ack); }, std::move(then), 90'000);
  }

  /** Invokes the element named `name` (a button, or a view with a tap gesture), then `then(found and invoked)`. */
  void invoke(const std::wstring& name, std::function<void(Seen)> then) {
    until(
        [name](Uia& uia) -> Seen {
          auto element = uia.byName(name);
          if (element == nullptr) {
            return {false, "no element named " + winrt::to_string(name)};
          }
          return {Uia::invoke(*element), "invoked " + winrt::to_string(name)};
        },
        std::move(then));
  }

  static Seen nameShown(Uia& uia, const std::wstring& name) {
    return uia.byName(name) != nullptr ? Seen{true, winrt::to_string(name) + " shown"} : Seen{false, winrt::to_string(name) + " not shown"};
  }

  static Seen loadingHidden(Uia& uia) {
    // Something gone counts only where there are windows to look in.
    if (uia.roots.empty()) {
      return {false, "no windows to look in"};
    }
    auto loading = uia.byId(L"DevLoading");
    return loading == nullptr ? Seen{true, "no loading indicator"} : Seen{false, "loading indicator still shown: " + Uia::name(*loading)};
  }

  /** Selects the Dev tab (the probe screen), then `then`. */
  void openDevTab(std::function<void(Seen)> then) {
    until(
        [](Uia& uia) -> Seen {
          auto tab = uia.byName(L"Dev");
          if (tab == nullptr) {
            return {false, "no Dev tab"};
          }
          Uia::select(*tab);
          return nameShown(uia, L"Log a probe error");
        },
        std::move(then));
  }

  HWND site() const {
    auto window = AppHost::rootWindow();
    return window == nullptr ? nullptr : inputSite(window->native().hwnd);
  }

  /** Presses `key` with Ctrl (and Shift when `shift`) held for this thread, as the shortcut handlers read them. */
  void pressShortcut(UINT key, bool shift, std::function<bool()> handled, std::function<void(bool)> then, int repeats = 0) {
    const HWND target = site();
    BYTE state[256];
    GetKeyboardState(state);
    state[VK_CONTROL] |= 0x80;
    state[VK_LCONTROL] |= 0x80;
    if (shift) {
      state[VK_SHIFT] |= 0x80;
      state[VK_LSHIFT] |= 0x80;
    }
    SetKeyboardState(state);
    if (target != nullptr && repeats == 0) {
      postKey(target, key);
    } else if (target != nullptr) {
      // Held down: the key downs that follow have the "was down" bit, about as far apart as the keyboard repeats them.
      PostMessageW(target, WM_KEYDOWN, key, keyData(key));
      for (int repeat = 1; repeat <= repeats; ++repeat) {
        AppHost::after(120.0 * repeat, [target, key, last = repeat == repeats] {
          PostMessageW(target, WM_KEYDOWN, key, keyData(key) | kWasDown);
          if (last) {
            PostMessageW(target, WM_KEYUP, key, keyData(key) | kWasDown | (static_cast<LPARAM>(1) << 31));
          }
        });
      }
    }
    const double held = 120.0 * repeats + 50;
    waitFor(std::move(handled), [then = std::move(then), held](bool met) {
      // The modifiers stay down until the last repeat went.
      AppHost::after(held, [then, met] {
        BYTE state[256];
        GetKeyboardState(state);
        for (const UINT vk : {VK_CONTROL, VK_LCONTROL, VK_SHIFT, VK_LSHIFT}) {
          state[vk] &= 0x7f;
        }
        SetKeyboardState(state);
        then(met);
      });
    });
  }

  // ----------------------------------------------------------------------------------------------- cli mode
  /** `run` launched this process with the server it was given, the app arguments after `--`, and its console. */
  void checkLaunchedByRun(Done done) {
    const std::wstring commandLine = GetCommandLineW();
    const std::wstring expected = L" -NitroUIDevServerURL " + std::wstring(winrt::to_hstring(_serverURL)) + L" -NitroUITestRun YES";
    const bool attached = env(L"NITRO_WINDOWS_ATTACH_CONSOLE") == L"1";
    const auto tail = commandLine.find(L" -NitroUIDevServerURL ");
    record("cli: run launches the app with the server it was given, then the arguments after --",
           commandLine.ends_with(expected) && attached,
           format("arguments \"%s\", attached to run's console: %s", tail == std::wstring::npos ? "(no server argument)" : winrt::to_string(commandLine.substr(tail + 1)).c_str(),
                  attached ? "yes" : "no"));
    done();
  }

  // ----------------------------------------------------------------------------------------------- app mode
  void checkLoaded(Done done) {
    waitFor([] { return AppHost::rootWindow() != nullptr; }, [this, done](bool shown) {
      const auto& session = dev::currentSession();
      const bool fromServer = session.has_value() && session->serverURL == _serverURL && !session->offline && session->appLoaded;
      record("dev loop: the app loads its bundle from the dev server", shown && fromServer,
             session.has_value() ? format("server %s, offline bundle %s, app loaded %s", session->serverURL.c_str(), session->offline ? "yes" : "no",
                                          session->appLoaded ? "yes" : "no")
                                 : std::string("no dev session"));
      _reloads = AppHost::reloadCount();
      until(loadingHidden, [this, done](Seen seen) {
        record("dev loop: the loading indicator goes once the app rendered", seen.ok, seen.detail);
        openDevTab([this, done](Seen seen) {
          record("dev loop: the Dev tab shows the probe", seen.ok, seen.detail);
          done();
        });
      });
    });
  }

  void checkFastRefresh(Done done) {
    invoke(L"Probe taps: 0", [this, done](Seen) {
      invoke(L"Probe taps: 1", [this, done](Seen) {
        until([](Uia& uia) { return nameShown(uia, L"Probe taps: 2"); }, [this, done](Seen tapped) {
          const size_t reloads = AppHost::reloadCount();
          request("edit-probe v2", [this, done, tapped, reloads](bool acknowledged) {
            until([](Uia& uia) { return nameShown(uia, L"Dev loop probe v2"); }, [this, done, tapped, reloads, acknowledged](Seen edited) {
              record("fast refresh: an edit to a component shows without a reload", acknowledged && tapped.ok && edited.ok && AppHost::reloadCount() == reloads,
                     edited.detail + format(", reloads %zu -> %zu", reloads, AppHost::reloadCount()));
              until(
                  [](Uia& uia) -> Seen {
                    auto kept = nameShown(uia, L"Probe taps: 2");
                    auto loading = loadingHidden(uia);
                    return {kept.ok && loading.ok, kept.detail + ", " + loading.detail};
                  },
                  [this, done](Seen kept) {
                    record("fast refresh: the edited component keeps its state, and the indicator goes", kept.ok, kept.detail);
                    done();
                  });
            });
          });
        });
      });
    });
  }

  void checkConsoleError(Done done) {
    invoke(L"Log a probe error", [this, done](Seen) {
      until(
          [](Uia& uia) -> Seen {
            auto sheet = uia.byId(L"DevErrorSheet");
            auto message = uia.byId(L"DevErrorMessage");
            auto frames = uia.byId(L"DevErrorFrames");
            if (sheet == nullptr || message == nullptr) {
              return {false, "no error sheet"};
            }
            const std::string title = Uia::name(*sheet);
            const std::string text = uia.names(*message);
            const std::string stack = frames == nullptr ? std::string() : uia.names(*frames);
            // Symbolicated by the dev server: a frame names this source file, not the bundle. (The whole sheet in the
            // detail: the source card and a "Show N internal frames" button say what came back when no frame shows.)
            const bool ok = title == "Console Error" && text.find("Dev loop probe error") != std::string::npos &&
                            stack.find("DevLoopProbe.tsx") != std::string::npos;
            return {ok, "title \"" + title + "\", message \"" + text.substr(0, 120) + "\", frames \"" + stack.substr(0, 200) + "\"" +
                            (ok ? std::string() : ", sheet \"" + uia.names(*sheet).substr(0, 400) + "\"")};
          },
          [this, done](Seen sheet) {
            record("errors: console.error shows the error sheet with frames symbolicated to the source file", sheet.ok, sheet.detail);
            invoke(L"Dismiss", [this, done](Seen) {
              until(
                  [](Uia& uia) -> Seen {
                    auto banner = uia.byId(L"DevErrorBanner");
                    const bool sheetGone = !uia.roots.empty() && uia.byId(L"DevErrorSheet") == nullptr;
                    const std::string label = banner == nullptr ? std::string() : Uia::name(*banner);
                    return {sheetGone && label.find("1 error") != std::string::npos, std::string(sheetGone ? "sheet dismissed" : "sheet still shown") + ", banner \"" + label + "\""};
                  },
                  [this, done](Seen banner) {
                    record("errors: Dismiss closes the sheet and the banner counts the error", banner.ok, banner.detail);
                    until(
                        [](Uia& uia) -> Seen {
                          auto element = uia.byId(L"DevErrorBanner");
                          if (element != nullptr) {
                            Uia::invoke(*element);
                          }
                          return {uia.byId(L"DevErrorSheet") != nullptr, "sheet reopened from the banner"};
                        },
                        [this, done](Seen reopened) {
                          record("errors: the banner opens the sheet again", reopened.ok, reopened.detail);
                          invoke(L"Dismiss", [this, done](Seen invoked) {
                            until([](Uia& uia) { return Seen{!uia.roots.empty() && uia.byId(L"DevErrorSheet") == nullptr, "sheet dismissed"}; },
                                  [this, done, invoked](Seen dismissed) {
                                    record("errors: Dismiss closes the reopened sheet", invoked.ok && dismissed.ok, invoked.detail + ", " + dismissed.detail);
                                    done();
                                  });
                          });
                        });
                  });
            });
          });
    });
  }

  void checkBuildError(Done done) {
    request("break-probe", [this, done](bool acknowledged) {
      until(
          [](Uia& uia) -> Seen {
            auto sheet = uia.byId(L"DevErrorSheet");
            if (sheet == nullptr) {
              return {false, "no error sheet"};
            }
            auto message = uia.byId(L"DevErrorMessage");
            const std::string title = Uia::name(*sheet);
            const std::string text = message == nullptr ? std::string() : uia.names(*message);
            // The message is the compiler's first line; the file is in the source excerpt and the frame the dev server
            // symbolicated (its "at compile" line), elsewhere in the sheet.
            const std::string all = uia.names(*sheet);
            // A build error blocks: the sheet has no Dismiss, only Reload.
            const bool blocking = uia.byName(L"Dismiss") == nullptr && uia.byName(L"Reload") != nullptr;
            const bool ok = title == "Syntax Error" && !text.empty() && all.find("DevLoopProbe.tsx") != std::string::npos && blocking;
            return {ok, "title \"" + title + "\", blocking " + (blocking ? "yes" : "no") + ", message \"" + text.substr(0, 160) + "\", sheet \"" +
                            all.substr(0, 400) + "\""};
          },
          [this, done, acknowledged](Seen sheet) {
            record("errors: a syntax error shows the dev server's build error, which cannot be dismissed", acknowledged && sheet.ok, sheet.detail);
            request("restore-probe v2", [this, done](bool acknowledged) {
              until(
                  [](Uia& uia) -> Seen {
                    const bool sheetGone = !uia.roots.empty() && uia.byId(L"DevErrorSheet") == nullptr;
                    auto label = nameShown(uia, L"Dev loop probe v2");
                    return {sheetGone && label.ok, std::string(sheetGone ? "sheet gone" : "sheet still shown") + ", " + label.detail};
                  },
                  [this, done, acknowledged](Seen fixed) {
                    record("errors: fixing the syntax error hides the build error and the app shows the fixed code", acknowledged && fixed.ok,
                           fixed.detail + format(", reloads %zu", AppHost::reloadCount()));
                    done();
                  });
            });
          });
    });
  }

  void checkMenu(Done done) {
    pressShortcut(
        'D', false, [] { return dev::ui::menuVisible(); },
        [this, done](bool) {
          until(
              [](Uia& uia) -> Seen {
                auto menu = uia.byId(L"DevMenu");
                auto status = uia.byId(L"DevMenuStatus");
                if (menu == nullptr || status == nullptr) {
                  return {false, "no dev menu"};
                }
                const std::string text = Uia::name(*status);
                const bool hasItems = uia.byName(L"Reload app (Ctrl+R)") != nullptr || uia.names(*menu).find("Reload") != std::string::npos;
                return {text.find("Connected") != std::string::npos && text.find("Disconnected") == std::string::npos && hasItems,
                        "status \"" + text + "\", items \"" + uia.names(*menu).substr(0, 200) + "\""};
              },
              [this, done](Seen menu) {
                record("dev menu: Ctrl+D opens it, connected to the dev server", menu.ok, menu.detail);
                const HWND target = site();
                if (target != nullptr) {
                  postKey(target, VK_ESCAPE);
                }
                until([](Uia& uia) { return Seen{!uia.roots.empty() && uia.byId(L"DevMenu") == nullptr, "menu closed"}; }, [this, done](Seen closed) {
                  record("dev menu: Escape closes it", closed.ok, closed.detail + ", focus then \"" + focusSeen() + "\"");
                  done();
                });
              });
        });
  }

  /** Ctrl+R held down (a press and 4 repeats): one reload, one load, one request each for the manifest and the two scripts. */
  void checkControlR(Done done) {
    const size_t reloads = AppHost::reloadCount();
    const uint64_t loads = dev::loadsStarted();
    const uint64_t opened = dev::httpStats().opened;
    pressShortcut(
        'R', false, [reloads] { return AppHost::reloadCount() > reloads && AppHost::rootWindow() != nullptr; },
        [this, done, reloads, loads, opened](bool reloaded) {
          openDevTab([this, done, reloads, loads, opened, reloaded](Seen) {
            until(
                [](Uia& uia) -> Seen {
                  auto fresh = nameShown(uia, L"Probe taps: 0");
                  auto loading = loadingHidden(uia);
                  return {fresh.ok && loading.ok, fresh.detail + ", " + loading.detail};
                },
                [this, done, reloads, loads, opened, reloaded](Seen fresh) {
                  const uint64_t loadsNow = dev::loadsStarted();
                  const uint64_t openedNow = dev::httpStats().opened;
                  record("dev loop: Ctrl+R held down reloads the app from the dev server once",
                         reloaded && AppHost::reloadCount() == reloads + 1 && loadsNow == loads + 1 && openedNow == opened + 3 && fresh.ok,
                         format("reloads %zu -> %zu, loads %llu -> %llu, requests %llu -> %llu, ", reloads, AppHost::reloadCount(),
                                static_cast<unsigned long long>(loads), static_cast<unsigned long long>(loadsNow), static_cast<unsigned long long>(opened),
                                static_cast<unsigned long long>(openedNow)) +
                             fresh.detail);
                  done();
                });
          });
        },
        4);
  }

  /**
   A reload while the server chosen last is still downloading (Ctrl+R right after picking another server) loads that
   server, not the one the app ran from. The other server is this one as `localhost`.
   */
  /** Reloads from the test's server (after a check that loaded from another), then `then`. */
  void backToTestServer(std::function<void(bool)> then) {
    const size_t back = AppHost::reloadCount();
    dev::pendingServer() = _serverURL;
    dev::DevSession::reload();
    waitFor(
        [this, back] {
          return AppHost::reloadCount() > back && AppHost::rootWindow() != nullptr && dev::currentSession().has_value() &&
                 dev::currentSession()->serverURL == _serverURL && dev::currentSession()->appLoaded;
        },
        [this, then = std::move(then)](bool returned) {
          until(loadingHidden, [this, then, returned](Seen loading) {
            if (!returned || !loading.ok) {
              record("dev loop: the app loads from the test's server again", false, loading.detail);
            }
            then(returned && loading.ok);
          });
        },
        60'000);
  }

  /** Whether the dev server launcher window is open. */
  static bool launcherWindowOpen() {
    for (const HWND window : processWindows()) {
      if (windowTitle(window).find(L"Dev Server") != std::wstring::npos) {
        return true;
      }
    }
    return false;
  }

  /**
   Ctrl+Shift+D while a reload downloads (the dev client let go of its handlers): the native server list opens, stays
   while the new runtime starts, and what it picks then loads, even though the new runtime's client has its reload
   handler (which reloads the client's own server).
   */
  void checkSwitchServerDuringReload(Done done) {
    const std::string other = "http://localhost" + _serverURL.substr(_serverURL.rfind(':'));
    const size_t reloads = AppHost::reloadCount();
    // As the dev client's reload does (its handlers go, then the runtime reloads), with Ctrl+Shift+D before the scripts
    // are back: a reload from cached scripts can be over within one poll.
    dev::ui::setSwitchServerHandler(std::nullopt);
    dev::DevSession::reload();
    const bool started = dev::ui::isReloading();
    dev::ui::switchServer();
    const bool listShown = dev::launcher::visible();
    waitFor(
        [reloads] { return AppHost::reloadCount() > reloads && AppHost::rootWindow() != nullptr && dev::errors::hasReloadHandler() && !dev::ui::isReloading(); },
        [this, done, other, started, listShown](bool reloaded) {
          const bool listKept = dev::launcher::visible() && launcherWindowOpen();
          const size_t picked = AppHost::reloadCount();
          const std::wstring url(winrt::to_hstring(other));
          until(
              [url](Uia& uia) -> Seen {
                auto field = uia.byId(L"DevServerURL");
                auto connect = uia.byName(L"Connect");
                if (field == nullptr || connect == nullptr) {
                  return {false, "no URL field or Connect button"};
                }
                return {Uia::setValue(*field, url) && Uia::invoke(*connect), "URL set and Connect invoked"};
              },
              [this, done, other, started, listShown, reloaded, listKept, picked](Seen connected) {
                waitFor(
                    [picked] { return AppHost::reloadCount() > picked && AppHost::rootWindow() != nullptr && dev::currentSession().has_value(); },
                    [this, done, other, started, listShown, reloaded, listKept, connected](bool loaded) {
                      const auto& session = dev::currentSession();
                      const std::string loadedFrom = session.has_value() ? session->serverURL : std::string("no session");
                      record("dev loop: a server picked from the list opened during a reload loads, after the new runtime started",
                             started && listShown && reloaded && listKept && connected.ok && loaded && loadedFrom == other,
                             std::string(listShown ? "list shown" : "no list") + (listKept ? ", kept through the reload, " : ", gone after the reload, ") +
                                 connected.detail + ", loaded from " + loadedFrom + ", picked " + other);
                      backToTestServer([done](bool) { done(); });
                    },
                    60'000);
              });
        },
        60'000);
  }

  /**
   The list a runtime opened (its client's, with its callbacks) when that runtime goes while it shows: it closes rather
   than stay with a Connect that does nothing. As an app's own reload with the dev client's list opened meanwhile.
   */
  void checkRuntimeLauncherEndsWithIt(Done done) {
    const size_t reloads = AppHost::reloadCount();
    auto opened = std::make_shared<int>(0);
    dev::DevSession::reload();
    dev::launcher::show([opened](const std::string&) { ++*opened; }, [] {}, true);
    const bool listShown = dev::launcher::visible();
    waitFor(
        [reloads] { return AppHost::reloadCount() > reloads && AppHost::rootWindow() != nullptr && !dev::ui::isReloading(); },
        [this, done, listShown](bool reloaded) {
          waitFor(
              [] { return !dev::launcher::visible() && !launcherWindowOpen(); },
              [this, done, listShown, reloaded](bool closed) {
                record("dev loop: a list the old runtime opened closes with it", listShown && reloaded && closed,
                       std::string(listShown ? "list shown" : "no list") + (reloaded ? ", reloaded" : ", no reload") +
                           (closed ? ", list closed" : (dev::launcher::visible() ? ", list still picking" : ", launcher window still open")));
                // The list from a later check opens fresh.
                if (dev::launcher::visible()) {
                  dev::launcher::hide();
                }
                until(loadingHidden, [done](Seen) { done(); });
              },
              5'000);
        },
        60'000);
  }

  /**
   The app's own reload (`Application.reloadRuntime`, not the dev client's): the old runtime's errors, its build error
   and its toast go with it.
   */
  void checkAppReloadClearsErrors(Done done) {
    // An error the old runtime reports while it is torn down (from a runtime teardown hook, which runs then) is dropped
    // there: not held, and no sheet drawn (into a launcher window made for it, as the app's window is detached then).
    // The hook stays registered (they all do): it reports only when the flag asks it to.
    auto reportAtTeardown = std::make_shared<bool>(false);
    auto shownAtTeardown = std::make_shared<std::string>();
    margelo::nitro::windows::addRuntimeTeardownHook([reportAtTeardown, shownAtTeardown] {
      if (std::exchange(*reportAtTeardown, false)) {
        dev::errors::show("Dev loop probe error while the old runtime is torn down", "Console Error");
        dev::errors::showBuildError("Dev loop probe build error while the old runtime is torn down", "Syntax Error");
        if (dev::errors::reportCount() > 0 || dev::errors::sheetVisible()) {
          *shownAtTeardown = format("%zu held, sheet %s", dev::errors::reportCount(), dev::errors::sheetVisible() ? "drawn" : "not drawn");
        }
      }
    });
    dev::errors::show("Dev loop probe error before the app's reload", "Console Error");
    dev::errors::showBuildError("Dev loop probe build error before the app's reload", "Syntax Error");
    dev::ui::showToast(L"Dev loop probe toast", "wifi.slash", nullptr);
    until(
        [](Uia& uia) -> Seen {
          auto sheet = uia.byId(L"DevErrorSheet");
          const bool toast = uia.byId(L"DevToast") != nullptr;
          return {sheet != nullptr && toast, std::string(sheet != nullptr ? "sheet \"" + Uia::name(*sheet) + "\"" : "no sheet") + (toast ? ", toast" : ", no toast")};
        },
        [this, done, reportAtTeardown, shownAtTeardown](Seen shown) {
          const size_t reloads = AppHost::reloadCount();
          *reportAtTeardown = true;
          dev::DevSession::reload();
          waitFor(
              [reloads] { return AppHost::reloadCount() > reloads && AppHost::rootWindow() != nullptr && !dev::ui::isReloading(); },
              [this, done, shown, reportAtTeardown, shownAtTeardown](bool reloaded) {
                const bool reported = !*reportAtTeardown;
                const std::string atTeardown = *shownAtTeardown;
                openDevTab([this, done, shown, reloaded, reported, atTeardown](Seen tab) {
                  runUia(
                      [](Uia& uia) -> Seen {
                        if (uia.roots.empty()) {
                          return {false, "no windows to look in"};
                        }
                        const bool sheet = uia.byId(L"DevErrorSheet") != nullptr;
                        const bool banner = uia.byId(L"DevErrorBanner") != nullptr;
                        const bool toast = uia.byId(L"DevToast") != nullptr;
                        return {!sheet && !banner && !toast, std::string(sheet ? "sheet shown" : "no sheet") + (banner ? ", banner shown" : ", no banner") +
                                                                 (toast ? ", toast shown" : ", no toast")};
                      },
                      [this, done, shown, reloaded, tab, reported, atTeardown](Seen after) {
                        record("dev loop: the app's own reload clears the old runtime's errors, build error and toast, and what it reports while it is torn down",
                               shown.ok && reloaded && reported && atTeardown.empty() && tab.ok && after.ok && !dev::errors::sheetVisible(),
                               "before: " + shown.detail + "; " +
                                   (!reported             ? std::string("the teardown hook did not run")
                                    : atTeardown.empty() ? std::string("an error and a build error reported during the teardown were dropped")
                                                         : "an error and a build error reported during the teardown were shown: " + atTeardown) +
                                   "; after: " + after.detail);
                        dev::errors::hide();
                        done();
                      });
                });
              },
              60'000);
        });
  }

  /** What has the keyboard focus in the app's window: "dev tools: <name>", "field: <placeholder>", a type, or "nothing". */
  static std::string focusSeen() {
    auto window = AppHost::rootWindow();
    const auto root = window == nullptr ? nullptr : window->native().host.XamlRoot();
    const auto focused = root == nullptr ? nullptr : winrt::Microsoft::UI::Xaml::Input::FocusManager::GetFocusedElement(root).try_as<winrt::Microsoft::UI::Xaml::DependencyObject>();
    if (focused == nullptr) {
      return "nothing";
    }
    namespace mux = winrt::Microsoft::UI::Xaml;
    for (mux::DependencyObject node = focused; node != nullptr; node = mux::Media::VisualTreeHelper::GetParent(node)) {
      if (auto element = node.try_as<mux::UIElement>(); element != nullptr && mux::Automation::AutomationProperties::GetName(element) == L"Dev tools") {
        auto name = mux::Automation::AutomationProperties::GetName(focused.as<mux::UIElement>());
        if (name.empty()) {
          if (auto button = focused.try_as<mux::Controls::ContentControl>()) {
            name = winrt::unbox_value_or<winrt::hstring>(button.Content(), L"");
          }
        }
        return "dev tools: " + winrt::to_string(name);
      }
    }
    if (auto box = focused.try_as<mux::Controls::TextBox>()) {
      return "field: " + winrt::to_string(box.PlaceholderText());
    }
    return winrt::to_string(winrt::get_class_name(focused));
  }

  /** Whether the probe sheet (the app's own sheet) shows. */
  static Seen probeSheetShown(Uia& uia) {
    if (uia.roots.empty()) {
      return {false, "no windows to look in"};
    }
    return uia.byName(L"Close probe sheet") != nullptr ? Seen{true, "app sheet shown"} : Seen{false, "app sheet not shown"};
  }

  /**
   The dev menu and the error sheet over a sheet of the app's: each takes the focus and keeps it (the app's sheet doesn't
   pull it back), Escape closes it and not the app's sheet, and the focus goes back to the app's field.
   */
  void checkDevToolsOverAppSheet(Done done) {
    openDevTab([this, done](Seen) {
      invoke(L"Open probe sheet", [this, done](Seen) {
        until(
            [](Uia& uia) -> Seen {
              auto shown = probeSheetShown(uia);
              auto field = uia.byName(L"Probe sheet field");
              if (!shown.ok || field == nullptr) {
                return {false, shown.detail + (field == nullptr ? ", no field" : "")};
              }
              return {Uia::focus(*field), "app sheet shown, field focused"};
            },
            [this, done](Seen opened) {
              waitFor([] { return focusSeen() == "field: Probe sheet field"; }, [this, done, opened](bool fieldFocused) {
                pressShortcut('D', false, [] { return dev::ui::menuVisible(); }, [this, done, opened, fieldFocused](bool menuShown) {
                  waitFor([] { return focusSeen().starts_with("dev tools: "); }, [this, done, opened, fieldFocused, menuShown](bool menuFocused) {
                    const std::string inMenu = focusSeen();
                    // Stays there: the app's sheet does not pull it back.
                    AppHost::after(500, [this, done, opened, fieldFocused, menuShown, menuFocused, inMenu] {
                      const std::string kept = focusSeen();
                      const HWND target = site();
                      if (target != nullptr) {
                        postKey(target, VK_ESCAPE);
                      }
                      waitFor([] { return !dev::ui::menuVisible(); }, [this, done, opened, fieldFocused, menuShown, menuFocused, inMenu, kept](bool closed) {
                        waitFor([] { return focusSeen() == "field: Probe sheet field"; }, [this, done, opened, fieldFocused, menuShown, menuFocused, inMenu, kept, closed](bool back) {
                          runUia(probeSheetShown, [this, done, opened, fieldFocused, menuShown, menuFocused, inMenu, kept, closed, back](Seen sheet) {
                            record("dev menu: over an app sheet it takes and keeps the focus, Escape closes it only, and the focus goes back",
                                   opened.ok && fieldFocused && menuShown && menuFocused && kept.starts_with("dev tools: ") && closed && sheet.ok && back,
                                   opened.detail + ", menu focus \"" + inMenu + "\", after 500 ms \"" + kept + "\", " +
                                       (closed ? "menu closed by Escape" : "menu still open") + ", " + sheet.detail + ", focus then \"" + focusSeen() + "\"");
                            checkErrorSheetOverAppSheet(done);
                          });
                        });
                      });
                    });
                  });
                });
              });
            });
      });
    });
  }

  /**
   Two console errors in one turn, logged from the app's sheet with its field focused: the second draws the error sheet
   again before the first one's first layout, and the sheet still takes the focus (Escape dismisses it, not the app's).
   A regression check: over the app's window the sheet takes the focus at once, before its first layout, so this passes
   without the focus the sheet asks for again at a redraw. That is for a sheet drawn into a launcher window made in the
   same call, which happened only while a runtime was torn down, where errors are now dropped.
   */
  void checkTwoErrorsOverAppSheet(Done done) {
    until(
        [](Uia& uia) -> Seen {
          auto field = uia.byName(L"Probe sheet field");
          return field == nullptr ? Seen{false, "no field"} : Seen{Uia::focus(*field), "field focused"};
        },
        [this, done](Seen fieldFocused) {
          waitFor([] { return focusSeen() == "field: Probe sheet field"; }, [this, done, fieldFocused](bool inField) {
            const size_t before = dev::errors::reportCount();
            invoke(L"Log two probe errors", [this, done, fieldFocused, inField, before](Seen) {
              waitFor([before] { return dev::errors::reportCount() >= before + 2 && dev::errors::sheetVisible(); }, [this, done, fieldFocused, inField, before](bool shown) {
                const size_t logged = dev::errors::reportCount() - before;
                waitFor([] { return focusSeen().starts_with("dev tools: "); }, [this, done, fieldFocused, inField, shown, logged](bool sheetFocused) {
                  const std::string inSheet = focusSeen();
                  const HWND target = site();
                  if (target != nullptr) {
                    postKey(target, VK_ESCAPE);
                  }
                  waitFor([] { return !dev::errors::sheetVisible(); }, [this, done, fieldFocused, inField, shown, logged, sheetFocused, inSheet](bool closed) {
                    runUia(probeSheetShown, [this, done, fieldFocused, inField, shown, logged, sheetFocused, inSheet, closed](Seen sheet) {
                      record("errors: two console errors in one turn over an app sheet: the error sheet takes the focus, and Escape dismisses it only",
                             fieldFocused.ok && inField && shown && logged == 2 && sheetFocused && closed && sheet.ok,
                             fieldFocused.detail + ", " + std::to_string(logged) + " errors logged, " + (shown ? "sheet shown" : "no sheet") + ", focus \"" + inSheet +
                                 "\", " + (closed ? "dismissed by Escape" : "still shown") + ", " + sheet.detail +
                                 " (a regression check: over the app's window the sheet takes the focus at once)");
                      dev::errors::hide();
                      invoke(L"Close probe sheet", [this, done](Seen) {
                        until([](Uia& uia) -> Seen {
                          auto shown = probeSheetShown(uia);
                          return {!shown.ok && !uia.roots.empty(), shown.detail};
                        }, [done](Seen) { done(); });
                      });
                    });
                  });
                });
              });
            });
          });
        });
  }

  void checkErrorSheetOverAppSheet(Done done) {
    dev::errors::show("Dev loop probe error over an app sheet", "Console Error");
    waitFor([] { return focusSeen().starts_with("dev tools: "); }, [this, done](bool sheetFocused) {
      const std::string inSheet = focusSeen();
      AppHost::after(500, [this, done, sheetFocused, inSheet] {
        const std::string kept = focusSeen();
        const HWND target = site();
        if (target != nullptr) {
          postKey(target, VK_ESCAPE);
        }
        waitFor([] { return !dev::errors::sheetVisible(); }, [this, done, sheetFocused, inSheet, kept](bool closed) {
          waitFor([] { return focusSeen() == "field: Probe sheet field"; }, [this, done, sheetFocused, inSheet, kept, closed](bool back) {
            runUia(probeSheetShown, [this, done, sheetFocused, inSheet, kept, closed, back](Seen sheet) {
              record("errors: over an app sheet the error sheet takes and keeps the focus, Escape dismisses it only, and the focus goes back",
                     sheetFocused && kept.starts_with("dev tools: ") && closed && sheet.ok && back,
                     "sheet focus \"" + inSheet + "\", after 500 ms \"" + kept + "\", " + (closed ? "dismissed by Escape" : "still shown") + ", " + sheet.detail +
                         ", focus then \"" + focusSeen() + "\"");
              dev::errors::hide();
              checkTwoErrorsOverAppSheet(done);
            });
          });
        });
      });
    });
  }

  void checkReloadKeepsChosenServer(Done done) {
    const std::string port = _serverURL.substr(_serverURL.rfind(':'));
    const std::string other = "http://localhost" + port;
    const size_t reloads = AppHost::reloadCount();
    const uint64_t superseded = dev::httpStats().superseded;
    dev::pendingServer() = other;
    // The chosen server's load starts, then a reload comes before its scripts are here.
    dev::DevSession::reload();
    dev::DevSession::reload();
    waitFor(
        [reloads] { return AppHost::reloadCount() > reloads && AppHost::rootWindow() != nullptr && dev::currentSession().has_value(); },
        [this, done, other, reloads, superseded](bool reloaded) {
          const auto& session = dev::currentSession();
          const std::string loadedFrom = session.has_value() ? session->serverURL : std::string("no session");
          const uint64_t ended = dev::httpStats().superseded - superseded;
          record("dev loop: a reload while a chosen server downloads loads that server, and ends the superseded download",
                 reloaded && loadedFrom == other && ended == 1,
                 format("reloads %zu -> %zu, superseded downloads ended %llu, ", reloads, AppHost::reloadCount(), static_cast<unsigned long long>(ended)) +
                     "loaded from " + loadedFrom + ", chosen " + other);
          // Back to the test's server for the checks after this one.
          backToTestServer([done](bool) { done(); });
        },
        60'000);
  }

  void checkDisconnect(Done done) {
    const size_t reloads = AppHost::reloadCount();
    request("stop-server", [this, done, reloads](bool acknowledged) {
      until(
          [](Uia& uia) -> Seen {
            auto toast = uia.byId(L"DevToast");
            const std::string text = toast == nullptr ? std::string() : Uia::name(*toast);
            return {text == "Bundler disconnected", "toast \"" + text + "\""};
          },
          [this, done, reloads, acknowledged](Seen toast) {
            record("dev loop: a toast says when the dev server stops", acknowledged && toast.ok, toast.detail);
            request("start-server", [this, done, reloads](bool acknowledged) {
              until(
                  [](Uia& uia) { return reconnected(uia); },
                  [this, done, reloads, acknowledged](Seen back) {
                    record("dev loop: the app reconnects to the restarted dev server and keeps running while its code is the same",
                           acknowledged && back.ok && AppHost::reloadCount() == reloads,
                           format("reloads %zu -> %zu, ", reloads, AppHost::reloadCount()) + back.detail);
                    checkEditWhileDisconnected(done);
                  },
                  60'000);
            });
          });
    });
  }

  static Seen reconnected(Uia& uia) {
    auto loading = loadingHidden(uia);
    const bool toastGone = !uia.roots.empty() && uia.byId(L"DevToast") == nullptr;
    return {toastGone && loading.ok, std::string(toastGone ? "toast gone" : "toast still shown") + ", " + loading.detail};
  }

  void checkEditWhileDisconnected(Done done) {
    const size_t reloads = AppHost::reloadCount();
    request("stop-server", [this, done, reloads](bool stopped) {
      request("edit-probe v1", [this, done, reloads, stopped](bool edited) {
        request("start-server", [this, done, reloads, stopped, edited](bool started) {
          waitFor(
              [reloads] { return AppHost::reloadCount() > reloads && AppHost::rootWindow() != nullptr; },
              [this, done, reloads, stopped, edited, started](bool reloaded) {
                until([](Uia& uia) { return reconnected(uia); }, [this, done, reloads, stopped, edited, started, reloaded](Seen back) {
                  record("dev loop: the app reloads from the restarted dev server when its code changed meanwhile",
                         stopped && edited && started && reloaded && back.ok && dev::currentSession().has_value() &&
                             dev::currentSession()->serverURL == _serverURL,
                         format("reloads %zu -> %zu, ", reloads, AppHost::reloadCount()) + back.detail);
                  done();
                });
              },
              60'000);
        });
      });
    });
  }

  void checkNothingSaved(Done done) {
    // -NitroUITestRun YES: no saved bundle and no remembered server for the test's server.
    const auto saved = dev::savedBundleDirectory(_serverURL);
    std::string remembered;
    {
      std::ifstream in(dev::rememberedServerFile(), std::ios::binary);
      std::getline(in, remembered);
    }
    std::error_code error;
    const bool passed = !std::filesystem::exists(saved, error) && remembered != _serverURL;
    record("dev loop: a test run saves no bundle and does not remember its server", passed,
           std::string(std::filesystem::exists(saved, error) ? "a saved bundle exists" : "no saved bundle") + ", remembered server " +
               (remembered == _serverURL ? "is the test's" : "is not the test's"));
    done();
  }

  // ----------------------------------------------------------------------------------------------- launcher mode
  /**
   What the launcher takes as a server address: a server, not a page or another host behind a user name, and nothing a
   URL parser would read as another address. The same table as `run`'s (parseServerURL in nitro-ui-windows'
   test/start.test.ts): an address without a scheme is http in both.
   */
  void checkServerAddresses(Done done) {
    const std::vector<std::pair<std::string, std::optional<std::string>>> cases = {
        {"127.0.0.1:8081/", "http://127.0.0.1:8081"},
        {"localhost:8081", "http://localhost:8081"},
        {"HTTP://localhost:8081", "http://localhost:8081"},
        {"https://dev.example:8443/app/", "https://dev.example:8443/app"},
        {"http://127.0.0.1:8081", "http://127.0.0.1:8081"},
        {" http://127.0.0.1:8081\t", "http://127.0.0.1:8081"},
        {"http://[::1]:8081", "http://[::1]:8081"},
        {"http://127.0.0.1:8081@other.example", std::nullopt},
        {"http://user@127.0.0.1:8081", std::nullopt},
        {"http://user:secret@127.0.0.1:8081", std::nullopt},
        {"http://@127.0.0.1:8081", std::nullopt},
        {"http://127.0.0.1:8081/?platform=ios", std::nullopt},
        {"http://127.0.0.1:8081/?x", std::nullopt},
        {"http://127.0.0.1:8081?", std::nullopt},
        {"http://127.0.0.1:8081#top", std::nullopt},
        {"http://127.0.0.1:8081/#", std::nullopt},
        {"ftp://127.0.0.1:8081", std::nullopt},
        {"http:///app", std::nullopt},
        {"http:////127.0.0.1:8081", std::nullopt},
        {"http:\\\\127.0.0.1:8081", std::nullopt},
        {"http://127.0.0.1\\app", std::nullopt},
        {"http:/127.0.0.1:8081", std::nullopt},
        {"http:127.0.0.1:8081", std::nullopt},
        {"http://h:008081", std::nullopt},
        {"http://127.0.0.1:99999", std::nullopt},
        {"http://127.0.0.1:", std::nullopt},
        {"http://127.0.\t0.1:8081", std::nullopt},
        {"http://127.0.0.1:80\t81", std::nullopt},
        {"http://127.0.0.1:8081/a b", std::nullopt},
        {"8081", std::nullopt},
        {"http://127.1:8081", std::nullopt},
        {"http://0x7f.0.0.1:8081", std::nullopt},
        {"http://010.0.0.1:8081", std::nullopt},
        {"http://a<b", std::nullopt},
        {"http://dev.example", "http://dev.example"},
        {"http://127.0.0.1:8081/a@b/", "http://127.0.0.1:8081/a%40b"},
        {"http://[::1]:8081/@x", "http://[::1]:8081/%40x"},
        {"http://127.0.0.1:8081/a%40b", "http://127.0.0.1:8081/a%40b"},
        {"http://admin:1234/Kq7zXv9w@host:7000", "http://admin:1234/Kq7zXv9w%40host:7000"},
    };
    std::string wrong;
    for (const auto& [input, expected] : cases) {
      const auto got = dev::serverURL(input);
      if (got != expected) {
        wrong += (wrong.empty() ? "" : "; ") + input + " -> " + got.value_or("refused") + " (expected " + expected.value_or("refused") + ")";
      }
    }
    record("launcher: server addresses with a user name, a query, a fragment, a backslash, a space or a bad port are refused, and [::1], a path, a trailing slash and no scheme are taken",
           wrong.empty(),
           wrong.empty() ? format("%zu addresses as expected", cases.size()) : wrong);
    done();
  }

  /**
   A server whose build error has a number for its title and null for its message: the load ends with the build error
   (default title, a message saying there was none), not a loading indicator that stays.
   */
  void checkMalformedBuildError(Done done) {
    if (_stubURL.empty()) {
      record("launcher: a malformed build error from the server ends the load", false, "no stub server");
      done();
      return;
    }
    dev::loadFrom(_stubURL);
    // The stub answers app.js after 2 s: the loading indicator shows meanwhile, over the app still running.
    until(
        [](Uia& uia) -> Seen {
          auto loading = uia.byId(L"DevLoading");
          const std::string name = loading == nullptr ? std::string() : Uia::name(*loading);
          return {name == "Loading bundle", "loading indicator \"" + name + "\""};
        },
        [this, done](Seen loading) {
          record("dev loop: the loading indicator shows while a bundle downloads", loading.ok, loading.detail);
          checkMalformedBuildErrorShown(std::move(done));
        },
        5'000);
  }

  void checkMalformedBuildErrorShown(Done done) {
    until(
        [](Uia& uia) -> Seen {
          auto sheet = uia.byId(L"DevErrorSheet");
          auto message = uia.byId(L"DevErrorMessage");
          const std::string title = sheet == nullptr ? std::string() : Uia::name(*sheet);
          const std::string text = message == nullptr ? std::string() : uia.names(*message);
          return {title == "Build Error" && text.find("gave no message") != std::string::npos, "title \"" + title + "\", message \"" + text + "\""};
        },
        [this, done](Seen sheet) {
          record("launcher: a malformed build error from the server ends the load with the build error", sheet.ok && !dev::ui::isReloading(),
                 sheet.detail + (dev::ui::isReloading() ? ", still loading" : ", not loading"));
          // The stub has no /symbolicate: a console error's sheet says the stack could not be resolved, rather than
          // resolving it forever.
          dev::errors::hideBuildError();
          dev::errors::show("Dev loop probe error the stub cannot symbolicate\n    at probe (nitro:///probe.js:1:1)", "Console Error");
          until(
              [](Uia& uia) -> Seen {
                const bool resolving = uia.byName(L"Resolving the stack…") != nullptr;
                auto status = uia.byId(L"DevErrorStackStatus");
                const std::string text = status == nullptr ? std::string() : Uia::name(*status);
                return {!resolving && text.find("Could not resolve the stack") != std::string::npos,
                        std::string(resolving ? "still resolving" : "not resolving") + ", status \"" + text + "\""};
              },
              [this, done](Seen stack) {
                record("errors: a stack the dev server cannot symbolicate says so", stack.ok, stack.detail);
                done();
              });
        });
  }


  /**
   A load whose download gets no worker thread (none can start): the load ends with the error in the launcher, the
   loading indicator goes, and no load stays in flight.
   */
  void checkDownloadWithoutWorker(Done done) {
    const uint64_t loads = dev::loadsStarted();
    dev::refuseWorkersForTest(true);
    dev::loadFrom(_serverURL);
    dev::refuseWorkersForTest(false);
    until(
        [](Uia& uia) -> Seen {
          auto error = uia.byId(L"DevLauncherError");
          const bool loading = uia.byId(L"DevLoading") != nullptr;
          const std::string text = error == nullptr ? std::string() : Uia::name(*error);
          return {text.find("the download could not start") != std::string::npos && !loading,
                  "error \"" + text + "\"" + (loading ? ", loading indicator shown" : "")};
        },
        [this, done, loads](Seen seen) {
          // The dev loader's state is the UI thread's: read here, not on the UI Automation thread.
          waitFor([] { return !dev::loadInFlight(); }, [this, done, loads, seen](bool settled) {
            record("launcher: a download whose thread cannot start ends the load with the error, and no loading indicator stays",
                   seen.ok && settled && dev::loadsStarted() == loads + 1,
                   seen.detail + (settled ? "" : ", a load in flight") + ", " + std::to_string(dev::loadsStarted() - loads) + " load started");
            done();
          });
        });
  }

  void checkLauncherError(Done done) {
    until(
        [](Uia& uia) -> Seen {
          auto error = uia.byId(L"DevLauncherError");
          auto field = uia.byId(L"DevServerURL");
          const std::string text = error == nullptr ? std::string() : Uia::name(*error);
          return {error != nullptr && field != nullptr && text.find("Could not connect") != std::string::npos, "error \"" + text + "\""};
        },
        [this, done](Seen seen) {
          bool launcherWindow = false;
          for (const HWND window : processWindows()) {
            launcherWindow = launcherWindow || windowTitle(window).find(L"Dev Server") != std::wstring::npos;
          }
          record("launcher: an unreachable dev server shows the launcher with the error", seen.ok && launcherWindow && AppHost::rootWindow() == nullptr,
                 seen.detail + (launcherWindow ? ", in the launcher window" : ", no launcher window"));
          done();
        },
        60'000);
  }

  /**
   While the server list shows, what changes around the text box (an error, a warning the app logged, the dev client
   asking for the list again after each failed reconnect) keeps what was typed and the focus, and does not activate the
   window again.
   */
  void checkLauncherKeepsTyping(Done done) {
    static const std::wstring typed = L"http://127.0.0.1:9/typed-here";
    until(
        [](Uia& uia) -> Seen {
          auto field = uia.byId(L"DevServerURL");
          if (field == nullptr) {
            return {false, "no URL field"};
          }
          const bool set = Uia::setValue(*field, typed);
          const bool focused = Uia::focus(*field);
          return {set, std::string(set ? "typed" : "the URL field takes no value") + (focused ? ", focused" : ", not focused")};
        },
        [this, done](Seen typedSeen) {
          waitFor(
              [] {
                const auto probe = dev::ui::launcherProbe();
                return probe.fieldText == typed && probe.fieldFocused;
              },
              [this, done, typedSeen](bool ready) {
                const auto before = dev::ui::launcherProbe();
                // As the app (a warning, which hides the loading indicator) and the dev client (the list again, then a
                // failed load's error) do.
                dev::errors::show("Dev loop probe warning", "Warning");
                dev::launcher::show([](const std::string& url) { dev::loadFrom(url); }, nullptr, false);
                dev::launcher::showWithError(L"Dev loop probe: still not connected", "http://127.0.0.1:9",
                                             [](const std::string& url) { dev::loadFrom(url); });
                until(
                    [](Uia& uia) -> Seen {
                      auto error = uia.byId(L"DevLauncherError");
                      const std::string text = error == nullptr ? std::string() : Uia::name(*error);
                      return {text == "Dev loop probe: still not connected", "error \"" + text + "\""};
                    },
                    [this, done, typedSeen, ready, before](Seen error) {
                      const auto after = dev::ui::launcherProbe();
                      record("launcher: an error or a warning while the list shows keeps the typed text and the focus, and does not activate it again",
                             typedSeen.ok && ready && error.ok && after.fieldText == typed && after.fieldFocused && after.activations == before.activations,
                             typedSeen.detail + ", " + error.detail + ", text \"" + winrt::to_string(after.fieldText) + "\"" +
                                 (after.fieldFocused ? ", focused" : ", not focused") +
                                 format(", activations %llu -> %llu", static_cast<unsigned long long>(before.activations),
                                        static_cast<unsigned long long>(after.activations)));
                      done();
                    });
              },
              5'000);
        });
  }

  /**
   An address with a user name and password, typed and connected to: the launcher refuses it and its error names it
   without them, as `run` does (the same table as redactServerURL's in nitro-ui-windows' test/start.test.ts). What the
   address box gets for an address refused at launch is checked through the same function.
   */
  void checkLauncherHidesUserInfo(Done done) {
    const std::vector<std::tuple<std::string, std::string, std::string>> cases = {
        {"http://user:secret@127.0.0.1:7000", "http://***@127.0.0.1:7000", "http://127.0.0.1:7000"},
        {"user:secret@127.0.0.1:7000/app", "***@127.0.0.1:7000/app", "127.0.0.1:7000/app"},
        {"https://a@b@127.0.0.1", "https://***@127.0.0.1", "https://127.0.0.1"},
        {"http://user:se/cret@127.0.0.1", "http://***@127.0.0.1", "http://127.0.0.1"},
        {"user:pass://word@127.0.0.1:8081", "***@127.0.0.1:8081", "127.0.0.1:8081"},
        {"user:p@ss@host:1", "***@host:1", "host:1"},
        {"//user:pw@host", "//***@host", "//host"},
        {"user:pw@host:8081", "***@host:8081", "host:8081"},
        {"http://127.0.0.1:7000/", "http://127.0.0.1:7000/", "http://127.0.0.1:7000/"},
        {"http://127.0.0.1:99999/@x", "http://127.0.0.1:99999/***", "http://127.0.0.1:99999"},
        {"http://[::1]:8081/a@b", "http://[::1]:8081/***", "http://[::1]:8081"},
        {"http://admin:1234#Kq7zXv9w@127.0.0.1:7000", "http://admin:1234#***", "http://admin:1234"},
        {"http://admin:12?Kq7zXv9w@127.0.0.1:7000", "http://admin:12?***", "http://admin:12"},
        {"http://admin:12345#Kq7zXv9w@127.0.0.1:7000", "http://admin:12345#***", "http://admin:12345"},
        {"http://admin:123456#Kq7zXv9w@127.0.0.1:7000", "http://***@127.0.0.1:7000", "http://127.0.0.1:7000"},
        {"admin://Kq7zXv9w/x@127.0.0.1:7000", "***@127.0.0.1:7000", "127.0.0.1:7000"},
        {"HTTPS://user:secret@127.0.0.1:7000", "HTTPS://***@127.0.0.1:7000", "HTTPS://127.0.0.1:7000"},
        {"ftp://user:secret@127.0.0.1:7000", "***@127.0.0.1:7000", "127.0.0.1:7000"},
        // A %40 counts as an @: serverURL stores an @ in the path as one, and the path may be a password.
        {"http://admin:1234/Kq7zXv9w%40host:7000", "http://admin:1234/***", "http://admin:1234"},
        {"http://127.0.0.1:8081/a%40b", "http://127.0.0.1:8081/***", "http://127.0.0.1:8081"},
        {"http://user:secret%40127.0.0.1:7000", "http://***%40127.0.0.1:7000", "http://127.0.0.1:7000"},
    };
    std::string wrong;
    for (const auto& [input, redacted, bare] : cases) {
      const std::string gotRedacted = dev::redactedServerURL(input);
      const std::string gotBare = dev::serverURLWithoutUserInfo(input);
      if (gotRedacted != redacted || gotBare != bare) {
        wrong += (wrong.empty() ? "" : "; ") + input + " -> " + gotRedacted + " / " + gotBare;
      }
    }
    // Accepted addresses with an @ in the path, as the status and the dev menu name them once stored (serverURL).
    const std::vector<std::pair<std::string, std::string>> stored = {
        {"http://admin:1234/Kq7zXv9w@host:7000", "http://admin:1234/***"},
        {"http://127.0.0.1:8081/a@b/", "http://127.0.0.1:8081/***"},
    };
    for (const auto& [typed, shown] : stored) {
      const auto url = dev::serverURL(typed);
      const std::string got = url.has_value() ? dev::redactedServerURL(*url) : std::string("refused");
      if (got != shown) {
        wrong += (wrong.empty() ? "" : "; ") + typed + " stored, shown as " + got;
      }
    }
    static const std::wstring typed = L"http://someone:Kq7zXv9w@127.0.0.1:1";
    until(
        [](Uia& uia) -> Seen {
          auto field = uia.byId(L"DevServerURL");
          auto connect = uia.byName(L"Connect");
          if (field == nullptr || connect == nullptr) {
            return {false, "no URL field or Connect button"};
          }
          const bool set = Uia::setValue(*field, typed);
          return {set && Uia::invoke(*connect), set ? "typed and Connect invoked" : "the URL field takes no value"};
        },
        [this, done, wrong, count = cases.size() + stored.size()](Seen typedSeen) {
          until(
              [](Uia& uia) -> Seen {
                auto error = uia.byId(L"DevLauncherError");
                const std::string text = error == nullptr ? std::string() : Uia::name(*error);
                return {text.find("is not a server address") != std::string::npos, text};
              },
              [this, done, wrong, count, typedSeen](Seen error) {
                const std::string password = "Kq7zXv9w";
                std::string leaked;
                for (size_t start = 0; start + 3 <= password.size(); ++start) {
                  if (error.detail.find(password.substr(start, 3)) != std::string::npos) {
                    leaked += " " + password.substr(start, 3);
                  }
                }
                const bool user = error.detail.find("someone") != std::string::npos;
                const bool named = error.detail.find("http://***@127.0.0.1:1 ") != std::string::npos;
                // The error the launcher holds is the one UI Automation read. (The box keeps what was typed, as it
                // does for any refused address: the user's own input. For an address refused at launch it gets
                // serverURLWithoutUserInfo, checked above.)
                const bool same = winrt::to_string(dev::ui::launcherProbe().errorText) == error.detail;
                record("launcher: a typed address with a user name and password is refused with an error that shows neither, and the address box for an address refused at launch holds neither",
                       wrong.empty() && typedSeen.ok && error.ok && leaked.empty() && !user && named && same,
                       (wrong.empty() ? format("%zu addresses as expected", count) : wrong) + "; " + typedSeen.detail + "; error \"" +
                           (leaked.empty() && !user ? error.detail : std::string("(not shown: it holds the user info)")) + "\"" +
                           (leaked.empty() ? "" : ", pieces of the password:" + leaked) + (user ? ", the user name" : "") +
                           (same ? "" : ", not the error the launcher holds"));
                done();
              },
              15'000);
        });
  }

  void checkLauncherConnect(Done done) {
    const std::wstring url(winrt::to_hstring(_serverURL));
    until(
        [url](Uia& uia) -> Seen {
          auto field = uia.byId(L"DevServerURL");
          auto connect = uia.byName(L"Connect");
          if (field == nullptr || connect == nullptr) {
            return {false, "no URL field or Connect button"};
          }
          const bool typed = Uia::setValue(*field, url);
          return {typed && Uia::invoke(*connect), typed ? "URL set and Connect invoked" : "the URL field takes no value"};
        },
        [this, done](Seen typed) {
          waitFor([] { return AppHost::rootWindow() != nullptr; }, [this, done, typed](bool shown) {
            until(
                [](Uia&) -> Seen {
                  for (const HWND window : processWindows()) {
                    if (windowTitle(window).find(L"Dev Server") != std::wstring::npos) {
                      return {false, "launcher window still open"};
                    }
                  }
                  return {true, "launcher window closed"};
                },
                [this, done, typed, shown](Seen closed) {
                  const auto& session = dev::currentSession();
                  record("launcher: a URL typed through UI Automation connects and the app loads",
                         typed.ok && shown && closed.ok && session.has_value() && session->serverURL == _serverURL && session->appLoaded,
                         typed.detail + ", " + closed.detail + (shown ? ", app window shown" : ", no app window"));
                  done();
                });
          }, 60'000);
        });
  }

  const Mode _mode;
  std::wstring _directory;
  std::string _serverURL;
  /** The script's stub server: a dev client that does nothing, and app.js answering a build error with wrong field types. */
  std::string _stubURL;
  std::vector<Step> _steps;
  /** The names of the checks this mode records (DEV_TEST_PLAN). */
  std::vector<std::string> _plan;
  size_t _next = 0;
  int _passed = 0;
  int _failed = 0;
  int _requests = 0;
  size_t _reloads = 0;
  bool _finished = false;
};

const bool registered = [] {
  const auto mode = env(L"NITRO_WINDOWS_DEV_TEST");
  if (mode != L"app" && mode != L"launcher" && mode != L"cli") {
    return false;
  }
  // Lives until the process exits: the teardown hook runs after everything else is gone.
  static DevLoopTest test(mode == L"launcher" ? Mode::Launcher : mode == L"cli" ? Mode::Cli : Mode::App);
  if (mode == L"launcher") {
    AppHost::onStarted([] { test.start(); });
  } else {
    AppHost::onLaunched([] { test.start(); });
  }
  return true;
}();

} // namespace

#endif
