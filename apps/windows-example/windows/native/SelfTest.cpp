// In-process self-test of the Windows example, compiled into the app from windows/native.
//
// NITRO_WINDOWS_SELF_TEST=1 runs it after launch: it checks the JS probe (src/selfTestProbe.ts), the layout against
// Starlight, a tap (a XAML hit test at the button's centre must reach the button, then the tap runs through the same
// call a pointer release inside the view makes) and a UI Automation Invoke, an appearance change, an emulated display
// scale change, a resize, the Gallery tab (selected through UI Automation: an SVG image, a Liquid Glass card, and
// Linking refusing file: and shell: URLs), Linking opening a test URL scheme, and finally the teardown. It sends no
// desktop input: UIA calls go to the app's own automation peers. Every "after X, expect Y" check polls for Y (up to 5 s)
// instead of sleeping.
//
// Prints `SELF_TEST_RESULT:` and a JSON report (also written to NITRO_WINDOWS_SELF_TEST_OUTPUT when set), then exits
// 0 when every check passed and 2 otherwise. NITRO_WINDOWS_SELF_TEST_SCREENSHOTS=<directory> saves light and dark
// screenshots rendered in-process.
#include "NativeElement.hpp"
#include "NativeWindow.hpp"
#include <NitroLinks/HybridLinking.hpp>
#include <NitroModules/WindowsUIThread.hpp>
#include <NitroUIRenderer/HybridWindow.hpp>
#include <NitroUIRenderer/WinView.hpp>
#include <NitroUIRuntimeWindows/JSRuntime.hpp>
#include <NitroWindows/AppHost.hpp>
#include <UIAutomation.h>
#include <shellapi.h>
#include <tlhelp32.h>

// The link launch check registers a test URL scheme under HKCU.
#pragma comment(lib, "advapi32")

#include <algorithm>
#include <cmath>
#include <cstdio>
#include <filesystem>
#include <fstream>
#include <functional>
#include <memory>
#include <optional>
#include <sstream>
#include <string>
#include <thread>
#include <vector>

