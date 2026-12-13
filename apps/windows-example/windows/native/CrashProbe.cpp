// `NITRO_WINDOWS_CRASH_PROBE=<kind>`, for scripts/crashReportTest.ts: once the app launched, it does one thing the
// example's crash report (CrashReport.cpp; opt-in: NITRO_WINDOWS_CRASH_REPORT, or a self-test) reports when it is on,
// and leaves alone when it is off. Without the variable, nothing here runs.
//   state    prints whether a C++/WinRT to_hresult handler is installed, and exits with 0;
//   fault    writes through a null pointer in a DispatcherQueue task;
//   escape   throws out of a DispatcherQueue task (the queue ends the process with a stowed exception);
//   caught   calls the app's own WinRT object from a DispatcherQueue task, which throws, and catches the error: the app
//            goes on, prints what it caught and exits with 0;
//   xaml     throws out of a XAML Rendering handler (Application.UnhandledException, then the stowed exception);
//   handled  the same, with an Application.UnhandledException handler of the app's that marks it handled: the app goes
//            on, prints that it handled it and exits with 0.
//   chain    as caught, with a C++/WinRT to_hresult handler the app installs from a static initializer (as WIL does),
//            before the report's: the report must call it, and the app prints how many times it ran.

#include <NitroWindows/AppHost.hpp>
#include <winrt/Microsoft.UI.Dispatching.h>
#include <winrt/Microsoft.UI.Xaml.h>
#include <winrt/Microsoft.UI.Xaml.Media.h>
#include <winrt/Windows.Foundation.h>

#include <atomic>
#include <cstdio>
#include <stdexcept>
#include <string>

namespace {

using margelo::nitro::windows::AppHost;

std::wstring probeKind() {
  wchar_t buffer[64]{};
  const DWORD length = GetEnvironmentVariableW(L"NITRO_WINDOWS_CRASH_PROBE", buffer, 64);
  return length > 0 && length < 64 ? std::wstring(buffer, length) : std::wstring();
}

void say(const char* text) {
  std::printf("NITRO_CRASH_PROBE %s\n", text);
  std::fflush(stdout);
}

/** The app's own WinRT object, whose method throws. */
struct Thrower : winrt::implements<Thrower, winrt::Windows::Foundation::IStringable> {
  winrt::hstring ToString() {
    throw winrt::hresult_invalid_argument(L"thrown by the app's own object");
  }
};

std::atomic<int> appHandlerRuns{0};

/** The app's own to_hresult handler: counts, then converts as C++/WinRT does for its own errors. */
int32_t __stdcall appToHresult(void*) noexcept {
  ++appHandlerRuns;
  try {
    throw;
  } catch (const winrt::hresult_error& error) {
    return error.to_abi();
  } catch (...) {
    return E_FAIL;
  }
}

/** In a task of the UI thread's DispatcherQueue, outside any of the host's try blocks. */
void inTask(winrt::Microsoft::UI::Dispatching::DispatcherQueueHandler handler) {
  winrt::Microsoft::UI::Dispatching::DispatcherQueue::GetForCurrentThread().TryEnqueue(handler);
}

void run(const std::wstring& kind) {
  if (kind == L"state") {
    say(winrt_to_hresult_handler != nullptr ? "to_hresult handler set" : "to_hresult handler none");
    AppHost::exit(0);
  } else if (kind == L"fault") {
    say("fault next");
    inTask([] {
      volatile int* nowhere = nullptr;
      *nowhere = 1;
    });
  } else if (kind == L"escape") {
    say("escape next");
    inTask([] { throw std::runtime_error("thrown out of a DispatcherQueue task"); });
  } else if (kind == L"caught" || kind == L"chain") {
    inTask([kind] {
      const auto object = winrt::make<Thrower>();
      try {
        object.ToString();
        say("caught: nothing was thrown");
      } catch (const winrt::hresult_error& error) {
        say(("caught: " + winrt::to_string(error.message())).c_str());
      }
      if (kind == L"chain") {
        say(("chain: the app's to_hresult handler ran " + std::to_string(appHandlerRuns.load()) + " times").c_str());
      }
      AppHost::exit(0);
    });
  } else if (kind == L"xaml" || kind == L"handled") {
    if (kind == L"handled") {
      winrt::Microsoft::UI::Xaml::Application::Current().UnhandledException([](auto&&, winrt::Microsoft::UI::Xaml::UnhandledExceptionEventArgs const& args) {
        args.Handled(true);
        say(("handled: " + winrt::to_string(args.Message())).c_str());
        AppHost::exit(0);
      });
    }
    say("xaml next");
    static winrt::event_token token;
    token = winrt::Microsoft::UI::Xaml::Media::CompositionTarget::Rendering([](auto&&, auto&&) {
      winrt::Microsoft::UI::Xaml::Media::CompositionTarget::Rendering(token);
      throw std::runtime_error("thrown out of a XAML Rendering handler");
    });
  } else {
    say("unknown kind");
    AppHost::exit(1);
  }
}

const bool registered = [] {
  const std::wstring kind = probeKind();
  if (kind.empty()) {
    return false;
  }
  if (kind == L"chain") {
    winrt_to_hresult_handler = appToHresult;
  }
  AppHost::onLaunched([kind] { AppHost::after(300, [kind] { run(kind); }); });
  return true;
}();

} // namespace