namespace {

using margelo::nitro::renderer::Frame;
using margelo::nitro::renderer::HybridWindow;
using margelo::nitro::renderer::WinContext;
using margelo::nitro::renderer::WinView;
using margelo::nitro::windows::AppHost;
namespace jsi = facebook::jsi;

constexpr double kTolerance = 0.51;
constexpr uint32_t kLightCard = 0xffffffffu;
constexpr uint32_t kDarkCard = 0x1e293bffu;

std::wstring env(const wchar_t* name) {
  wchar_t buffer[2048];
  const DWORD length = GetEnvironmentVariableW(name, buffer, static_cast<DWORD>(std::size(buffer)));
  return length > 0 && length < std::size(buffer) ? std::wstring(buffer, length) : std::wstring();
}

std::string jsonString(const std::string& text) {
  std::string out = "\"";
  for (char c : text) {
    if (c == '"' || c == '\\') {
      out += '\\';
      out += c;
    } else if (c == '\n') {
      out += "\\n";
    } else if (static_cast<unsigned char>(c) < 0x20) {
      out += ' ';
    } else {
      out += c;
    }
  }
  return out + "\"";
}

std::string format(const char* pattern, auto... values) {
  char buffer[512];
  std::snprintf(buffer, sizeof(buffer), pattern, values...);
  return buffer;
}

void visit(WinView& view, const std::function<void(WinView&, double, double)>& callback, double x = 0, double y = 0) {
  callback(view, x, y);
  for (const auto& child : view.children()) {
    visit(*child, callback, x + child->frame().x, y + child->frame().y);
  }
}

WinView* findView(const std::function<bool(WinView&)>& predicate) {
  auto root = AppHost::rootView();
  if (root == nullptr) {
    return nullptr;
  }
  WinView* found = nullptr;
  visit(*root, [&](WinView& view, double, double) {
    if (found == nullptr && predicate(view)) {
      found = &view;
    }
  });
  return found;
}

WinView* findLabel(const std::string& text) {
  return findView([&](WinView& view) { return view.ownText() == text; });
}

/** The label starting with `prefix`, such as `Count: `. */
std::string labelText(const std::string& prefix) {
  auto* view = findView([&](WinView& candidate) { return candidate.ownText().rfind(prefix, 0) == 0; });
  return view == nullptr ? std::string() : view->ownText();
}

std::optional<uint32_t> backgroundColor(WinView& view) {
  auto surface = view.native().surface;
  if (surface == nullptr) {
    return std::nullopt;
  }
  auto brush = surface.Background().try_as<winrt::Microsoft::UI::Xaml::Media::SolidColorBrush>();
  if (brush == nullptr) {
    return std::nullopt;
  }
  const auto color = brush.Color();
  return (uint32_t{color.R} << 24) | (uint32_t{color.G} << 16) | (uint32_t{color.B} << 8) | color.A;
}

/** Views whose native frame, Starlight frame and XAML layout slot disagree. Empty when the layout is consistent. */
std::vector<std::string> layoutMismatches(size_t* checked = nullptr) {
  std::vector<std::string> mismatches;
  auto root = AppHost::rootView();
  if (root == nullptr) {
    return {"no root view"};
  }
  root->native().element.UpdateLayout();
  size_t count = 0;
  visit(*root, [&](WinView& view, double, double) {
    count++;
    const auto& frame = view.frame();
    const NLFrame node = NLGetFrame(view.node());
    const auto describe = [&](const char* what, double x, double y, double width, double height) {
      return format("%s %s \"%s\": %s %.2f,%.2f %.2fx%.2f vs frame %.2f,%.2f %.2fx%.2f", view.typeName(), what, view.ownText().c_str(), what, x, y,
                    width, height, frame.x, frame.y, frame.width, frame.height);
    };
    if (std::abs(node.x - frame.x) > kTolerance || std::abs(node.y - frame.y) > kTolerance || std::abs(node.width - frame.width) > kTolerance ||
        std::abs(node.height - frame.height) > kTolerance) {
      mismatches.push_back(describe("starlight", node.x, node.y, node.width, node.height));
    }
    auto element = view.native().element;
    if (element.Visibility() != winrt::Microsoft::UI::Xaml::Visibility::Visible) {
      return;
    }
    const auto size = element.ActualSize();
    const auto offset = view.parentView() == nullptr ? winrt::Windows::Foundation::Numerics::float3{static_cast<float>(frame.x), static_cast<float>(frame.y), 0}
                                                     : element.ActualOffset();
    if (std::abs(offset.x - frame.x) > kTolerance || std::abs(offset.y - frame.y) > kTolerance || std::abs(size.x - frame.width) > kTolerance ||
        std::abs(size.y - frame.height) > kTolerance) {
      mismatches.push_back(describe("xaml", offset.x, offset.y, size.x, size.y));
    }
  });
  if (checked != nullptr) {
    *checked = count;
  }
  return mismatches;
}

struct UiaResult {
  HRESULT status = E_FAIL;
  bool found = false;
  bool hasInvoke = false;
  HRESULT invoked = E_FAIL;
  std::string className;
  std::string error;
};

std::string narrow(BSTR text) {
  if (text == nullptr) {
    return {};
  }
  return winrt::to_string(std::wstring_view(text, SysStringLen(text)));
}

/** A caught exception's message: std::exception, winrt::hresult_error, or anything else. */
std::string describe(std::exception_ptr error) {
  try {
    std::rethrow_exception(error);
  } catch (const std::exception& exception) {
    return exception.what();
  } catch (const winrt::hresult_error& exception) {
    return format("0x%08lx %s", static_cast<unsigned long>(exception.code()), winrt::to_string(exception.message()).c_str());
  } catch (...) {
    return "unknown exception";
  }
}

enum class UiaAction { Invoke, Select };

/**
 UI Automation client calls on a worker thread: a client on the UI thread would wait for the provider it is calling,
 which runs on that same thread. Finds the element named `name` in the window (a Button, when `button`) and invokes or
 selects it.
 */
void actThroughUia(HWND window, std::wstring name, bool button, UiaAction action, std::function<void(UiaResult)> done) {
  std::thread([window, name, button, action, done = std::move(done)] {
    UiaResult result;
    const HRESULT apartment = CoInitializeEx(nullptr, COINIT_MULTITHREADED);
    try {
      winrt::com_ptr<IUIAutomation> automation;
      winrt::check_hresult(CoCreateInstance(__uuidof(CUIAutomation), nullptr, CLSCTX_INPROC_SERVER, __uuidof(IUIAutomation), automation.put_void()));
      winrt::com_ptr<IUIAutomationElement> root;
      winrt::check_hresult(automation->ElementFromHandle(window, root.put()));
      VARIANT type{};
      type.vt = VT_I4;
      type.lVal = UIA_ButtonControlTypeId;
      winrt::com_ptr<IUIAutomationCondition> byType;
      winrt::check_hresult(automation->CreatePropertyCondition(UIA_ControlTypePropertyId, type, byType.put()));
      VARIANT label{};
      label.vt = VT_BSTR;
      label.bstrVal = SysAllocString(name.c_str());
      winrt::com_ptr<IUIAutomationCondition> byName;
      const HRESULT nameCondition = automation->CreatePropertyCondition(UIA_NamePropertyId, label, byName.put());
      VariantClear(&label);
      winrt::check_hresult(nameCondition);
      winrt::com_ptr<IUIAutomationCondition> both;
      winrt::check_hresult(automation->CreateAndCondition(byType.get(), byName.get(), both.put()));
      winrt::com_ptr<IUIAutomationElement> element;
      winrt::check_hresult(root->FindFirst(TreeScope_Descendants, button ? both.get() : byName.get(), element.put()));
      if (element != nullptr) {
        result.found = true;
        BSTR className = nullptr;
        if (SUCCEEDED(element->get_CurrentClassName(&className))) {
          result.className = narrow(className);
          SysFreeString(className);
        }
        if (action == UiaAction::Select) {
          winrt::com_ptr<IUIAutomationSelectionItemPattern> select;
          if (SUCCEEDED(element->GetCurrentPatternAs(UIA_SelectionItemPatternId, __uuidof(IUIAutomationSelectionItemPattern), select.put_void())) &&
              select != nullptr) {
            result.hasInvoke = true;
            result.invoked = select->Select();
          }
        } else {
          winrt::com_ptr<IUIAutomationInvokePattern> invoke;
          if (SUCCEEDED(element->GetCurrentPatternAs(UIA_InvokePatternId, __uuidof(IUIAutomationInvokePattern), invoke.put_void())) && invoke != nullptr) {
            result.hasInvoke = true;
            result.invoked = invoke->Invoke();
          }
        }
      }
      result.status = S_OK;
    } catch (const winrt::hresult_error& error) {
      result.status = error.code();
      result.error = winrt::to_string(error.message());
    }
    if (SUCCEEDED(apartment)) {
      CoUninitialize();
    }
    margelo::nitro::windows::enqueueOnUIThread([done, result] { done(result); });
  }).detach();
}

struct JsReport {
  struct Check {
    std::string name;
    bool passed;
    std::string detail;
  };
  std::vector<Check> checks;
  std::vector<std::string> appearanceEvents;
  std::string colorScheme;
  struct Link {
    std::string url;
    std::string outcome;
    std::string message;
  };
  std::vector<Link> links;
  std::string error;
};

/** Calls `globalThis.nitroWindowsExample.<name>()`. Returns the error, or empty. */
std::string callJsProbe(const char* name) {
  auto* runtime = AppHost::runtime();
  if (runtime == nullptr) {
    return "no JS runtime";
  }
  jsi::Runtime& rt = runtime->runtime();
  try {
    rt.global().getPropertyAsObject(rt, "nitroWindowsExample").getPropertyAsFunction(rt, name).call(rt);
    // A call from native code, not from a runtime task: run the promise reactions it queued, as the runtime does after its tasks.
    rt.drainMicrotasks();
    return {};
  } catch (const std::exception& error) {
    return error.what();
  }
}

JsReport readJsReport() {
  JsReport report;
  auto* runtime = AppHost::runtime();
  if (runtime == nullptr) {
    report.error = "no JS runtime";
    return report;
  }
  jsi::Runtime& rt = runtime->runtime();
  try {
    rt.drainMicrotasks();
    auto probe = rt.global().getProperty(rt, "nitroWindowsExample");
    if (!probe.isObject()) {
      report.error = "globalThis.nitroWindowsExample is missing";
      return report;
    }
    auto value = probe.asObject(rt).getPropertyAsFunction(rt, "report").call(rt).asObject(rt);
    auto checks = value.getPropertyAsObject(rt, "checks").asArray(rt);
    for (size_t index = 0; index < checks.size(rt); ++index) {
      auto check = checks.getValueAtIndex(rt, index).asObject(rt);
      report.checks.push_back({check.getProperty(rt, "name").asString(rt).utf8(rt), check.getProperty(rt, "passed").getBool(),
                               check.getProperty(rt, "detail").asString(rt).utf8(rt)});
    }
    auto events = value.getPropertyAsObject(rt, "appearanceEvents").asArray(rt);
    for (size_t index = 0; index < events.size(rt); ++index) {
      report.appearanceEvents.push_back(events.getValueAtIndex(rt, index).asString(rt).utf8(rt));
    }
    report.colorScheme = value.getProperty(rt, "colorScheme").asString(rt).utf8(rt);
    auto links = value.getPropertyAsObject(rt, "links").asArray(rt);
    for (size_t index = 0; index < links.size(rt); ++index) {
      auto link = links.getValueAtIndex(rt, index).asObject(rt);
      report.links.push_back({link.getProperty(rt, "url").asString(rt).utf8(rt), link.getProperty(rt, "outcome").asString(rt).utf8(rt),
                              link.getProperty(rt, "message").asString(rt).utf8(rt)});
    }
  } catch (const std::exception& error) {
    report.error = error.what();
  }
  return report;
}

class SelfTest {
public:
  using Done = std::function<void()>;
  using Step = std::function<void(Done)>;

  void start() {
    _screenshots = env(L"NITRO_WINDOWS_SELF_TEST_SCREENSHOTS");
    _steps = {
        [this](Done done) { waitForLaunch(std::move(done)); },
        [this](Done done) { checkLaunch(std::move(done)); },
        [this](Done done) { checkTap(std::move(done)); },
        [this](Done done) { checkUia(std::move(done)); },
        [this](Done done) { checkAppearance(std::move(done)); },
        [this](Done done) { checkScale(std::move(done)); },
        [this](Done done) { checkResize(std::move(done)); },
        [this](Done done) { checkGallery(std::move(done)); },
        [this](Done done) { checkLinks(std::move(done)); },
        [this](Done done) { checkRefusals(std::move(done)); },
        [this](Done done) { checkLinkLaunch(std::move(done)); },
        [this](Done done) { checkJs(std::move(done)); },
    };
    // A step that never calls back (a hung UIA call) still ends the run.
    AppHost::after(90'000, [this] {
      if (!_finished) {
        record("self-test finishes within 90 s", false, "timed out in step " + std::to_string(_next));
        finish();
      }
    });
    AppHost::onTornDown([this] { checkTeardown(); });
    runNext();
  }

private:
  struct Result {
    std::string name;
    bool passed;
    std::string detail;
  };

  static constexpr double kWaitTimeout = 5000;
  static constexpr double kWaitPoll = 50;

  /**
   Calls `then(true)` as soon as `predicate` holds, polling every 50 ms on the UI thread, or `then(false)` after 5 s. The
   checks after it still look at the real state, so a timeout shows up as the failing check with what it saw.
   */
  void waitUntil(std::function<bool()> predicate, std::function<void(bool)> then) {
    poll(std::move(predicate), std::move(then), GetTickCount64() + static_cast<ULONGLONG>(kWaitTimeout));
  }

  void poll(std::function<bool()> predicate, std::function<void(bool)> then, ULONGLONG deadline) {
    bool met = false;
    try {
      met = predicate();
    } catch (...) {
      met = false;
    }
    if (met || GetTickCount64() >= deadline) {
      then(met);
      return;
    }
    AppHost::after(kWaitPoll, [this, predicate = std::move(predicate), then = std::move(then), deadline]() mutable {
      poll(std::move(predicate), std::move(then), deadline);
    });
  }

  static std::string waited(bool met) {
    return met ? "" : " (still not there after 5 s)";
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
    } catch (...) {
      // std::exception, winrt::hresult_error (a XAML call) or anything else: the step fails, the run goes on.
      record("step " + std::to_string(_next) + " runs", false, describe(std::current_exception()));
      AppHost::after(0, [this] { runNext(); });
    }
  }

  void record(const std::string& name, bool passed, const std::string& detail) {
    _results.push_back({name, passed, detail});
    std::printf("SELF_TEST %s %s: %s\n", passed ? "PASS" : "FAIL", name.c_str(), detail.c_str());
    std::fflush(stdout);
  }

  void recordLayout(const std::string& name) {
    size_t checked = 0;
    const auto mismatches = layoutMismatches(&checked);
    std::string detail = format("%zu views", checked);
    for (size_t index = 0; index < mismatches.size() && index < 5; ++index) {
      detail += "; " + mismatches[index];
    }
    record(name, mismatches.empty() && checked > 0, detail);
  }

  void screenshot(const std::wstring& name, Done done) {
    if (_screenshots.empty()) {
      done();
      return;
    }
    AppHost::saveScreenshot((std::filesystem::path(_screenshots) / name).wstring(), [done](bool) { done(); });
  }

  static bool nearSize(const Frame& frame, double width, double height) {
    return std::abs(frame.width - width) <= 1 && std::abs(frame.height - height) <= 1;
  }

  void waitForLaunch(Done done) {
    // The screen rendered and was laid out: the title measured, the JS probe saw its animation frames.
    waitUntil(
        [] {
          auto* title = findLabel("NitroUI for Windows");
          return title != nullptr && title->native().text.ActualWidth() > 50 && WinContext::liveViewCount() >= 10 && layoutMismatches().empty();
        },
        [done](bool) { done(); });
  }

  void checkLaunch(Done done) {
    auto window = AppHost::rootWindow();
    record("launch: root window and views", window != nullptr && WinContext::liveViewCount() >= 10,
           format("%zu live views, system scale %.2f", WinContext::liveViewCount(), window == nullptr ? 0.0 : window->systemScale()));
    recordLayout("layout: native frames match Starlight and the XAML layout");
    auto* title = findLabel("NitroUI for Windows");
    const bool measured = title != nullptr && title->frame().width > 50 && title->native().text.ActualWidth() > 50;
    record("label: text renders and measures", measured,
           title == nullptr ? "title label not found" : format("%.1fx%.1f", title->frame().width, title->frame().height));
    record("label: Count: 0", findLabel("Count: 0") != nullptr, labelText("Count: "));
    _cardColorAtLaunch = cardColor();
    _darkAtLaunch = WinContext::isDark();
    screenshot(_darkAtLaunch ? L"counter-dark.png" : L"counter-light.png", std::move(done));
  }

  WinView* card() {
    auto* title = findLabel("NitroUI for Windows");
    return title == nullptr ? nullptr : title->parentView().get();
  }

  std::optional<uint32_t> cardColor() {
    auto* view = card();
    return view == nullptr ? std::nullopt : backgroundColor(*view);
  }

  /** Whether `view` or an ancestor is collapsed (a tab that is not selected). */
  static bool hiddenInTree(WinView& view) {
    for (auto current = view.sharedView(); current != nullptr; current = current->parentView()) {
      if (current->native().element.Visibility() != winrt::Microsoft::UI::Xaml::Visibility::Visible) {
        return true;
      }
    }
    return false;
  }

  void checkTap(Done done) {
    auto* button = findView([](WinView& view) { return view.isTappable(); });
    if (button == nullptr) {
      record("tap: Increment Counter increments the count", false, "no tappable view");
      done();
      return;
    }
    record("tap: the button's accessible name", button->accessibleText() == "Increment Counter", button->accessibleText());
    // Where a pointer press at the button's centre would land: the topmost hit-testable element there must be the button
    // or inside it, so the press and release route to its handlers. No input is injected.
    namespace xaml = winrt::Microsoft::UI::Xaml;
    auto element = button->native().element;
    const auto size = element.ActualSize();
    const auto centre = element.TransformToVisual(nullptr).TransformPoint({size.x / 2, size.y / 2});
    std::string topmost = "nothing";
    bool routes = false;
    for (auto hit : xaml::Media::VisualTreeHelper::FindElementsInHostCoordinates(centre, AppHost::rootWindow()->native().host, false)) {
      topmost = winrt::to_string(winrt::get_class_name(hit));
      for (xaml::DependencyObject node = hit; node != nullptr; node = xaml::Media::VisualTreeHelper::GetParent(node)) {
        if (node == element) {
          routes = true;
          break;
        }
      }
      break;
    }
    record("tap: a pointer at the button's centre hits the button", routes, format("topmost at %.1f,%.1f: %s", centre.X, centre.Y, topmost.c_str()));
    // What the pointer release inside the view runs (WinView's PointerReleased handler).
    button->fireTap();
    waitUntil([] { return findLabel("Count: 1") != nullptr; },
              [this, done](bool met) {
                record("tap: Increment Counter increments the count", findLabel("Count: 1") != nullptr, labelText("Count: ") + waited(met));
                done();
              });
  }

  void checkUia(Done done) {
    auto window = AppHost::rootWindow();
    actThroughUia(window->native().hwnd, L"Increment Counter", true, UiaAction::Invoke, [this, done](UiaResult result) {
      record("uia: Increment Counter is a Button", result.found,
             result.found ? "class " + result.className : format("not found (0x%08lx) %s", static_cast<unsigned long>(result.status), result.error.c_str()));
      record("uia: the button supports Invoke", result.hasInvoke && SUCCEEDED(result.invoked),
             format("Invoke returned 0x%08lx", static_cast<unsigned long>(result.invoked)));
      waitUntil([] { return findLabel("Count: 2") != nullptr; },
                [this, done](bool met) {
                  record("uia: Invoke increments the count", findLabel("Count: 2") != nullptr, labelText("Count: ") + waited(met));
                  done();
                });
    });
  }

  void checkAppearance(Done done) {
    const bool target = !WinContext::isDark();
    const size_t eventsBefore = readJsReport().appearanceEvents.size();
    const std::string expected = target ? "dark" : "light";
    const uint32_t expectedColor = target ? kDarkCard : kLightCard;
    HybridWindow::setThemeOverride(target);
    waitUntil(
        [this, target, expected, expectedColor, eventsBefore] {
          const auto report = readJsReport();
          return WinContext::isDark() == target && cardColor() == expectedColor && findLabel("Theme: " + expected) != nullptr &&
                 report.appearanceEvents.size() > eventsBefore && report.colorScheme == expected;
        },
        [this, done, target, expected, expectedColor, eventsBefore](bool met) {
          const auto report = readJsReport();
          record("appearance: native views follow the theme", WinContext::isDark() == target, expected + waited(met));
          const bool listenerFired = report.appearanceEvents.size() > eventsBefore && report.appearanceEvents.back() == expected;
          record("appearance: JS listener and getColorScheme follow", listenerFired && report.colorScheme == expected,
                 format("%zu events, last %s, getColorScheme %s", report.appearanceEvents.size(),
                        report.appearanceEvents.empty() ? "none" : report.appearanceEvents.back().c_str(), report.colorScheme.c_str()));
          const auto color = cardColor();
          record("appearance: the card's background follows the theme", color == expectedColor,
                 color.has_value() ? format("#%08x, expected #%08x", *color, expectedColor) : std::string("no solid background"));
          record("appearance: the theme label re-renders", findLabel("Theme: " + expected) != nullptr, labelText("Theme: "));
          screenshot(target ? L"counter-dark.png" : L"counter-light.png", [this, done] {
            // Back to the system theme.
            HybridWindow::setThemeOverride(std::nullopt);
            waitUntil([this] { return WinContext::isDark() == _darkAtLaunch && cardColor() == _cardColorAtLaunch; },
                      [this, done](bool met) {
                        record("appearance: following the system again restores the theme",
                               WinContext::isDark() == _darkAtLaunch && cardColor() == _cardColorAtLaunch,
                               std::string(WinContext::isDark() ? "dark" : "light") + waited(met));
                        done();
                      });
          });
        });
  }

  void checkScale(Done done) {
    // A smaller window first, so that the window grown for the emulated scale still fits small screens (CI runners have
    // 1024 x 768 ones), which would clamp it otherwise.
    auto window = AppHost::rootWindow();
    const auto original = AppHost::rootView()->frame();
    window->resizeClient(560, 420);
    waitUntil([] { return nearSize(AppHost::rootView()->frame(), 560, 420) && layoutMismatches().empty(); },
              [this, done, original](bool) { scaleUp(original, done); });
  }

  void scaleUp(Frame original, Done done) {
    auto window = AppHost::rootWindow();
    auto root = AppHost::rootView();
    const auto before = root->frame();
    const double hostBefore = window->native().host.ActualWidth();
    const double systemScale = window->systemScale();
    window->setTestScale(1.5);
    waitUntil(
        [root, before, systemScale] {
          return std::abs(WinContext::scale() - systemScale * 1.5) < 0.001 && nearSize(root->frame(), before.width, before.height) && layoutMismatches().empty();
        },
        [this, done, window, root, before, hostBefore, systemScale, original](bool met) {
          const double scale = WinContext::scale();
          record("scale: the emulated display scale applies", std::abs(scale - systemScale * 1.5) < 0.001, format("scale %.3f", scale) + waited(met));
          const auto& now = root->frame();
          record("scale: the window keeps its size in points", nearSize(now, before.width, before.height),
                 format("%.2fx%.2f, before %.2fx%.2f; window %.0f -> %.0f px", now.width, now.height, before.width, before.height, hostBefore,
                        window->native().host.ActualWidth()));
          // Starlight snaps every edge to the new pixel grid.
          size_t offGrid = 0;
          size_t edges = 0;
          visit(*root, [&](WinView& view, double x, double y) {
            for (double edge : {x, y, x + view.frame().width, y + view.frame().height}) {
              edges++;
              const double pixels = edge * scale;
              if (std::abs(pixels - std::round(pixels)) > 0.02) {
                offGrid++;
              }
            }
          });
          record("scale: Starlight lays out again on the new pixel grid", offGrid == 0, format("%zu of %zu edges off the grid", offGrid, edges));
          recordLayout("scale: frames match Starlight after the change");
          window->setTestScale(1.0);
          waitUntil(
              [root, before, systemScale] {
                return std::abs(WinContext::scale() - systemScale) < 0.001 && nearSize(root->frame(), before.width, before.height) && layoutMismatches().empty();
              },
              [this, done, window, root, original](bool met) {
                const auto& restored = root->frame();
                record("scale: back to the system scale", nearSize(restored, 560, 420), format("%.2fx%.2f", restored.width, restored.height) + waited(met));
                recordLayout("scale: frames match Starlight after restoring");
                window->resizeClient(original.width, original.height);
                waitUntil([root, original] { return nearSize(root->frame(), original.width, original.height); }, [done](bool) { done(); });
              });
        });
  }

  void checkResize(Done done) {
    auto window = AppHost::rootWindow();
    auto root = AppHost::rootView();
    const auto before = root->frame();
    window->resizeClient(640, 520);
    waitUntil(
        [this, root] {
          auto* view = card();
          return nearSize(root->frame(), 640, 520) && view != nullptr && std::abs(view->frame().width - (root->frame().width - 48)) <= 1 &&
                 layoutMismatches().empty();
        },
        [this, done, window, root, before](bool met) {
          const auto& now = root->frame();
          record("resize: the root view takes the new size", nearSize(now, 640, 520), format("%.2fx%.2f", now.width, now.height) + waited(met));
          auto* view = card();
          const double cardWidth = view == nullptr ? 0 : view->frame().width;
          record("resize: flex children lay out again", std::abs(cardWidth - (now.width - 48)) <= 1, format("card %.2f wide", cardWidth));
          recordLayout("resize: frames match Starlight after the resize");
          window->resizeClient(before.width, before.height);
          waitUntil([root, before] { return nearSize(root->frame(), before.width, before.height); }, [done](bool) { done(); });
        });
  }

  static WinView* findType(const char* type) {
    return findView([type](WinView& view) { return std::string_view(view.typeName()) == type; });
  }

  void checkGallery(Done done) {
    // The tab bar item, selected through UI Automation's SelectionItem pattern (SelectorBarItem's peer).
    auto window = AppHost::rootWindow();
    actThroughUia(window->native().hwnd, L"Gallery", false, UiaAction::Select, [this, done](UiaResult result) {
      record("tabs: UI Automation selects the Gallery tab", result.found && result.hasInvoke && SUCCEEDED(result.invoked),
             result.found ? format("%s, Select returned 0x%08lx", result.className.c_str(), static_cast<unsigned long>(result.invoked))
                          : format("not found (0x%08lx) %s", static_cast<unsigned long>(result.status), result.error.c_str()));
      waitUntil(
          [] {
            auto* image = findType("ImageView");
            auto* glass = findType("LiquidGlassView");
            auto* title = findLabel("NitroUI for Windows");
            return image != nullptr && glass != nullptr && title != nullptr && !hiddenInTree(*image) && hiddenInTree(*title) &&
                   image->native().image.Source() != nullptr && image->native().image.ActualWidth() > 0 && glass->native().element.ActualWidth() > 0;
          },
          [this, done](bool met) {
            auto* image = findType("ImageView");
            auto* glass = findType("LiquidGlassView");
            auto* title = findLabel("NitroUI for Windows");
            record("tabs: the Gallery screen shows and the Counter screen hides",
                   image != nullptr && !hiddenInTree(*image) && title != nullptr && hiddenInTree(*title), waited(met));
            // The renderer sets an SVG source only after SvgImageSource.SetSourceAsync reported Success (Image.cpp), so a
            // source that failed to decode is never there.
            const bool imageRendered = image != nullptr &&
                                       image->native().image.Source().try_as<winrt::Microsoft::UI::Xaml::Media::Imaging::SvgImageSource>() != nullptr &&
                                       image->native().image.ActualWidth() > 0;
            record("image: the SVG image loads and renders", imageRendered,
                   image == nullptr ? "no ImageView"
                                    : format("frame %.1fx%.1f, rendered %.1f wide", image->frame().width, image->frame().height,
                                             image->native().image.ActualWidth()));
            const auto radius = glass == nullptr || glass->native().surface == nullptr ? 0.0 : glass->native().surface.CornerRadius().TopLeft;
            record("glass: the Liquid Glass card lays out with its corner radius",
                   glass != nullptr && glass->frame().width > 0 && glass->native().element.ActualWidth() > 0 && std::abs(radius - 22) < 0.01 &&
                       findLabel("Glass card") != nullptr,
                   glass == nullptr ? "no LiquidGlassView" : format("%.1fx%.1f, corner radius %.1f", glass->frame().width, glass->frame().height, radius));
            recordLayout("layout: the Gallery screen matches Starlight");
            screenshot(WinContext::isDark() ? L"gallery-dark.png" : L"gallery-light.png", std::move(done));
          });
    });
  }

  void checkLinks(Done done) {
    // Linking.openURL from JS with URLs it must refuse before anything is launched (src/selfTestProbe.ts).
    if (const auto error = callJsProbe("checkLinks"); !error.empty()) {
      record("links: the probe starts", false, error);
      done();
      return;
    }
    waitUntil(
        [] {
          const auto report = readJsReport();
          return !report.links.empty() &&
                 std::all_of(report.links.begin(), report.links.end(), [](const JsReport::Link& link) { return link.outcome != "pending"; });
        },
        [this, done](bool met) {
          const auto report = readJsReport();
          for (const auto& link : report.links) {
            const char* expected = link.url.rfind("shell:", 0) == 0          ? "does not open shell: URLs"
                                   : link.url.rfind("search-ms:", 0) == 0     ? "does not open search-ms: URLs"
                                   : link.url.find(':') == std::string::npos ? "has no scheme"
                                                                             : "does not open file URLs";
            record("links: openURL refuses " + link.url, link.outcome == "refused" && link.message.find(expected) != std::string::npos,
                   link.outcome + ": " + link.message + waited(met));
          }
          if (report.links.empty()) {
            record("links: openURL refuses file: and shell: URLs", false, "no outcomes" + waited(met));
          }
          done();
        });
  }

  /** `text` with control and non-ASCII bytes as \xNN, for check names. */
  static std::string printable(const std::string& text) {
    std::string out;
    for (unsigned char c : text) {
      out += c < 0x20 || c >= 0x7f ? format("\\x%02x", c) : std::string(1, static_cast<char>(c));
    }
    return out;
  }

  void checkRefusals(Done done) {
    // Spellings that try to get a file, a share, a shell folder, a system tool or an argument past Linking's checks, each
    // with the reason it must be refused for. Checked natively with the refusal function itself, so nothing is launched
    // even if one got through.
    using namespace std::string_literals;
    const std::string control = "spaces or control characters", noScheme = "has no scheme", file = "does not open file URLs";
    const std::vector<std::pair<std::string, std::string>> refused = {
        {" file:///C:/nitro-selftest-missing.exe", control},
        {"\tfile:///C:/nitro-selftest-missing.exe", control},
        {"%66ile:///C:/nitro-selftest-missing.exe", noScheme},
        {"FILE:///C:/nitro-selftest-missing.exe", file},
        {"FiLe:///C:/nitro-selftest-missing.exe", file},
        {"\\\\host\\share\\nitro-selftest-missing.exe", noScheme},
        {"//host/share/nitro-selftest-missing.exe", noScheme},
        {"C:\\nitro-selftest-missing.exe", noScheme},
        {"C:nitro-selftest-missing.exe", noScheme},
        {"c|/nitro-selftest-missing.exe", noScheme},
        {"fi\tle:///C:/nitro-selftest-missing.exe", control},
        {"fi\0le:///C:/nitro-selftest-missing.exe"s, control},
        {"https://example.com/\0.exe"s, control},
        {"\xef\xbd\x86ile:///C:/nitro-selftest-missing.exe", noScheme},
        {"shell:startup", "does not open shell: URLs"},
        {"SHELL:::{20D04FE0-3AEA-1069-A2D8-08002B30309D}", "does not open shell: URLs"},
        {"search-ms:query=nitro", "does not open search-ms: URLs"},
        {"search:query=nitro", "does not open search: URLs"},
        {"ms-msdt:-id%20PCWDiagnostic", "does not open ms-msdt: URLs"},
        {"ms-officecmd:%7B%7D", "does not open ms-officecmd: URLs"},
        {"its:C:/nitro-selftest-missing.chm::/x.htm", "does not open its: URLs"},
        {"ms-its:C:/nitro-selftest-missing.chm::/x.htm", "does not open ms-its: URLs"},
        {"mk:@MSITStore:C:/nitro-selftest-missing.chm::/x.htm", "does not open mk: URLs"},
        {"hcp://system/nitro-selftest-missing", "does not open hcp: URLs"},
        {"ms-appinstaller:?source=https://example.com/nitro-selftest-missing.appinstaller", "does not open ms-appinstaller: URLs"},
        {"MS-CXH://nitro-selftest-missing", "does not open ms-cxh: URLs"},
        {"ms-cxh-full://nitro-selftest-missing", "does not open ms-cxh-full: URLs"},
        {"nitro-selftest:x=\"--flag=evil\"", "raw quote"},
        {"https://example.com/?q=\"", "raw quote"},
        {"mailto:someone@example.com?attach=C:/nitro-selftest-missing.txt", "attach files"},
        {"mailto:someone@example.com?subject=x&Attachment=C:/nitro-selftest-missing.txt", "attach files"},
        {"MAILTO:someone@example.com?ATTACH=C:/nitro-selftest-missing.txt", "attach files"},
        {"mailto:someone@example.com?%61ttach=C:/nitro-selftest-missing.txt", "attach files"},
        {"mailto:someone@example.com?subject=x;attach=C:/nitro-selftest-missing.txt", "attach files"},
        {"mailto:someone@example.com?subject=x#&attach=C:/nitro-selftest-missing.txt", "attach files"},
        {"mailto:someone@example.com?%20attach=C:/nitro-selftest-missing.txt", "attach files"},
        {"mailto:someone@example.com?attach%20=C:/nitro-selftest-missing.txt", "attach files"},
        {"mailto:someone@example.com?attach%3dC:/nitro-selftest-missing.txt", "attach files"},
        {"mailto:someone@example.com?attach[]=C:/nitro-selftest-missing.txt", "attach files"},
        {"mailto:someone@example.com?subject=a%26attach=C:/nitro-selftest-missing.txt", "attach files"},
        {"mailto:someone@example.com?%2561ttach=C:/nitro-selftest-missing.txt", "attach files"},
        {"https://example.com/" + std::string(32 * 1024, 'a'), "longer than 32 KB"},
    };
    for (const auto& [url, expected] : refused) {
      const auto reason = margelo::nitro::links::HybridLinking::refusalFor(url);
      const auto shown = url.size() > 80 ? printable(url.substr(0, 40)) + format("... (%zu bytes)", url.size()) : printable(url);
      record("links: refuses " + shown + " (" + expected + ")", reason.find(expected) != std::string::npos,
             reason.empty() ? "allowed" : printable(reason.size() > 200 ? reason.substr(0, 200) + "..." : reason));
    }
    for (const std::string url : {"https://example.com/path?q=1", "mailto:someone@example.com", "mailto:someone@example.com?subject=attachment%20notes&body=attach",
                                  "https://example.com/?attach=1"}) {
      const auto reason = margelo::nitro::links::HybridLinking::refusalFor(url);
      record("links: allows " + url, reason.empty(), reason.empty() ? "allowed" : reason);
    }
    done();
  }

  static constexpr const wchar_t* kTestSchemeKey = L"Software\\Classes\\nitro-selftest";

  /** Registers `nitro-selftest:` for this user, handled by this executable writing its arguments to `output`. */
  static bool registerTestScheme(const std::filesystem::path& output) {
    wchar_t exe[MAX_PATH];
    GetModuleFileNameW(nullptr, exe, MAX_PATH);
    const std::wstring command = L"\"" + std::wstring(exe) + L"\" --nitro-selftest-link-received \"" + output.wstring() + L"\" \"%1\"";
    const auto set = [](const std::wstring& subkey, const wchar_t* name, const std::wstring& value) {
      HKEY key = nullptr;
      if (RegCreateKeyExW(HKEY_CURRENT_USER, subkey.c_str(), 0, nullptr, 0, KEY_SET_VALUE, nullptr, &key, nullptr) != ERROR_SUCCESS) {
        return false;
      }
      const auto bytes = static_cast<DWORD>((value.size() + 1) * sizeof(wchar_t));
      const bool ok = RegSetValueExW(key, name, 0, REG_SZ, reinterpret_cast<const BYTE*>(value.c_str()), bytes) == ERROR_SUCCESS;
      RegCloseKey(key);
      return ok;
    };
    const std::wstring key = kTestSchemeKey;
    return set(key, nullptr, L"URL:NitroUI self-test") && set(key, L"URL Protocol", L"") && set(key + L"\\shell\\open\\command", nullptr, command);
  }

  static std::vector<std::string> readLines(const std::filesystem::path& path) {
    std::ifstream file(path, std::ios::binary);
    std::vector<std::string> lines;
    for (std::string line; std::getline(file, line);) {
      lines.push_back(line);
    }
    return lines;
  }

  /** Whether process `pid` runs elevated, or nullopt when its token cannot be read. */
  static std::optional<bool> processElevated(DWORD pid) {
    HANDLE process = OpenProcess(PROCESS_QUERY_LIMITED_INFORMATION, FALSE, pid);
    if (process == nullptr) {
      return std::nullopt;
    }
    HANDLE token = nullptr;
    std::optional<bool> result;
    if (OpenProcessToken(process, TOKEN_QUERY, &token)) {
      TOKEN_ELEVATION elevation{};
      DWORD size = 0;
      if (GetTokenInformation(token, TokenElevation, &elevation, sizeof(elevation), &size)) {
        result = elevation.TokenIsElevated != 0;
      }
      CloseHandle(token);
    }
    CloseHandle(process);
    return result;
  }

  /** The process of Explorer's desktop (the desktop shell window), or 0 without one. */
  static DWORD explorerProcess() {
    DWORD pid = 0;
    const HWND shell = GetShellWindow();
    return shell != nullptr && GetWindowThreadProcessId(shell, &pid) != 0 ? pid : 0;
  }

  /**
   Opens `url` with Linking (natively, as JS would). `opens`: the test scheme's handler must get exactly `expected` as its
   one argument (a raw quote in the URL would have ended the argument early); with `explorer`, Explorer must have started
   it, with its own elevation rather than this process's. Otherwise the call must be refused with `expected` in its
   message, and the handler must not run.
   */
  void launchTestUrl(const std::string& name, const std::string& url, const std::string& expected, const std::filesystem::path& output, bool opens,
                     bool explorer, Done done) {
    std::error_code ignored;
    std::filesystem::remove(output, ignored);
    auto promise = margelo::nitro::links::HybridLinking::openURL(url);
    waitUntil(
        [promise, output, opens] {
          // The handler writes and closes the file before it exits; a complete file ends with its elevation line.
          if (promise.isPending()) {
            return false;
          }
          const auto lines = readLines(output);
          return !opens || !promise.isResolved() || (!lines.empty() && (lines.back() == "elevated=0" || lines.back() == "elevated=1"));
        },
        [this, promise, name, expected, output, opens, explorer, done](bool met) {
          std::string error;
          if (const auto* failure = promise.getErrorOrNull(); failure != nullptr && *failure != nullptr) {
            error = describe(*failure);
          }
          if (!opens) {
            // A launch that got through by mistake writes its file asynchronously: give its handler time to start.
            AppHost::after(500, [this, promise, name, expected, output, error, met, done] {
              const auto lines = readLines(output);
              record(name, !promise.isPending() && !promise.isResolved() && error.find(expected) != std::string::npos && lines.empty(),
                     (error.empty() ? std::string("not refused") : error) + (lines.empty() ? "" : "; the handler ran") + waited(met));
              done();
            });
            return;
          }
          // Lines: the number of URL arguments, each of them, `parent=<pid>`, then `elevated=0|1`.
          const auto lines = readLines(output);
          const bool oneArgument = lines.size() == 4 && lines[0] == "1";
          const std::string received = lines.size() >= 2 ? lines[1] : "";
          const std::string handler = lines.size() >= 2 ? lines[lines.size() - 2] + ", " + lines.back() : "";
          std::string started = "handler " + handler;
          bool startedOk = true;
          if (explorer) {
            const DWORD shell = explorerProcess();
            const auto shellElevated = shell == 0 ? std::nullopt : processElevated(shell);
            started += format("; Explorer pid %lu", static_cast<unsigned long>(shell)) +
                       (shellElevated ? format(", elevated=%d", *shellElevated ? 1 : 0) : std::string(", token unreadable"));
            startedOk = shell != 0 && handler == format("parent=%lu, ", static_cast<unsigned long>(shell)) +
                                                     (shellElevated ? format("elevated=%d", *shellElevated ? 1 : 0) : lines.empty() ? std::string() : lines.back());
          }
          record(name, promise.isResolved() && oneArgument && received == expected && startedOk,
                 promise.isPending() ? "still pending" + waited(met)
                 : !error.empty()    ? error
                                     : format("the handler got %zu line(s), URL %s, expected %s; ", lines.size(), received.c_str(), expected.c_str()) +
                                         started + waited(met));
          done();
        });
  }

  void checkLinkLaunch(Done done) {
    // URLs actually opened, through a test scheme registered for this user and removed afterwards (a stale key from an
    // earlier run that timed out is removed first). Its handler is this executable, which writes what it received and
    // exits without a window. Not elevated, Linking uses the launcher; elevated (CI runners), it refuses schemes other
    // than http, https and mailto. The Explorer path, forced with setShellSchemeForTesting, runs in both; without a
    // desktop shell (Explorer not running) it must refuse instead.
    using margelo::nitro::links::HybridLinking;
    const auto output = std::filesystem::temp_directory_path() / ("nitro-selftest-link-" + std::to_string(GetCurrentProcessId()) + ".txt");
    RegDeleteTreeW(HKEY_CURRENT_USER, kTestSchemeKey);
    if (!registerTestScheme(output)) {
      record("links: register the test scheme", false, "RegCreateKeyEx or RegSetValueEx failed");
      done();
      return;
    }
    const bool isElevated = HybridLinking::isElevated();
    const bool hasExplorer = GetShellWindow() != nullptr;
    const auto finish = [output, done] {
      HybridLinking::setShellSchemeForTesting("");
      RegDeleteTreeW(HKEY_CURRENT_USER, kTestSchemeKey);
      std::error_code ignored;
      std::filesystem::remove(output, ignored);
      done();
    };
    const auto viaExplorer = [this, output, finish, hasExplorer] {
      HybridLinking::setShellSchemeForTesting("nitro-selftest");
      // Encoded quotes and spaces must reach the handler as they are, as one argument.
      const std::string url = "nitro-selftest:explorer?x=%22%20--flag=evil%20%22";
      if (hasExplorer) {
        launchTestUrl("links: the Explorer path opens a URL with its handler, with Explorer's token", url, url, output, true, true, finish);
      } else {
        launchTestUrl("links: the Explorer path refuses without a desktop shell", url, "Explorer is not running", output, false, true, finish);
      }
    };
    // Refused for every path before anything is launched; the launcher (not elevated) would pass it on as it is.
    launchTestUrl(isElevated ? "links: a raw quote is refused (elevated)" : "links: a raw quote is refused before the launcher",
                  "nitro-selftest:launcher?x=\"--flag=evil\"", "raw quote", output, false, false, [this, output, isElevated, viaExplorer] {
                    if (isElevated) {
                      launchTestUrl("links: elevated, a custom scheme is refused", "nitro-selftest:launcher?a=1&b=%22x%22", "only http, https and mailto", output,
                                    false, false, viaExplorer);
                    } else {
                      launchTestUrl("links: the launcher opens a URL with its handler", "nitro-selftest:launcher?a=1&b=%22x%22",
                                    "nitro-selftest:launcher?a=1&b=%22x%22", output, true, false, viaExplorer);
                    }
                  });
  }

  void checkJs(Done done) {
    const auto report = readJsReport();
    if (!report.error.empty()) {
      record("js: probe report", false, report.error);
    }
    for (const auto& check : report.checks) {
      record("js: " + check.name, check.passed, check.detail);
    }
    done();
  }

  void finish() {
    if (_finished) {
      return;
    }
    _finished = true;
    // The teardown is checked after the runtime is gone (checkTeardown); the exit code is final there.
    AppHost::exit(failures() == 0 ? 0 : 2);
  }

  void checkTeardown() {
    const auto stats = WinContext::releaseStats();
    const size_t live = WinContext::liveViewCount();
    record("teardown: every view released its XAML on the UI thread", stats.released > 0 && stats.wrongThread == 0 && stats.leaked == 0 && live == 0,
           format("released %zu (%zu finalized off the UI thread), released off the UI thread %zu, leaked %zu, live %zu", stats.released, stats.hopped,
                  stats.wrongThread, stats.leaked, live));
    report();
    AppHost::setExitCode(failures() == 0 ? 0 : 2);
  }

  size_t failures() const {
    size_t count = 0;
    for (const auto& result : _results) {
      count += result.passed ? 0 : 1;
    }
    return count;
  }

  void report() {
    std::ostringstream json;
    const size_t failed = failures();
    json << "{\n  \"passed\": " << (failed == 0 ? "true" : "false") << ",\n  \"checksPassed\": " << (_results.size() - failed)
         << ",\n  \"checksFailed\": " << failed << ",\n  \"checksSkipped\": 0,\n  \"failures\": [";
    bool first = true;
    for (const auto& result : _results) {
      if (!result.passed) {
        json << (first ? "" : ", ") << jsonString(result.name + ": " + result.detail);
        first = false;
      }
    }
    json << "],\n  \"details\": [\n";
    for (size_t index = 0; index < _results.size(); ++index) {
      const auto& result = _results[index];
      json << "    {\"name\": " << jsonString(result.name) << ", \"passed\": " << (result.passed ? "true" : "false")
           << ", \"detail\": " << jsonString(result.detail) << "}" << (index + 1 < _results.size() ? ",\n" : "\n");
    }
    json << "  ]\n}\n";
    std::printf("SELF_TEST_RESULT:\n%s", json.str().c_str());
    std::printf("SELF_TEST_SUMMARY passed=%zu failed=%zu\n", _results.size() - failed, failed);
    std::fflush(stdout);
    const auto output = env(L"NITRO_WINDOWS_SELF_TEST_OUTPUT");
    if (!output.empty()) {
      std::filesystem::path path(output);
      if (path.has_parent_path()) {
        std::filesystem::create_directories(path.parent_path());
      }
      std::ofstream(path, std::ios::binary) << json.str();
    }
  }

  std::vector<Step> _steps;
  size_t _next = 0;
  std::vector<Result> _results;
  std::wstring _screenshots;
  std::optional<uint32_t> _cardColorAtLaunch;
  bool _darkAtLaunch = false;
  bool _finished = false;
};

/** The process that started this one, or 0. */
DWORD parentProcess() {
  const HANDLE snapshot = CreateToolhelp32Snapshot(TH32CS_SNAPPROCESS, 0);
  if (snapshot == INVALID_HANDLE_VALUE) {
    return 0;
  }
  PROCESSENTRY32W entry{};
  entry.dwSize = sizeof(entry);
  DWORD parent = 0;
  for (BOOL more = Process32FirstW(snapshot, &entry); more; more = Process32NextW(snapshot, &entry)) {
    if (entry.th32ProcessID == GetCurrentProcessId()) {
      parent = entry.th32ParentProcessID;
      break;
    }
  }
  CloseHandle(snapshot);
  return parent;
}

/**
 The handler of the self-test's URL scheme (see checkLinkLaunch): `--nitro-selftest-link-received <output> <url...>`
 writes the number of URL arguments, each of them, `parent=<pid>` (the process that started it) and `elevated=0|1`
 (whether it runs elevated) to <output>, then exits before the app starts.
 */
const bool linkHandler = [] {
  int count = 0;
  wchar_t** arguments = CommandLineToArgvW(GetCommandLineW(), &count);
  if (arguments == nullptr || count < 3 || std::wstring_view(arguments[1]) != L"--nitro-selftest-link-received") {
    LocalFree(arguments);
    return false;
  }
  {
    std::ofstream output(std::filesystem::path(arguments[2]), std::ios::binary);
    output << (count - 3) << "\n";
    for (int index = 3; index < count; ++index) {
      output << winrt::to_string(arguments[index]) << "\n";
    }
    output << "parent=" << parentProcess() << "\n";
    output << "elevated=" << (margelo::nitro::links::HybridLinking::isElevated() ? 1 : 0) << "\n";
  }
  LocalFree(arguments);
  ExitProcess(0);
}();

const bool registered = [] {
  if (env(L"NITRO_WINDOWS_SELF_TEST") != L"1") {
    return false;
  }
  AppHost::onLaunched([] {
    // Lives until the process exits: the teardown hook runs after everything else is gone.
    static SelfTest test;
    test.start();
  });
  return true;
}();

} // namespace
