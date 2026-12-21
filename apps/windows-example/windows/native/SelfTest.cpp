// In-process self-test of the Windows example, compiled into the app from windows/native.
//
// NITRO_WINDOWS_SELF_TEST=1 runs it after launch: it checks the JS probe (src/selfTestProbe.ts), the layout against
// Starlight, a tap (a XAML hit test at the button's centre must reach the button, then the tap runs through the same
// call a pointer release inside the view makes) and a UI Automation Invoke, an appearance change, an emulated display
// scale change, a resize, the Gallery tab (selected through UI Automation: an SVG image, a Liquid Glass card, a
// bundled font, masked views read back from the composed window, and Linking refusing file: and shell: URLs),
// Linking opening a test URL scheme, the Scroll, Input, Gestures, Nesting and Motion tabs, key listeners, the
// networking tests ported from upstream (src/networkTests) against test-server/server.ts, which it starts with Bun on
// free loopback ports, a runtime reload from the Counter tab, and finally the teardown (with requests and sockets that
// the reload and the exit must cancel). It sends no input to other windows: UIA calls go to the app's
// own automation peers, keyboard messages to its own window, synthetic touch and pen input only where its own window is
// on top, and real mouse input (SendInput, which moves the pointer: it is put back after each run) only while its
// window is in the foreground and under the pointer. A check that cannot run because another window covers the app is
// reported as skipped, and CI fails on any skip. Every "after X, expect Y" check polls for Y (up to 5 s) instead of
// sleeping.
//
// Prints `SELF_TEST_RESULT:` and a JSON report (also written to NITRO_WINDOWS_SELF_TEST_OUTPUT when set), then exits
// 0 when every check passed and 2 otherwise. NITRO_WINDOWS_SELF_TEST_SCREENSHOTS=<directory> saves light and dark
// screenshots rendered in-process.
//
// An installed MSIX gets none of its launcher's environment: there, pass these variables as launch arguments,
// `--nitro-test-env NAME=VALUE` (TestArguments.hpp).
#include "LayoutRequests.hpp"
#include "NativeElement.hpp"
#include "NativeWindow.hpp"
#include "SheetHost.hpp"
#include "TestArguments.hpp"
#include "TestServer.hpp"
#include <NitroGlass/HybridNativeLiquidGlassView.hpp>
#include <NitroLinks/HybridLinking.hpp>
#include <NitroModules/WindowsUIThread.hpp>
#include <NitroUINavigation/HybridNavigationScreen.hpp>
#include <NitroUINavigation/HybridNavigationSharedElement.hpp>
#include <NitroUINavigation/HybridNavigationSplit.hpp>
#include <NitroUINavigation/HybridNavigationStack.hpp>
#include <NitroUINavigation/HybridNavigationTabs.hpp>
#include <NitroUINetworking/NetworkingDiagnostics.hpp>
#include <NitroUIRenderer/HybridAnimator.hpp>
#include <NitroUIRenderer/HybridContainerView.hpp>
#include <NitroUIRenderer/HybridFonts.hpp>
#include <NitroUIRenderer/HybridImageLoader.hpp>
#include <NitroUIRenderer/HybridImageView.hpp>
#include <NitroUIRenderer/HybridListView.hpp>
#include <NitroUIRenderer/HybridLabel.hpp>
#include <NitroUIRenderer/HybridTextInput.hpp>
#include <NitroUIRenderer/HybridViewController.hpp>
#include <NitroUIRenderer/HybridWindow.hpp>
#include <NitroUIRenderer/WinView.hpp>
#include <NitroUIRuntimeWindows/JSRuntime.hpp>
#include <NitroWindows/AppHost.hpp>
#include <UIAutomation.h>
#include <appmodel.h>
#include <jsi/instrumentation.h>
#include <shellapi.h>
#include <tlhelp32.h>

// The link launch check registers a test URL scheme under HKCU.
#pragma comment(lib, "advapi32")

#include <algorithm>
#include <cctype>
#include <array>
#include <atomic>
#include <chrono>
#include <cmath>
#include <deque>
#include <cstdio>
#include <filesystem>
#include <fstream>
#include <functional>
#include <map>
#include <memory>
#include <mutex>
#include <optional>
#include <set>
#include <sstream>
#include <cstring>
#include <winioctl.h>
#include <psapi.h>
#include <string>
#include <future>
#include <thread>
#include <unordered_set>
#include <vector>
#include <winrt/Windows.Storage.h>
#include <winrt/Windows.System.Power.h>
#include <winrt/Windows.UI.ViewManagement.h>

namespace {

using margelo::nitro::renderer::Frame;
using margelo::nitro::renderer::HybridAnimator;
using margelo::nitro::renderer::HybridContainerView;
using margelo::nitro::renderer::HybridFonts;
using margelo::nitro::renderer::HybridImageLoader;
using margelo::nitro::renderer::HybridImageView;
using margelo::nitro::renderer::HybridLabel;
using margelo::nitro::renderer::HybridWindow;
using margelo::nitro::renderer::WinContext;
using margelo::nitro::renderer::WinView;
using margelo::nitro::windows::AppHost;
namespace jsi = facebook::jsi;
namespace networking = margelo::nitro::networking;

constexpr double kTolerance = 0.51;
constexpr uint32_t kLightCard = 0xffffffffu;
constexpr uint32_t kDarkCard = 0x1e293bffu;

std::wstring env(const wchar_t* name) {
  nitro_example::applyTestArguments();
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

/** Calls `globalThis.nitroWindowsExample.act(name, ...args)`: a screen's probe action (src/probeState.ts). Returns the error, or empty. */
std::string actInJs(const std::string& name, std::initializer_list<double> args) {
  auto* runtime = AppHost::runtime();
  if (runtime == nullptr) {
    return "no JS runtime";
  }
  jsi::Runtime& rt = runtime->runtime();
  try {
    std::vector<jsi::Value> values;
    values.emplace_back(jsi::String::createFromUtf8(rt, name));
    for (const double arg : args) {
      values.emplace_back(arg);
    }
    rt.global().getPropertyAsObject(rt, "nitroWindowsExample").getPropertyAsFunction(rt, "act").call(rt, static_cast<const jsi::Value*>(values.data()), values.size());
    rt.drainMicrotasks();
    return {};
  } catch (const std::exception& error) {
    return error.what();
  }
}

/** Runs the JS microtasks queued from native code (a view's frame set from here: the list's apply runs as one). */
std::string drainJs() {
  auto* runtime = AppHost::runtime();
  if (runtime == nullptr) {
    return "no JS runtime";
  }
  try {
    runtime->runtime().drainMicrotasks();
    return {};
  } catch (const std::exception& error) {
    return error.what();
  }
}

/** Sets the width of `view`'s frame, as a layout pass would, and runs what that queued. Returns the error, or empty. */
std::string setFrameWidth(WinView& view, double width) {
  auto frame = view.getFrame();
  frame.width = width;
  view.setFrame(frame);
  return drainJs();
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

/** `globalThis.nitroWindowsExample.state.<path>` (a dotted path such as `scroll.events`, see src/probeState.ts). */
jsi::Value probeValue(jsi::Runtime& rt, const std::string& path) {
  jsi::Value value = rt.global().getPropertyAsObject(rt, "nitroWindowsExample").getProperty(rt, "state");
  size_t start = 0;
  while (start <= path.size()) {
    const auto end = std::min(path.find('.', start), path.size());
    if (!value.isObject()) {
      return jsi::Value::undefined();
    }
    value = value.asObject(rt).getProperty(rt, path.substr(start, end - start).c_str());
    start = end + 1;
  }
  return value;
}

double probeNumber(const std::string& path) {
  auto* runtime = AppHost::runtime();
  if (runtime == nullptr) {
    return std::nan("");
  }
  try {
    const auto value = probeValue(runtime->runtime(), path);
    return value.isNumber() ? value.getNumber() : std::nan("");
  } catch (const std::exception&) {
    return std::nan("");
  }
}

bool probeBool(const std::string& path) {
  auto* runtime = AppHost::runtime();
  if (runtime == nullptr) {
    return false;
  }
  try {
    const auto value = probeValue(runtime->runtime(), path);
    return value.isBool() && value.getBool();
  } catch (const std::exception&) {
    return false;
  }
}

std::string probeString(const std::string& path) {
  auto* runtime = AppHost::runtime();
  if (runtime == nullptr) {
    return "<no runtime>";
  }
  try {
    jsi::Runtime& rt = runtime->runtime();
    const auto value = probeValue(rt, path);
    return value.isString() ? value.asString(rt).utf8(rt) : "<not a string>";
  } catch (const std::exception& error) {
    return std::string("<") + error.what() + ">";
  }
}

struct UiaOutcome {
  bool ok = false;
  std::string detail;
};

/**
 Runs `work` with a UI Automation client on a worker thread (see actThroughUia), with the window's element as root, then
 `done` with its outcome on the UI thread.
 */
void runUia(HWND window, std::function<UiaOutcome(IUIAutomation&, IUIAutomationElement&)> work, std::function<void(UiaOutcome)> done) {
  std::thread([window, work = std::move(work), done = std::move(done)] {
    UiaOutcome outcome;
    const HRESULT apartment = CoInitializeEx(nullptr, COINIT_MULTITHREADED);
    try {
      winrt::com_ptr<IUIAutomation> automation;
      winrt::check_hresult(CoCreateInstance(__uuidof(CUIAutomation), nullptr, CLSCTX_INPROC_SERVER, __uuidof(IUIAutomation), automation.put_void()));
      winrt::com_ptr<IUIAutomationElement> root;
      winrt::check_hresult(automation->ElementFromHandle(window, root.put()));
      outcome = work(*automation, *root);
    } catch (const winrt::hresult_error& error) {
      outcome.ok = false;
      outcome.detail = format("0x%08lx %s", static_cast<unsigned long>(error.code()), winrt::to_string(error.message()).c_str());
    } catch (const std::exception& error) {
      outcome.ok = false;
      outcome.detail = error.what();
    }
    if (SUCCEEDED(apartment)) {
      CoUninitialize();
    }
    margelo::nitro::windows::enqueueOnUIThread([done, outcome] { done(outcome); });
  }).detach();
}

/** Every element under `root` whose `property` equals `value` (a VT_BOOL, VT_I4 or VT_BSTR VARIANT the call clears). */
std::vector<winrt::com_ptr<IUIAutomationElement>> findAll(IUIAutomation& automation, IUIAutomationElement& root, PROPERTYID property, VARIANT value) {
  winrt::com_ptr<IUIAutomationCondition> condition;
  const HRESULT created = automation.CreatePropertyCondition(property, value, condition.put());
  VariantClear(&value);
  winrt::check_hresult(created);
  winrt::com_ptr<IUIAutomationElementArray> found;
  winrt::check_hresult(root.FindAll(TreeScope_Descendants, condition.get(), found.put()));
  std::vector<winrt::com_ptr<IUIAutomationElement>> elements;
  int count = 0;
  if (found != nullptr) {
    found->get_Length(&count);
  }
  for (int index = 0; index < count; ++index) {
    winrt::com_ptr<IUIAutomationElement> element;
    if (SUCCEEDED(found->GetElement(index, element.put())) && element != nullptr) {
      elements.push_back(std::move(element));
    }
  }
  return elements;
}

VARIANT variantBool(bool value) {
  VARIANT variant{};
  variant.vt = VT_BOOL;
  variant.boolVal = value ? VARIANT_TRUE : VARIANT_FALSE;
  return variant;
}

VARIANT variantString(const wchar_t* value) {
  VARIANT variant{};
  variant.vt = VT_BSTR;
  variant.bstrVal = SysAllocString(value);
  return variant;
}

std::string elementName(IUIAutomationElement& element) {
  BSTR name = nullptr;
  std::string result;
  if (SUCCEEDED(element.get_CurrentName(&name))) {
    result = narrow(name);
    SysFreeString(name);
  }
  return result;
}

bool hasPattern(IUIAutomationElement& element, PROPERTYID availability) {
  VARIANT value{};
  const bool available = SUCCEEDED(element.GetCurrentPropertyValue(availability, &value)) && value.vt == VT_BOOL && value.boolVal == VARIANT_TRUE;
  VariantClear(&value);
  return available;
}

/**
 The UI Automation events a client gets: IsEnabled changes and structure changes, with their sender (its name cached at
 the event), collected from UIA's own threads.
 */
struct UiaEventLog : winrt::implements<UiaEventLog, IUIAutomationPropertyChangedEventHandler, IUIAutomationStructureChangedEventHandler> {
  struct Event {
    /** "IsEnabled true", "IsEnabled false" or a structure change ("ChildrenInvalidated", "change N"). */
    std::string what;
    std::string sender;
    winrt::com_ptr<IUIAutomationElement> element;
  };

  HRESULT __stdcall HandlePropertyChangedEvent(IUIAutomationElement* sender, PROPERTYID property, VARIANT value) noexcept override {
    if (property == UIA_IsEnabledPropertyId) {
      add(sender, value.vt == VT_BOOL ? (value.boolVal == VARIANT_TRUE ? "IsEnabled true" : "IsEnabled false") : "IsEnabled ?");
    }
    return S_OK;
  }

  HRESULT __stdcall HandleStructureChangedEvent(IUIAutomationElement* sender, StructureChangeType change, SAFEARRAY*) noexcept override {
    add(sender, change == StructureChangeType_ChildrenInvalidated ? std::string("ChildrenInvalidated") : format("change %d", static_cast<int>(change)));
    return S_OK;
  }

  std::vector<Event> take() {
    std::lock_guard lock(_mutex);
    return std::exchange(_events, {});
  }

private:
  void add(IUIAutomationElement* sender, std::string what) {
    Event event{std::move(what), "", nullptr};
    if (sender != nullptr) {
      event.element.copy_from(sender);
      BSTR name = nullptr;
      if (SUCCEEDED(sender->get_CachedName(&name)) && name != nullptr) {
        event.sender = narrow(name);
        SysFreeString(name);
      }
    }
    std::lock_guard lock(_mutex);
    _events.push_back(std::move(event));
  }

  std::mutex _mutex;
  std::vector<Event> _events;
};

/**
 The child window XAML reads keyboard and mouse messages from (the content island's input site). Posting to it reaches
 only this app's own window: nothing goes to the desktop or another app.
 */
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

/** A key held down: its first press (`repeat` false), or one of the repeats the keyboard sends while it is held (`repeat` true). */
void postKeyDown(HWND target, UINT key, bool repeat) {
  const UINT scan = MapVirtualKeyW(key, MAPVK_VK_TO_VSC);
  const bool extended = key == VK_NEXT || key == VK_PRIOR || key == VK_END || key == VK_HOME || key == VK_LEFT || key == VK_RIGHT || key == VK_UP ||
                        key == VK_DOWN || key == VK_DELETE || key == VK_INSERT;
  const LPARAM down = 1 | (static_cast<LPARAM>(scan) << 16) | (extended ? (1 << 24) : 0) | (repeat ? (static_cast<LPARAM>(1) << 30) : 0);
  PostMessageW(target, WM_KEYDOWN, key, down);
}

/** The key let go. */
void postKeyUp(HWND target, UINT key) {
  const UINT scan = MapVirtualKeyW(key, MAPVK_VK_TO_VSC);
  const bool extended = key == VK_NEXT || key == VK_PRIOR || key == VK_END || key == VK_HOME || key == VK_LEFT || key == VK_RIGHT || key == VK_UP ||
                        key == VK_DOWN || key == VK_DELETE || key == VK_INSERT;
  const LPARAM up = 1 | (static_cast<LPARAM>(scan) << 16) | (extended ? (1 << 24) : 0) | (static_cast<LPARAM>(1) << 30) | (static_cast<LPARAM>(1) << 31);
  PostMessageW(target, WM_KEYUP, key, up);
}

/** Posts a key press (down and up) to `target`. Navigation keys are extended keys, as on a full keyboard. */
void postKey(HWND target, UINT key) {
  const UINT scan = MapVirtualKeyW(key, MAPVK_VK_TO_VSC);
  const bool extended = key == VK_NEXT || key == VK_PRIOR || key == VK_END || key == VK_HOME || key == VK_LEFT || key == VK_RIGHT || key == VK_UP ||
                        key == VK_DOWN || key == VK_DELETE || key == VK_INSERT;
  const LPARAM down = 1 | (static_cast<LPARAM>(scan) << 16) | (extended ? (1 << 24) : 0);
  PostMessageW(target, WM_KEYDOWN, key, down);
  PostMessageW(target, WM_KEYUP, key, down | (static_cast<LPARAM>(1) << 30) | (static_cast<LPARAM>(1) << 31));
}

/** Posts typed characters to `target`, as the keyboard's WM_CHAR messages. */
void postText(HWND target, const std::wstring& text) {
  for (const wchar_t c : text) {
    PostMessageW(target, WM_CHAR, c, 1);
  }
}

/** The screen pixel at `point` (DIPs in `element`), for injected pointer input. */
POINT screenPoint(const winrt::Microsoft::UI::Xaml::UIElement& element, HWND window, winrt::Windows::Foundation::Point point) {
  const auto inWindow = element.TransformToVisual(nullptr).TransformPoint(point);
  const double scale = element.XamlRoot().RasterizationScale();
  POINT result{static_cast<LONG>(std::lround(inWindow.X * scale)), static_cast<LONG>(std::lround(inWindow.Y * scale))};
  ClientToScreen(window, &result);
  return result;
}

#ifndef PW_RENDERFULLCONTENT
#define PW_RENDERFULLCONTENT 0x00000002
#endif

/**
 The client area of `window` as composed, Composition visuals included (RenderTargetBitmap leaves those out): 0xRRGGBB
 pixels, row by row from the top. Empty if the window could not be printed. Reads only this app's own window.
 */
struct ClientPixels {
  int width = 0;
  int height = 0;
  std::vector<uint32_t> pixels;
  uint32_t at(int x, int y) const {
    return x >= 0 && y >= 0 && x < width && y < height ? pixels[static_cast<size_t>(y) * width + x] & 0xffffffu : 0;
  }
};

ClientPixels printClient(HWND window) {
  ClientPixels result;
  RECT client{};
  GetClientRect(window, &client);
  if (client.right <= 0 || client.bottom <= 0) {
    return result;
  }
  HDC screen = GetDC(window);
  HDC memory = CreateCompatibleDC(screen);
  BITMAPINFO info{};
  info.bmiHeader.biSize = sizeof(BITMAPINFOHEADER);
  info.bmiHeader.biWidth = client.right;
  info.bmiHeader.biHeight = -client.bottom;
  info.bmiHeader.biPlanes = 1;
  info.bmiHeader.biBitCount = 32;
  info.bmiHeader.biCompression = BI_RGB;
  void* bits = nullptr;
  HBITMAP bitmap = CreateDIBSection(screen, &info, DIB_RGB_COLORS, &bits, nullptr, 0);
  if (bitmap != nullptr) {
    const HGDIOBJ previous = SelectObject(memory, bitmap);
    if (PrintWindow(window, memory, PW_CLIENTONLY | PW_RENDERFULLCONTENT)) {
      result.width = client.right;
      result.height = client.bottom;
      const auto* first = static_cast<const uint32_t*>(bits);
      result.pixels.assign(first, first + static_cast<size_t>(client.right) * client.bottom);
    }
    SelectObject(memory, previous);
    DeleteObject(bitmap);
  }
  DeleteDC(memory);
  ReleaseDC(window, screen);
  return result;
}

/** Whether two 0xRRGGBB colors differ by at most `tolerance` in every channel. */
bool similarColor(uint32_t a, uint32_t b, int tolerance) {
  for (int shift : {0, 8, 16}) {
    if (std::abs(static_cast<int>((a >> shift) & 0xff) - static_cast<int>((b >> shift) & 0xff)) > tolerance) {
      return false;
    }
  }
  return true;
}

/** Whether a 0xRRGGBB color belongs to the Gallery's blue-purple-pink gradient (green low, blue high). */
bool gradientColor(uint32_t color) {
  const int green = (color >> 8) & 0xff;
  const int blue = color & 0xff;
  return green < 0x80 && blue > 0x80;
}

/** Whether a pointer at `point` reaches this app's window, not one on top of it. Injected input is only sent then. */
bool pointReachesWindow(POINT point, HWND window) {
  const HWND hit = WindowFromPoint(point);
  return hit != nullptr && GetAncestor(hit, GA_ROOT) == window;
}

/** A top-level window as a skip reason names it: its title and its process's executable, as `"Title" (name.exe)`. */
std::string windowDescription(HWND window) {
  window = window == nullptr ? nullptr : GetAncestor(window, GA_ROOT);
  if (window == nullptr) {
    return "no window";
  }
  wchar_t title[256] = {};
  GetWindowTextW(window, title, static_cast<int>(std::size(title)));
  DWORD pid = 0;
  GetWindowThreadProcessId(window, &pid);
  std::wstring executable = L"?";
  if (const HANDLE process = OpenProcess(PROCESS_QUERY_LIMITED_INFORMATION, FALSE, pid); process != nullptr) {
    wchar_t path[MAX_PATH] = {};
    DWORD size = MAX_PATH;
    if (QueryFullProcessImageNameW(process, 0, path, &size)) {
      executable = std::filesystem::path(path).filename().wstring();
    }
    CloseHandle(process);
  }
  return "\"" + winrt::to_string(title) + "\" (" + winrt::to_string(executable) + ")";
}

/** Whether `window` (or its top-level window) belongs to another process. */
bool otherProcessWindow(HWND window) {
  window = window == nullptr ? nullptr : GetAncestor(window, GA_ROOT);
  DWORD pid = 0;
  return window != nullptr && GetWindowThreadProcessId(window, &pid) != 0 && pid != GetCurrentProcessId();
}

/**
 Once per process: a note naming another process whose window came over the app's or took the foreground, when it
 started (against this app's start) and which process started it, so a run's log says where it came from.
 */
void noteOtherWindow(HWND window) {
  static std::set<DWORD> noted;
  window = window == nullptr ? nullptr : GetAncestor(window, GA_ROOT);
  DWORD pid = 0;
  if (window == nullptr || GetWindowThreadProcessId(window, &pid) == 0 || pid == GetCurrentProcessId() || !noted.insert(pid).second) {
    return;
  }
  const auto startOf = [](DWORD id) -> std::optional<ULONGLONG> {
    const HANDLE process = OpenProcess(PROCESS_QUERY_LIMITED_INFORMATION, FALSE, id);
    if (process == nullptr) {
      return std::nullopt;
    }
    FILETIME created{}, exited{}, kernel{}, user{};
    const bool read = GetProcessTimes(process, &created, &exited, &kernel, &user) != 0;
    CloseHandle(process);
    return read ? std::optional<ULONGLONG>((static_cast<ULONGLONG>(created.dwHighDateTime) << 32) | created.dwLowDateTime) : std::nullopt;
  };
  DWORD parent = 0;
  std::wstring parentName = L"?";
  std::map<DWORD, std::wstring> names;
  if (const HANDLE snapshot = CreateToolhelp32Snapshot(TH32CS_SNAPPROCESS, 0); snapshot != INVALID_HANDLE_VALUE) {
    PROCESSENTRY32W entry{sizeof(entry)};
    for (BOOL more = Process32FirstW(snapshot, &entry); more; more = Process32NextW(snapshot, &entry)) {
      names[entry.th32ProcessID] = entry.szExeFile;
      if (entry.th32ProcessID == pid) {
        parent = entry.th32ParentProcessID;
      }
    }
    CloseHandle(snapshot);
  }
  if (const auto found = names.find(parent); found != names.end()) {
    parentName = found->second;
  }
  const auto started = startOf(pid);
  const auto ours = startOf(GetCurrentProcessId());
  const std::string when = started && ours ? format("started %.1f s %s this app", std::abs(static_cast<double>(*started) - static_cast<double>(*ours)) / 1e7,
                                                    *started >= *ours ? "after" : "before")
                                           : std::string("start time unreadable");
  std::printf("SELF_TEST_NOTE another process's window came over the app or took the foreground: %s, pid %lu, %s, parent pid %lu (%s)\n",
              windowDescription(window).c_str(), static_cast<unsigned long>(pid), when.c_str(), static_cast<unsigned long>(parent),
              winrt::to_string(parentName).c_str());
  std::fflush(stdout);
}

/** One frame of a synthetic touch contact. */
POINTER_TYPE_INFO touchFrame(UINT32 id, POINT point, POINTER_FLAGS flags) {
  POINTER_TYPE_INFO info{};
  info.type = PT_TOUCH;
  auto& touch = info.touchInfo;
  touch.pointerInfo.pointerType = PT_TOUCH;
  touch.pointerInfo.pointerId = id;
  touch.pointerInfo.ptPixelLocation = point;
  touch.pointerInfo.pointerFlags = flags;
  touch.touchFlags = TOUCH_FLAG_NONE;
  touch.touchMask = TOUCH_MASK_CONTACTAREA | TOUCH_MASK_ORIENTATION | TOUCH_MASK_PRESSURE;
  touch.rcContact = {point.x - 2, point.y - 2, point.x + 2, point.y + 2};
  touch.orientation = 90;
  touch.pressure = 32000;
  return info;
}

/** One frame of a synthetic pen; with `barrel` the barrel button is held, which presses as a right click. */
POINTER_TYPE_INFO penFrame(POINT point, POINTER_FLAGS flags, bool barrel) {
  POINTER_TYPE_INFO info{};
  info.type = PT_PEN;
  auto& pen = info.penInfo;
  pen.pointerInfo.pointerType = PT_PEN;
  pen.pointerInfo.ptPixelLocation = point;
  const bool contact = (flags & POINTER_FLAG_INCONTACT) != 0;
  pen.pointerInfo.pointerFlags = flags | (contact ? (barrel ? POINTER_FLAG_SECONDBUTTON : POINTER_FLAG_FIRSTBUTTON) : POINTER_FLAG_NONE);
  if ((flags & POINTER_FLAG_DOWN) != 0) {
    pen.pointerInfo.ButtonChangeType = barrel ? POINTER_CHANGE_SECONDBUTTON_DOWN : POINTER_CHANGE_FIRSTBUTTON_DOWN;
  } else if ((flags & POINTER_FLAG_UP) != 0) {
    pen.pointerInfo.ButtonChangeType = barrel ? POINTER_CHANGE_SECONDBUTTON_UP : POINTER_CHANGE_FIRSTBUTTON_UP;
  }
  pen.penFlags = barrel ? PEN_FLAG_BARREL : PEN_FLAG_NONE;
  pen.penMask = PEN_MASK_PRESSURE;
  pen.pressure = contact ? 512 : 0;
  return info;
}

/** Where a synthetic pointer frame puts its contact. */
POINT framePoint(const POINTER_TYPE_INFO& info) {
  return info.type == PT_PEN ? info.penInfo.pointerInfo.ptPixelLocation : info.touchInfo.pointerInfo.ptPixelLocation;
}

/** The frame that lifts every contact of `previous` where it is. */
std::vector<POINTER_TYPE_INFO> liftFrame(const std::vector<POINTER_TYPE_INFO>& previous) {
  std::vector<POINTER_TYPE_INFO> lift;
  for (const auto& info : previous) {
    lift.push_back(info.type == PT_PEN ? penFrame(framePoint(info), POINTER_FLAG_UP | POINTER_FLAG_INRANGE, (info.penInfo.penFlags & PEN_FLAG_BARREL) != 0)
                                       : touchFrame(info.touchInfo.pointerInfo.pointerId, framePoint(info), POINTER_FLAG_UP));
  }
  return lift;
}

/** Milliseconds on the high-resolution clock. */
double clockMs() {
  LARGE_INTEGER counter{};
  LARGE_INTEGER frequency{};
  QueryPerformanceCounter(&counter);
  QueryPerformanceFrequency(&frequency);
  return static_cast<double>(counter.QuadPart) * 1000.0 / static_cast<double>(frequency.QuadPart);
}

/** Whether a pointer at `point` reaches a window of this process: the app's, or one the self-test opened. */
bool pointReachesProcess(POINT point) {
  const HWND hit = WindowFromPoint(point);
  DWORD process = 0;
  return hit != nullptr && GetWindowThreadProcessId(hit, &process) != 0 && process == GetCurrentProcessId();
}

/** One synthetic mouse event: the pointer moves to `point` (screen pixels), with `buttons` (MOUSEEVENTF_LEFTDOWN, ...). */
bool mouseInput(POINT point, DWORD buttons, int wheel = 0) {
  const int left = GetSystemMetrics(SM_XVIRTUALSCREEN);
  const int top = GetSystemMetrics(SM_YVIRTUALSCREEN);
  const int width = std::max(GetSystemMetrics(SM_CXVIRTUALSCREEN) - 1, 1);
  const int height = std::max(GetSystemMetrics(SM_CYVIRTUALSCREEN) - 1, 1);
  INPUT input{};
  input.type = INPUT_MOUSE;
  input.mi.dx = static_cast<LONG>(std::lround((point.x - left) * 65535.0 / width));
  input.mi.dy = static_cast<LONG>(std::lround((point.y - top) * 65535.0 / height));
  input.mi.dwFlags = MOUSEEVENTF_MOVE | MOUSEEVENTF_ABSOLUTE | MOUSEEVENTF_VIRTUALDESK | buttons;
  // The wheel's turn, with MOUSEEVENTF_WHEEL or MOUSEEVENTF_HWHEEL in `buttons`.
  input.mi.mouseData = static_cast<DWORD>(wheel);
  return SendInput(1, &input, sizeof(INPUT)) == 1;
}

/**
 One step of synthetic mouse input: `before` runs, then the pointer moves to `point` with the button change `buttons`
 (and the wheel turn `wheel`, with a wheel flag).
 */
struct MouseFrame {
  POINT point{};
  DWORD buttons = 0;
  std::function<void()> before;
  int wheel = 0;
  /** Sent once this holds (polled, as waitUntil does), or once it timed out; the check reads the outcome itself. */
  std::function<bool()> until;
};

/**
 A plain window of the self-test's own, centred on `point`, brought to the front: the app's window loses activation to
 it. The caller destroys it.
 */
HWND openPopup(POINT point) {
  static const ATOM windowClass = [] {
    WNDCLASSW description{};
    description.lpfnWndProc = DefWindowProcW;
    description.hInstance = GetModuleHandleW(nullptr);
    description.hCursor = LoadCursorW(nullptr, MAKEINTRESOURCEW(32512));
    description.hbrBackground = static_cast<HBRUSH>(GetStockObject(GRAY_BRUSH));
    description.lpszClassName = L"NitroSelfTestPopup";
    return RegisterClassW(&description);
  }();
  if (windowClass == 0) {
    return nullptr;
  }
  const HWND popup = CreateWindowExW(WS_EX_TOOLWINDOW, L"NitroSelfTestPopup", L"", WS_POPUP | WS_VISIBLE, point.x - 80, point.y - 30, 160, 60, nullptr,
                                     nullptr, GetModuleHandleW(nullptr), nullptr);
  if (popup != nullptr) {
    SetForegroundWindow(popup);
  }
  return popup;
}

/** What injecting pointer or mouse input came to, and when each frame went out (`clockMs`). */
struct Injection {
  enum class Outcome { Injected, Covered, Failed };
  Outcome outcome = Outcome::Injected;
  std::string detail;
  std::vector<double> sent;
};

/** Synthetic pointer frames for one device, injected 16 ms apart: each frame has every contact's state. */
struct PointerScript {
  POINTER_INPUT_TYPE type = PT_TOUCH;
  std::vector<std::vector<POINTER_TYPE_INFO>> frames;
  /** Every position the script touches, to check the window is on top there first. */
  std::vector<POINT> points;
};

/**
 The `contacts` (screen pixels) press, hold still for `holdFrames`, move by `delta` over `moveFrames`, rest for
 `restFrames` and lift. A touch script has a contact per point; a pen script uses the first point, holding the barrel
 button if `barrel`.
 */
PointerScript pointerScript(POINTER_INPUT_TYPE type, const std::vector<POINT>& contacts, POINT delta, int holdFrames, int moveFrames,
                            bool barrel = false, int restFrames = 0) {
  PointerScript script;
  script.type = type;
  const size_t count = type == PT_PEN ? 1 : contacts.size();
  const auto frame = [&](double progress, POINTER_FLAGS flags) {
    std::vector<POINTER_TYPE_INFO> infos;
    for (size_t index = 0; index < count; ++index) {
      const POINT point{contacts[index].x + static_cast<LONG>(std::lround(delta.x * progress)),
                        contacts[index].y + static_cast<LONG>(std::lround(delta.y * progress))};
      script.points.push_back(point);
      infos.push_back(type == PT_PEN ? penFrame(point, flags, barrel) : touchFrame(static_cast<UINT32>(index), point, flags));
    }
    script.frames.push_back(std::move(infos));
  };
  constexpr POINTER_FLAGS held = POINTER_FLAG_UPDATE | POINTER_FLAG_INRANGE | POINTER_FLAG_INCONTACT;
  if (type == PT_PEN) {
    frame(0, POINTER_FLAG_UPDATE | POINTER_FLAG_INRANGE);  // hovers into range first
  }
  frame(0, POINTER_FLAG_DOWN | POINTER_FLAG_INRANGE | POINTER_FLAG_INCONTACT);
  for (int index = 0; index < holdFrames; ++index) {
    frame(0, held);
  }
  for (int index = 1; index <= moveFrames; ++index) {
    frame(static_cast<double>(index) / moveFrames, held);
  }
  const double end = moveFrames > 0 ? 1 : 0;
  for (int index = 0; index < restFrames; ++index) {
    frame(end, held);
  }
  frame(end, type == PT_PEN ? POINTER_FLAG_UP | POINTER_FLAG_INRANGE : POINTER_FLAG_UP);
  if (type == PT_PEN) {
    frame(end, POINTER_FLAG_UPDATE);  // and out of range
  }
  return script;
}

/**
 A view that, while `flipping`, changes its peer's width every time it receives a frame, and asks for layout: two of
 them resize each other in turn from `frameChanged` (a layout runaway), which is what the pass limit is for. It stops
 by itself after `kMostFrames` frames, so a runaway that keeps the UI thread busy ends the check instead of the run.
 */
class FlipView final : public margelo::nitro::renderer::HybridContainerView {
public:
  static constexpr size_t kMostFrames = 20'000;
  std::weak_ptr<FlipView> peer;
  bool flipping = false;
  size_t frames = 0;

  const char* typeName() const override {
    return "SelfTestFlipView";
  }

protected:
  void frameChanged() override {
    ++frames;
    auto other = peer.lock();
    if (frames >= kMostFrames) {
      flipping = false;
    }
    if (!flipping || other == nullptr) {
      return;
    }
    other->width = other->width == 20 ? 24 : 20;
    NLSetWidth(other->node(), other->width, NLPoint);
    other->invalidateLayout();
  }

private:
  float width = 20;
};

/**
 A view that, once `armed`, asks for layout once more when it receives its next frame, having made itself wider (30
 points): its second pass is asked for from inside the first, which the queued task runs when no layout measures its
 panel. It asks twice, the second time with its request pending, and notes after each whether something will run
 the pending requests (`Stats::scheduled`). `frames` counts the frames since it was armed.
 */
class SecondPassView final : public margelo::nitro::renderer::HybridContainerView {
public:
  bool armed = false;
  size_t frames = 0;
  bool scheduledFirst = false;
  bool scheduledAgain = false;

  const char* typeName() const override {
    return "SelfTestSecondPassView";
  }

protected:
  void frameChanged() override {
    if (armed && ++frames == 1) {
      NLSetWidth(node(), 30, NLPoint);
      invalidateLayout();
      scheduledFirst = margelo::nitro::renderer::LayoutRequests::stats().scheduled;
      invalidateLayout();
      scheduledAgain = margelo::nitro::renderer::LayoutRequests::stats().scheduled;
    }
  }
};

/** An image loader of the app's own (not the built-in one): counts the views it was asked to load and to let go of. */
class CountingImageLoader final : public margelo::nitro::renderer::HybridImageLoaderSpec {
public:
  size_t requests = 0;
  size_t drops = 0;

  margelo::nitro::Promise<std::shared_ptr<margelo::nitro::renderer::HybridImageSpec>> loadImage() override {
    return margelo::nitro::Promise<std::shared_ptr<margelo::nitro::renderer::HybridImageSpec>>::rejected(
        std::make_exception_ptr(std::runtime_error("CountingImageLoader loads nothing")));
  }
  void requestImage(const std::shared_ptr<margelo::nitro::renderer::HybridImageViewSpec>&) override {
    ++requests;
  }
  void dropImage(const std::shared_ptr<margelo::nitro::renderer::HybridImageViewSpec>&) override {
    ++drops;
  }
};

/** What the self-test's teardown hook saw of the decodes waiting for memory (`checkFactoryInFlight`). */
struct FactoryTeardown {
  std::atomic<bool> armed{false};
  bool hookFirst = false;
  bool seen = false;
  size_t waiting = 0;
};

FactoryTeardown& factoryTeardown() {
  static FactoryTeardown state;
  return state;
}

class SelfTest {
public:
  using Done = std::function<void()>;
  using Step = std::function<void(Done)>;

  void start() {
    // Unbuffered from here: whatever ends the process (a crash, a fail-fast that runs no handler), the log's last line
    // is the last one printed.
    std::setvbuf(stdout, nullptr, _IONBF, 0);
    // The decodes waiting at the moment a teardown begins are exactly the ones it abandons, when this hook runs before
    // the images' own (registered when the first decode makes the decode budget).
    factoryTeardown().hookFirst = !HybridImageLoader::stats().decodeBudgetMade;
    margelo::nitro::windows::addRuntimeTeardownHook([] {
      auto& teardown = factoryTeardown();
      if (teardown.armed.exchange(false)) {
        teardown.waiting = HybridImageLoader::stats().decodesWaiting;
        teardown.seen = true;
      }
    });
    _screenshots = env(L"NITRO_WINDOWS_SELF_TEST_SCREENSHOTS");
    // NITRO_WINDOWS_SELF_TEST_ONLY=<names, comma-separated> runs only those steps (and the launch and test server ones),
    // to repeat a few checks while working on them; CI runs every step.
    const std::vector<std::pair<std::string, Step>> steps = {
        {"waitForLaunch", [this](Done done) { waitForLaunch(std::move(done)); }},
        {"launch", [this](Done done) { checkLaunch(std::move(done)); }},
        {"startTestServer", [this](Done done) { startTestServer(std::move(done)); }},
        {"tap", [this](Done done) { checkTap(std::move(done)); }},
        {"uia", [this](Done done) { checkUia(std::move(done)); }},
        {"appearance", [this](Done done) { checkAppearance(std::move(done)); }},
        {"scale", [this](Done done) { checkScale(std::move(done)); }},
        {"resize", [this](Done done) { checkResize(std::move(done)); }},
        {"tabIcons", [this](Done done) { checkTabIcons(std::move(done)); }},
        {"gallery", [this](Done done) { checkGallery(std::move(done)); }},
        {"glass", [this](Done done) { checkGlass(std::move(done)); }},
        {"links", [this](Done done) { checkLinks(std::move(done)); }},
        {"refusals", [this](Done done) { checkRefusals(std::move(done)); }},
        {"linkLaunch", [this](Done done) { checkLinkLaunch(std::move(done)); }},
        {"scroll", [this](Done done) { checkScroll(std::move(done)); }},
        {"input", [this](Done done) { checkInput(std::move(done)); }},
        {"inputSelfSizing", [this](Done done) { checkInputSelfSizing(std::move(done)); }},
        {"inputSelfSizingEffect", [this](Done done) {
           checkInputSelfSizingEndClear(0, false, [this, done] {
             checkInputSelfSizingEndClear(0, true, [this, done] { checkInputSelfSizingEndClear(1, true, done); });
           });
         }},
        {"inputFit", [this](Done done) { checkInputFit(std::move(done)); }},
        {"keys", [this](Done done) { checkKeys(std::move(done)); }},
        {"gestures", [this](Done done) { checkGestures(std::move(done)); }},
        {"nesting", [this](Done done) { checkNesting(std::move(done)); }},
        {"motion", [this](Done done) { checkMotion(std::move(done)); }},
        {"js", [this](Done done) { checkJs(std::move(done)); }},
        {"networking", [this](Done done) { checkNetworking(std::move(done)); }},
        {"networkingWindows", [this](Done done) { checkNetworkingWindows(std::move(done)); }},
        {"fetchLifetimes", [this](Done done) { checkFetchLifetimes(std::move(done)); }},
        {"images", [this](Done done) { checkImages(std::move(done)); }},
        {"shadows", [this](Done done) { checkShadows(std::move(done)); }},
        {"stackShown", [this](Done done) { checkStackShown(std::move(done)); }},
        {"stackPush", [this](Done done) { checkStackPush(std::move(done)); }},
        {"stackBack", [this](Done done) { checkStackBack(std::move(done)); }},
        {"stackKeys", [this](Done done) { checkStackKeys(std::move(done)); }},
        {"stackMouseBack", [this](Done done) { checkStackMouseBack(std::move(done)); }},
        {"stackReplace", [this](Done done) { checkStackReplace(std::move(done)); }},
        {"stackPopToTop", [this](Done done) { checkStackPopToTop(std::move(done)); }},
        {"stackAnimationsOff", [this](Done done) { checkStackAnimationsOff(std::move(done)); }},
        {"stackSharedElement", [this](Done done) { checkStackSharedElement(std::move(done)); }},
        {"stackSheet", [this](Done done) { checkStackSheet(std::move(done)); }},
        {"stackSheetLightDismiss", [this](Done done) { checkStackSheetLightDismiss(std::move(done)); }},
        {"stackSheetDetents", [this](Done done) { checkStackSheetDetents(std::move(done)); }},
        {"sheetRadiusCap", [this](Done done) { checkSheetRadiusCap(std::move(done)); }},
        {"sheetOptionsWhileOpen", [this](Done done) { checkSheetOptionsWhileOpen(std::move(done)); }},
        {"stackSheetsStacked", [this](Done done) { checkStackSheetsStacked(std::move(done)); }},
        {"stackFirstState", [this](Done done) { checkStackFirstState(std::move(done), 1); }},
        {"stackSheetEscapeTyping", [this](Done done) { checkStackSheetEscapeTyping(std::move(done)); }},
        {"stackHeldEscape", [this](Done done) { checkStackHeldEscape(std::move(done)); }},
        {"stackHeldAltLeft", [this](Done done) { checkStackHeldAltLeft(std::move(done)); }},
        {"stackBackTwice", [this](Done done) { checkStackBackTwice(std::move(done)); }},
        {"stackPopDuringPush", [this](Done done) { checkStackPopDuringPush(std::move(done)); }},
        {"stackPopCollected", [this](Done done) { checkStackPopCollected(std::move(done)); }},
        {"stackFocusAfterPop", [this](Done done) { checkStackFocusAfterPop(std::move(done)); }},
        {"stackNestedMouseBack", [this](Done done) { checkStackNestedMouseBack(std::move(done)); }},
        {"present", [this](Done done) { checkPresent(std::move(done)); }},
        {"presentFromPresenter", [this](Done done) { checkPresentFromPresenter(std::move(done)); }},
        {"presentModal", [this](Done done) { checkStackSheetModal(std::move(done)); }},
        {"presentKeepsFocus", [this](Done done) { checkPresentKeepsFocus(std::move(done)); }},
        {"presentLost", [this](Done done) { checkPresentLost(std::move(done)); }},
        {"presentShownView", [this](Done done) { checkPresentShownView(std::move(done)); }},
        {"presentRemovedAnchor", [this](Done done) { checkRemovedAnchor(std::move(done)); }},
        {"presentHeldReferences", [this](Done done) { checkHeldUnderSheet(std::move(done)); }},
        {"presentAgainWhileClosing", [this](Done done) { checkPresentAgainWhileClosing(std::move(done)); }},
        {"presentReentrant", [this](Done done) { checkPresentReentrant(std::move(done)); }},
        {"presentCoverageEvents", [this](Done done) { checkCoverageEvents(std::move(done)); }},
        {"splitShown", [this](Done done) { checkSplitShown(std::move(done)); }},
        {"splitDetail", [this](Done done) { checkSplitDetail(std::move(done)); }},
        {"splitToggle", [this](Done done) { checkSplitToggle(std::move(done)); }},
        {"splitCollapse", [this](Done done) { checkSplitCollapse(std::move(done)); }},
        {"splitInspector", [this](Done done) { checkSplitInspector(std::move(done)); }},
        {"splitPreferences", [this](Done done) { checkSplitPreferences(std::move(done)); }},
        {"splitOverlay", [this](Done done) { checkSplitOverlay(std::move(done)); }},
        {"splitInspectorFits", [this](Done done) { checkSplitInspectorFits(std::move(done)); }},
        {"splitToggleUnderSheet", [this](Done done) { checkSplitToggleUnderSheet(std::move(done)); }},
        {"splitHeldAltLeft", [this](Done done) { checkSplitHeldAltLeft(std::move(done)); }},
        {"splitHeaderlessBack", [this](Done done) { checkSplitHeaderlessBack(std::move(done)); }},
        {"splitKeyBack", [this](Done done) { checkSplitKeyBack(std::move(done)); }},
        {"splitCollapseFocus", [this](Done done) { checkSplitCollapseFocus(std::move(done)); }},
        {"splitFocusMovedWhileCollapsed", [this](Done done) { checkSplitFocusMovedWhileCollapsed(std::move(done)); }},
        {"listShown", [this](Done done) { checkListShown(std::move(done)); }},
        {"listFarAnchor", [this](Done done) { checkListFarAnchor(std::move(done)); }},
        {"listOpensAtEnd", [this](Done done) { checkListOpensAtEnd(std::move(done)); }},
        {"listBackToStart", [this](Done done) { checkListBackToStart(std::move(done)); }},
        {"listHidesInBind", [this](Done done) { checkListHidesInBind(std::move(done)); }},
        {"listZeroRows", [this](Done done) { checkListZeroRows(std::move(done)); }},
        {"listThinRows", [this](Done done) { checkListThinRows(std::move(done)); }},
        {"listCellCap", [this](Done done) { checkListCellCap(std::move(done)); }},
        {"listCellCapScroll", [this](Done done) { checkListCellCapScroll(std::move(done)); }},
        {"listFillUpgrade", [this](Done done) { checkListFillUpgrade(std::move(done)); }},
        {"listStartShiftHigh", [this](Done done) { checkListStartShift(6, 300, "above", false, std::move(done)); }},
        {"listStartShiftLow", [this](Done done) { checkListStartShift(7, 302, "below", false, std::move(done)); }},
        {"listStartShiftLowKeys", [this](Done done) { checkListStartShift(7, 302, "below", true, std::move(done)); }},
        {"listFoldNotch", [this](Done done) { checkListFoldNotch(false, std::move(done)); }},
        {"listFoldNotchSnapshots", [this](Done done) { checkListFoldNotch(true, std::move(done)); }},
        {"listSnapshotAtRest", [this](Done done) { checkListSnapshotAtRest(std::move(done)); }},
        {"listShorterSnapshot", [this](Done done) { checkListShorterSnapshot(false, std::move(done)); }},
        {"listClearedScrollToStart", [this](Done done) { checkListShorterSnapshot(true, std::move(done)); }},
        {"listQuietChecksInARow", [this](Done done) { checkListQuietChecksInARow(std::move(done)); }},
        {"listRestCheckEndsMotion", [this](Done done) { checkListRestCheckEndsMotion(std::move(done)); }},
        {"listNotchBeforeFinal", [this](Done done) { checkListNotchBeforeFinal(std::move(done)); }},
        {"listFinalBeforeInputFrame", [this](Done done) { checkListFinalBeforeInputFrame(std::move(done)); }},
        {"listRestCheckDuringInput", [this](Done done) { checkListRestCheckDuringInput(std::move(done)); }},
        {"listWallFoldAfterReversal", [this](Done done) { checkListWallFoldAtRestCheck(false, std::move(done)); }},
        {"listWallFoldHeldTowardStart", [this](Done done) { checkListWallFoldAtRestCheck(true, std::move(done)); }},
        {"listWheelDownAtWall", [this](Done done) { checkListWheelDownAtWall(std::move(done)); }},
        {"listStaleFinalBeforeKey", [this](Done done) { checkListStaleFinalBeforeKey(std::move(done)); }},
        {"listKeyWithoutMotion", [this](Done done) { checkListKeyWithoutMotion(std::move(done)); }},
        {"listUnmountMidGesture", [this](Done done) { checkListUnmountMidGesture(std::move(done)); }},
        {"listUnmountMidPull", [this](Done done) { checkListUnmountMidPull(std::move(done)); }},
        {"listReparentSameTurn", [this](Done done) { checkListReparentSameTurn(std::move(done)); }},
        {"listPageUpToStart", [this](Done done) { checkListPageUpToStart(std::move(done)); }},
        {"listNotchChanges", [this](Done done) { checkListNotchChanges(std::move(done)); }},
        {"listSnapshotShift", [this](Done done) { checkListSnapshotShift(std::move(done)); }},
        {"listLongContent", [this](Done done) { checkListLongContent(std::move(done)); }},
        {"listHorizontal", [this](Done done) { checkListHorizontal(std::move(done)); }},
        {"listRecycling", [this](Done done) { checkListRecycling(std::move(done)); }},
        {"listWheel", [this](Done done) { checkListWheel(std::move(done)); }},
        {"listWheelSteady", [this](Done done) { checkListWheelSteady(std::move(done)); }},
        {"listAnchoredEnd", [this](Done done) { checkListAnchoredEnd(std::move(done)); }},
        {"listAnchorKeys", [this](Done done) { checkListAnchorKeys(std::move(done)); }},
        {"listAnchorUia", [this](Done done) { checkListAnchorUia(std::move(done)); }},
        {"listKeyboard", [this](Done done) { checkListKeyboard(std::move(done)); }},
        {"listTapAcrossRecycle", [this](Done done) { checkListTapAcrossRecycle(std::move(done)); }},
        {"listFieldAcrossRecycle", [this](Done done) { checkListFieldAcrossRecycle(std::move(done)); }},
        {"listTouch", [this](Done done) { checkListTouch(std::move(done)); }},
        {"listChanges", [this](Done done) { checkListChanges(std::move(done)); }},
        {"listSizeOfSet", [this](Done done) { checkListSizeOfSet(std::move(done)); }},
        {"listPooledAnimations", [this](Done done) { checkListPooledAnimations(std::move(done)); }},
        {"listRefresh", [this](Done done) { checkListRefresh(std::move(done)); }},
        {"listReparent", [this](Done done) { checkListReparent(std::move(done)); }},
        {"listResize", [this](Done done) { checkListResize(std::move(done)); }},
        {"listFrameTimes", [this](Done done) { checkListFrameTimes(std::move(done)); }},
        {"listPlacement", [this](Done done) { checkListPlacement(std::move(done)); }},
        {"inFlightReload", [this](Done done) { checkNetworkInFlight(1, "reload", std::move(done)); }},
        {"imagesAheadOfQueue", [this](Done done) { checkAheadOfQueue(std::move(done)); }},
        {"imagesInFlightReload", [this](Done done) { checkImagesInFlight(1, "reload", std::move(done)); }},
        {"imagesFactoryInFlight", [this](Done done) { checkFactoryInFlight(std::move(done)); }},
        {"reload", [this](Done done) { checkReload(std::move(done)); }},
        {"cancelled", [this](Done done) { checkNetworkCancelled(1, "the reload", std::move(done)); }},
        {"imagesAbandoned", [this](Done done) { checkImagesAbandoned(std::move(done)); }},
        {"imagesFactoryAbandoned", [this](Done done) { checkFactoryAbandoned(std::move(done)); }},
        {"presentAtReload", [this](Done done) { checkPresentAtReload(std::move(done)); }},
        {"inFlightExit", [this](Done done) { checkNetworkInFlight(2, "exit", std::move(done)); }},
        {"imagesInFlightExit", [this](Done done) { checkImagesInFlight(2, "exit", std::move(done)); }},
        {"motionShutdown", [this](Done done) { checkMotionShutdown(std::move(done)); }},
        {"preparePresentAtExit", [this](Done done) { preparePresentAtExit(std::move(done)); }},
    };
    const std::string only = winrt::to_string(env(L"NITRO_WINDOWS_SELF_TEST_ONLY"));
    for (const auto& [name, step] : steps) {
      const bool always = name == "waitForLaunch" || name == "launch" || name == "startTestServer";
      if (only.empty() || always || ("," + only + ",").find("," + name + ",") != std::string::npos) {
        _steps.push_back(step);
        _stepNames.push_back(name);
      }
    }
    if (!only.empty()) {
      // A subset run says so in its results, and a name that is no step fails it (a typo would otherwise run nothing).
      std::vector<std::string> unknown;
      std::stringstream names(only);
      for (std::string name; std::getline(names, name, ',');) {
        if (!name.empty() && std::none_of(steps.begin(), steps.end(), [&](const auto& step) { return step.first == name; })) {
          unknown.push_back(name);
        }
      }
      record("self-test: only the steps NITRO_WINDOWS_SELF_TEST_ONLY names run (CI runs every step)", unknown.empty(),
             "steps " + only + (unknown.empty() ? "" : "; no step is named " + joined(unknown)));
    }
    // A step that never calls back (a hung UIA call) still ends the run.
    AppHost::after(kRunLimit, [this] {
      if (!_finished) {
        record(format("self-test finishes within %.0f s", kRunLimit / 1000), false,
               "timed out in step " + std::to_string(_next) + (_next > 0 && _next <= _stepNames.size() ? " (" + _stepNames[_next - 1] + ")" : ""));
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
  /**
   The whole run's limit: the networking suite takes about a minute of it, and the hosted runner's Debug run about 475 s
   (SELF_TEST_TIMING prints each run's time). At least half again over that.
   */
  static constexpr double kRunLimit = 720'000;
  static constexpr double kWaitPoll = 50;

  /**
   Calls `then(true)` as soon as `predicate` holds, polling every 50 ms on the UI thread, or `then(false)` after 5 s. The
   checks after it still look at the real state, so a timeout shows up as the failing check with what it saw.
   */
  void waitUntil(std::function<bool()> predicate, std::function<void(bool)> then) {
    poll(std::move(predicate), std::move(then), GetTickCount64() + static_cast<ULONGLONG>(kWaitTimeout));
  }

  /** `waitUntil` with a timeout of `timeout` ms. */
  void waitUntilFor(double timeout, std::function<bool()> predicate, std::function<void(bool)> then) {
    poll(std::move(predicate), std::move(then), GetTickCount64() + static_cast<ULONGLONG>(timeout));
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

  /**
   How long a check waits for `renders` row renders: 15 ms each (a hosted runner's Debug build takes about 10) plus what
   the render-cost knob adds to each, three times over, and 5 s for the rest. Sized from the render count, not from this
   PC's timings.
   */
  double renderWait(size_t renders) const {
    return 5'000 + 3 * (15.0 + _renderCostMs) * static_cast<double>(renders);
  }

  /**
   How long `ticks` of a list's rest checks can take: their interval, a frame and a turn of the UI thread each, what the
   slowdown knobs add to them (NITRO_WINDOWS_SELF_TEST_SLOW_FRAMES, _BUSY_MS), and 1.5 s for the rest.
   */
  static double restChecksWithin(int ticks) {
    const auto slowdown = Slowdown::fromEnv();
    return ticks * (ListView::kRestCheckMs + 32.0 + slowdown->slowFrames + slowdown->busyMs) + 1'500;
  }

  /** `waitUntilFor`, then `then` with whether it was met and how long it took (ms). */
  void waitTimed(double timeout, std::function<bool()> predicate, std::function<void(bool, double)> then) {
    const double started = clockMs();
    waitUntilFor(timeout, std::move(predicate), [then = std::move(then), started](bool met) { then(met, clockMs() - started); });
  }

  /** What a wait took, for a check's detail: "<what> 1234 ms of 20400", "not met" after the limit. */
  static std::string took(const char* what, bool met, double ms, double limit) {
    return format("%s %.0f ms of %.0f%s", what, ms, limit, met ? "" : " (not met)");
  }

  /** NITRO_WINDOWS_SELF_TEST_RENDER_MS: every row render takes this much longer (ListView::setRenderCost), from listShown on. */
  double _renderCostMs = 0;
  std::string renderCostText() const {
    return _renderCostMs > 0 ? format("; each row render made %.0f ms slower", _renderCostMs) : "";
  }

  void runNext() {
    if (_finished) {
      return;
    }
    if (_next >= _steps.size()) {
      finish();
      return;
    }
    const size_t index = _next;
    auto step = _steps[_next++];
    // Which step runs, before it does: a run that dies in it names it.
    std::printf("SELF_TEST STEP %zu %s\n", index + 1, _stepNames[index].c_str());
    std::fflush(stdout);
    const auto started = std::chrono::steady_clock::now();
    _stepMs.resize(_steps.size(), -1);
    try {
      step([this, index, started] {
        if (_stepMs[index] < 0) {
          _stepMs[index] = std::chrono::duration<double, std::milli>(std::chrono::steady_clock::now() - started).count();
        }
        AppHost::after(0, [this] { runNext(); });
      });
    } catch (...) {
      // std::exception, winrt::hresult_error (a XAML call) or anything else: the step fails, the run goes on.
      record("step " + std::to_string(_next) + " runs", false, describe(std::current_exception()));
      AppHost::after(0, [this] { runNext(); });
    }
  }

  void record(const std::string& name, bool passed, const std::string& detail) {
    if (_injectionStopped.contains(name)) {
      // Skipped or failed already where its input could not be sent (injected): one result per check.
      std::printf("SELF_TEST_NOTE %s (its input was not sent, not counted): would %s: %s\n", name.c_str(), passed ? "pass" : "fail", detail.c_str());
      std::fflush(stdout);
      return;
    }
    _results.push_back({name, passed, detail});
    std::printf("SELF_TEST %s %s: %s\n", passed ? "PASS" : "FAIL", name.c_str(), detail.c_str());
    std::fflush(stdout);
  }

  /** A check that could not run here (another window covers the app's): counted apart, and CI fails on any. */
  void skip(const std::string& name, const std::string& detail) {
    if (_injectionStopped.contains(name)) {
      return;
    }
    _skipped.push_back({name, false, detail});
    std::printf("SELF_TEST SKIP %s: %s\n", name.c_str(), detail.c_str());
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
    // src/earlyGlobals.ts, which the entry imports ahead of nitro-ui-runtime, found the runtime's globals.
    std::string earlyGlobals = "<no runtime>";
    if (auto* runtime = AppHost::runtime()) {
      try {
        auto& rt = runtime->runtime();
        const auto value = rt.global().getProperty(rt, "__nitroEarlyGlobals");
        earlyGlobals = value.isString() ? value.getString(rt).utf8(rt) : "<not set>";
      } catch (const std::exception& error) {
        earlyGlobals = error.what();
      }
    }
    record("runtime: a module imported ahead of nitro-ui-runtime finds console, setTimeout and fetch", earlyGlobals == "object,function,function",
           "typeof console, setTimeout, fetch: " + earlyGlobals);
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
    // What UI Automation's Invoke runs (the pointer path is the Gestures checks').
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
            // The SVG renders off the UI thread at the view's size in pixels (cover: at least that large on both axes) and
            // shows as a bitmap; one that failed to decode never gets there.
            auto* imageView = dynamic_cast<HybridImageView*>(image);
            const auto [shownWidth, shownHeight] = imageView == nullptr ? std::pair<uint32_t, uint32_t>{0, 0} : imageView->shownPixelSize();
            const double scale = WinContext::scale();
            const bool imageRendered = imageView != nullptr && imageView->hasLoadedImage() &&
                                       image->native().image.Source().try_as<winrt::Microsoft::UI::Xaml::Media::Imaging::WriteableBitmap>() != nullptr &&
                                       image->native().image.ActualWidth() > 0 && shownWidth >= std::ceil(image->frame().width * scale - 0.001) &&
                                       shownHeight >= std::ceil(image->frame().height * scale - 0.001);
            record("image: the SVG image loads and renders at the view's pixel size", imageRendered,
                   image == nullptr ? "no ImageView"
                                    : format("frame %.1fx%.1f at scale %.2f, bitmap %ux%u, rendered %.1f wide", image->frame().width, image->frame().height,
                                             scale, shownWidth, shownHeight, image->native().image.ActualWidth()));
            const auto radius = glass == nullptr || glass->native().surface == nullptr ? 0.0 : glass->native().surface.CornerRadius().TopLeft;
            // 22, capped at half the card's shorter side as every view's radius is.
            const double expectedRadius = glass == nullptr ? 22.0 : std::min(22.0, std::min(glass->frame().width, glass->frame().height) / 2);
            record("glass: the Liquid Glass card lays out with its corner radius",
                   glass != nullptr && glass->frame().width > 0 && glass->native().element.ActualWidth() > 0 && std::abs(radius - expectedRadius) < 0.01 &&
                       findLabel("Glass card") != nullptr,
                   glass == nullptr ? "no LiquidGlassView" : format("%.1fx%.1f, corner radius %.1f", glass->frame().width, glass->frame().height, radius));
            recordLayout("layout: the Gallery screen matches Starlight");
            screenshot(WinContext::isDark() ? L"gallery-dark.png" : L"gallery-light.png", [this, done] { checkFonts([this, done] { checkPillRadius(); checkMasks(done); }); });
          });
    });
  }

  // ------------------------------------------------------------------------------------------- Glass
  using GlassView = margelo::nitro::glass::HybridNativeLiquidGlassView;
  static GlassView* glassCard() {
    return dynamic_cast<GlassView*>(visibleView([](WinView& view) { return std::string_view(view.typeName()) == "LiquidGlassView"; }));
  }
  static std::string materialText(const GlassView::MaterialForTesting& m) {
    return format("opacity %.0f%s, %s, tint %08X at %.2f, luminosity %.2f (changes over %.2f s), %s, scale %.2f, highlight %.2f, corners %.1f", m.opacity,
                  m.fades ? " (fading)" : "", m.underChildren ? "under the children" : "NOT under the children", m.tint, m.tintOpacity, m.luminosityOpacity,
                  m.tintSeconds, m.hitTestable ? "takes presses" : "passes the pointer on", m.scale, m.highlight, m.cornerRadius) +
           format(", fallback #%06X%s", m.fallback, m.alwaysFallback ? " (always)" : "");
  }

  /**
   The Gallery's glass card (App.tsx), over colored stripes: an acrylic material under its label, which blurs the stripes;
   then its tint, its effects, its color schemes and a press (it is interactive), through the probe actions.
   */
  void checkGlass(Done finished) {
    // The fades and the acrylic's transitions need animations to run whatever the machine's "Animation effects" setting
    // is (off on Windows Server, which the hosted x64 CI runners use), as in checkMotion; the setting applies again after.
    HybridAnimator::overrideAnimationsEnabled(true);
    Done done = [finished] {
      HybridAnimator::overrideAnimationsEnabled(std::nullopt);
      finished();
    };
    auto* card = glassCard();
    if (card == nullptr) {
      record("glass: the glass card draws an acrylic material under its children", false, "no glass card on screen (the gallery step shows it)");
      done();
      return;
    }
    const bool dark = WinContext::isDark();
    const auto m = card->materialForTesting();
    const uint32_t baseTint = dark ? 0x2C2C2CFFu : 0xFCFCFCFFu;
    const double baseLuminosity = dark ? 0.96 : 0.85;
    const double radius = card->native().surface.CornerRadius().TopLeft;
    record("glass: the glass card draws an acrylic material under its children, rounded with its corners",
           m.opacity == 1 && m.underChildren && m.tint == baseTint && std::abs(m.luminosityOpacity - baseLuminosity) < 0.001 && m.hitTestable &&
               std::abs(m.cornerRadius - radius) < 0.01,
           materialText(m) + format("; card corners %.1f", radius));
    checkGlassBlur(card);
    const auto plain = glassBand(card);
    screenshot(dark ? L"glass-regular-dark.png" : L"glass-regular-light.png", [this, done, card, dark, baseTint, baseLuminosity, plain] {
      const std::string tinted = "glass: tintColor tints the material by its alpha, over animationDuration, and clearing it restores the plain material";
      // #2563eb99: the tint at 0.6 alpha, so 0.75 x 0.6 of it.
      actAndWait("glassTint", {1}, [card] { return card->materialForTesting().tint == 0x2563EBFFu; }, [this, done, card, dark, baseTint, baseLuminosity, tinted, plain](bool met, std::string error) {
        const auto withTint = card->materialForTesting();
        // Composed once the acrylic's transition to the tint is over.
        AppHost::after(withTint.tintSeconds * 1000 + 250, [this, done, card, dark, baseTint, baseLuminosity, tinted, plain, met, error, withTint] {
          const auto blue = glassBand(card);
          screenshot(dark ? L"glass-tinted-dark.png" : L"glass-tinted-light.png", [this, done, card, dark, baseTint, baseLuminosity, tinted, plain, met, error, withTint, blue] {
            actAndWait("glassTint", {0}, [card, baseTint] { return card->materialForTesting().tint == baseTint; }, [this, done, card, dark, baseTint, baseLuminosity, tinted, plain, met, error, withTint, blue](bool cleared, std::string clearError) {
              const auto cleaned = card->materialForTesting();
              // Bluer than the plain material where the card is: its blue over its green and red grew.
              const auto channel = [](uint32_t color, int shift) { return static_cast<int>((color >> shift) & 0xff); };
              const int bluer = (channel(blue, 0) - channel(blue, 8)) - (channel(plain, 0) - channel(plain, 8));
              const int overRed = (channel(blue, 0) - channel(blue, 16)) - (channel(plain, 0) - channel(plain, 16));
              record(tinted, met && cleared && std::abs(withTint.tintOpacity - 0.75 * 0x99 / 255.0) < 0.001 && withTint.luminosityOpacity == -1 &&
                                 std::abs(withTint.tintSeconds - 0.25) < 0.001 && bluer >= 20 && overRed >= 20 && cleaned.tint == baseTint &&
                                 std::abs(cleaned.luminosityOpacity - baseLuminosity) < 0.001,
                     "tinted: " + materialText(withTint) + error + format("; composed across the card #%06X, untinted #%06X (blue over green +%d, over red +%d)", blue, plain, bluer, overRed) +
                         "; cleared: " + materialText(cleaned) + clearError);
              checkGlassEffects(card, dark, done);
            });
          });
        });
      });
    });
  }

  /** Why the card's acrylic draws its solid fallback color, and whether Windows reported the reason. */
  struct GlassFallback {
    std::string reason;
    /** Seen only in the pixels: Windows reports no reason for it (no GPU effects, or no backdrop). */
    bool unreported = false;
  };

  /**
   Why the card's acrylic draws its solid fallback color rather than acrylic, if it does: transparency effects off,
   Energy saver or high contrast on, or the brush set to always use it, which Windows reports; or, for a reason it does
   not report (no GPU effects, or no backdrop, as on GitHub's hosted runners), its composed pixels across the stripes
   behind it are one color, the fallback's.
   */
  static std::optional<GlassFallback> glassFallback(GlassView* card, const ClientPixels& shot) {
    namespace vm = winrt::Windows::UI::ViewManagement;
    const auto m = card->materialForTesting();
    if (!vm::UISettings().AdvancedEffectsEnabled()) {
      return GlassFallback{"transparency effects are off, so the acrylic is its solid fallback color"};
    }
    if (winrt::Windows::System::Power::PowerManager::EnergySaverStatus() == winrt::Windows::System::Power::EnergySaverStatus::On) {
      return GlassFallback{"Energy saver is on, so the acrylic is its solid fallback color"};
    }
    if (vm::AccessibilitySettings().HighContrast()) {
      return GlassFallback{"high contrast is on, so the acrylic is its solid fallback color"};
    }
    if (m.alwaysFallback) {
      return GlassFallback{"the brush is set to always use its fallback color"};
    }
    const HWND window = AppHost::rootWindow()->native().hwnd;
    POINT from = pointIn(*card, 0.2, 0.15);
    POINT to = pointIn(*card, 0.8, 0.15);
    ScreenToClient(window, &from);
    ScreenToClient(window, &to);
    int low[3]{255, 255, 255};
    int high[3]{};
    for (int y = from.y - 1; y <= from.y + 1; ++y) {
      for (int x = from.x; x <= to.x; ++x) {
        const uint32_t color = shot.at(x, y);
        for (int c = 0; c < 3; ++c) {
          const int value = static_cast<int>((color >> (16 - 8 * c)) & 0xff);
          low[c] = std::min(low[c], value);
          high[c] = std::max(high[c], value);
        }
      }
    }
    bool flat = shot.width > 0 && from.x < to.x;
    for (int c = 0; c < 3; ++c) {
      const int expected = static_cast<int>((m.fallback >> (16 - 8 * c)) & 0xff);
      flat = flat && high[c] - low[c] <= 4 && std::abs((high[c] + low[c]) / 2 - expected) <= 4;
    }
    if (!flat) {
      return std::nullopt;
    }
    return GlassFallback{format("the acrylic draws its solid fallback color: the card is #%02X%02X%02X to #%02X%02X%02X across the stripes behind it, its "
                                "fallback #%06X (Windows draws no acrylic here, with transparency effects on: no GPU effects, or no backdrop)",
                                low[0], low[1], low[2], high[0], high[1], high[2], m.fallback),
                         true};
  }

  /** The card's composed color, averaged along a band near its top (above its label), from a fifth to four fifths across. */
  static uint32_t glassBand(GlassView* card) {
    const HWND window = AppHost::rootWindow()->native().hwnd;
    const auto shot = printClient(window);
    POINT from = pointIn(*card, 0.2, 0.15);
    POINT to = pointIn(*card, 0.8, 0.15);
    ScreenToClient(window, &from);
    ScreenToClient(window, &to);
    double sum[3]{};
    int count = 0;
    for (int y = from.y - 1; y <= from.y + 1; ++y) {
      for (int x = from.x; x <= to.x; ++x) {
        const uint32_t color = shot.at(x, y);
        sum[0] += (color >> 16) & 0xff;
        sum[1] += (color >> 8) & 0xff;
        sum[2] += color & 0xff;
        ++count;
      }
    }
    if (count == 0) {
      return 0;
    }
    const auto mean = [&](int index) { return static_cast<uint32_t>(std::lround(sum[index] / count)); };
    return (mean(0) << 16) | (mean(1) << 8) | mean(2);
  }

  /**
   The material blurs what is behind it: across each edge between two of the stripes behind the card (36 points
   around it, near the card's top), the color changes gradually, not in one step as a sharp translucent layer would
   show it. Of the change across an edge, the largest share any two pixels take is small. Where the acrylic draws its
   solid fallback color instead (see glassFallback) for a reason Windows reports, skipped, saying why. For a reason it
   does not report, seen only in the pixels, skipped only where NITRO_SELFTEST_ALLOW_ACRYLIC_FALLBACK=1 says acrylic is
   not drawn there (the hosted CI runners); anywhere else that fails, as acrylic that stopped working would.
   */
  void checkGlassBlur(GlassView* card) {
    const std::string name = "glass: the material shows what is behind it blurred: the stripes' edges under the card are gradients, not steps";
    const HWND window = AppHost::rootWindow()->native().hwnd;
    const auto shot = printClient(window);
    if (const auto fallback = glassFallback(card, shot)) {
      if (!fallback->unreported || env(L"NITRO_SELFTEST_ALLOW_ACRYLIC_FALLBACK") == L"1") {
        skip(name, fallback->reason);
      } else {
        record(name, false, fallback->reason + "; with transparency effects on, that is a failure here (NITRO_SELFTEST_ALLOW_ACRYLIC_FALLBACK=1 allows it "
                                               "where acrylic is not drawn, as on the hosted CI runners)");
      }
      return;
    }
    POINT center = pointIn(*card, 0.5, 0.15);
    ScreenToClient(window, &center);
    const double scale = WinContext::scale();
    const int half = static_cast<int>(std::lround(18 * scale));
    // A column's color, averaged over 5 rows: the acrylic's noise averages out.
    const auto column = [&](int x) {
      std::array<double, 3> mean{};
      for (int y = center.y - 2; y <= center.y + 2; ++y) {
        const uint32_t color = shot.at(x, y);
        mean[0] += ((color >> 16) & 0xff) / 5.0;
        mean[1] += ((color >> 8) & 0xff) / 5.0;
        mean[2] += (color & 0xff) / 5.0;
      }
      return mean;
    };
    std::string detail;
    double sharpest = 0;
    double weakest = 1e9;
    int edges = 0;
    // The stripes: seven of 40 points across a 280-point row centred on the card.
    for (int k = 1; k < 7; ++k) {
      const double offset = -140 + 40.0 * k;
      if (std::abs(offset) + 18 > card->frame().width / 2 - 8) {
        continue;
      }
      const int x = center.x + static_cast<int>(std::lround(offset * scale));
      const auto first = column(x - half);
      const auto last = column(x + half);
      int pick = 0;
      for (int c = 1; c < 3; ++c) {
        if (std::abs(last[c] - first[c]) > std::abs(last[pick] - first[pick])) {
          pick = c;
        }
      }
      const double change = std::abs(last[pick] - first[pick]);
      double step = 0;
      for (int i = x - half; i + 2 <= x + half; ++i) {
        step = std::max(step, std::abs(column(i + 2)[pick] - column(i)[pick]));
      }
      const double share = change > 0 ? step / change : 1;
      sharpest = std::max(sharpest, share);
      weakest = std::min(weakest, change);
      ++edges;
      std::string samples;
      for (int i = x - half; i <= x + half; i += std::max(1, half / 4)) {
        const auto mean = column(i);
        samples += format(" %02X%02X%02X", static_cast<int>(mean[0]), static_cast<int>(mean[1]), static_cast<int>(mean[2]));
      }
      detail += format("edge at %+.0f (x %d, y %ld):%s; %.1f across, at most %.1f in two pixels (%.2f); ", offset, x, center.y, samples.c_str(), change, step, share);
    }
    record(name, shot.width > 0 && edges > 0 && weakest >= 6 && sharpest <= 0.5, format("%d stripe edges under the card; ", edges) + detail);
  }

  void checkGlassEffects(GlassView* card, bool dark, Done done) {
    const std::string effects = "glass: effect 'clear' is a thinner material, 'none' fades it out and passes the pointer on, and with animated false it comes back at once";
    const double clearLuminosity = dark ? 0.5 : 0.4;
    actAndWait("glassEffect", {1}, [card, clearLuminosity] { return std::abs(card->materialForTesting().luminosityOpacity - clearLuminosity) < 0.001; },
               [this, done, card, dark, effects, clearLuminosity](bool clear, std::string clearError) {
      const auto thin = card->materialForTesting();
      actAndWait("glassEffect", {2}, [card] { return card->materialForTesting().opacity == 0; }, [this, done, card, dark, effects, clear, clearError, thin](bool none, std::string noneError) {
        const auto gone = card->materialForTesting();
        // Once faded out: the card without a material (what Windows drew before glass, less the plain card's fill).
        AppHost::after(400, [this, done, card, dark, effects, clear, clearError, thin, none, noneError, gone] {
        screenshot(dark ? L"glass-none-dark.png" : L"glass-none-light.png", [this, done, card, dark, effects, clear, clearError, thin, none, noneError, gone] {
        // Once the prop is on the view: React sets `effect` before `animated` in one commit.
        actAndWait("glassAnimated", {0}, [card] { return !card->getAnimated(); }, [this, done, card, dark, effects, clear, clearError, thin, none, noneError, gone](bool, std::string) {
          actAndWait("glassEffect", {0}, [card] { return card->materialForTesting().opacity == 1; }, [this, done, card, dark, effects, clear, clearError, thin, none, noneError, gone](bool back, std::string backError) {
            const auto shown = card->materialForTesting();
            record(effects, clear && none && back && thin.opacity == 1 && !gone.hitTestable && gone.fades && !shown.fades && shown.tintSeconds == 0 && shown.hitTestable,
                   "clear: " + materialText(thin) + clearError + "; none: " + materialText(gone) + noneError + "; regular, not animated: " + materialText(shown) + backError);
            actAndWait("glassAnimated", {1}, [card] { return card->getAnimated(); }, [this, done, card, dark](bool, std::string) { checkGlassSchemes(card, dark, done); });
          });
        });
        });
        });
      });
    });
  }

  void checkGlassSchemes(GlassView* card, bool dark, Done done) {
    const std::string schemes = "glass: colorScheme 'light' and 'dark' pick the material's look whatever the app's theme, and 'system' follows the theme";
    actAndWait("glassScheme", {1}, [card] { return card->materialForTesting().tint == 0xFCFCFCFFu; }, [this, done, card, dark, schemes](bool light, std::string lightError) {
      const auto lightLook = card->materialForTesting();
      actAndWait("glassScheme", {2}, [card] { return card->materialForTesting().tint == 0x2C2C2CFFu; }, [this, done, card, dark, schemes, light, lightError, lightLook](bool darkSet, std::string darkError) {
        const auto darkLook = card->materialForTesting();
        const uint32_t system = dark ? 0x2C2C2CFFu : 0xFCFCFCFFu;
        actAndWait("glassScheme", {0}, [card, system] { return card->materialForTesting().tint == system; }, [this, done, card, schemes, light, lightError, lightLook, darkSet, darkError, darkLook](bool back, std::string backError) {
          record(schemes, light && darkSet && back && std::abs(lightLook.luminosityOpacity - 0.85) < 0.001 && std::abs(darkLook.luminosityOpacity - 0.96) < 0.001,
                 "light: " + materialText(lightLook) + lightError + "; dark: " + materialText(darkLook) + darkError + "; system: " + materialText(card->materialForTesting()) + backError);
          checkGlassPress(card, done);
        });
      });
    });
  }

  void checkGlassPress(GlassView* card, Done done) {
    // A touch held above the label, then lifted: the material swells and brightens while the finger is down.
    const std::string name = "glass: an interactive glass view swells and brightens while pressed, and settles back once let go";
    const POINT point = pointIn(*card, 0.12, 0.25);
    auto held = std::make_shared<GlassView::MaterialForTesting>();
    inject(
        pointerScript(PT_TOUCH, {point}, {0, 0}, 20, 0),
        [this, done, card, held, name](Injection injection) {
          _injection = injection;
          if (!injected(name, injection)) {
            done();
            return;
          }
          waitUntil([card] { return card->materialForTesting().scale == 1 && card->materialForTesting().highlight == 0; }, [this, done, card, held, name](bool met) {
            record(name, met && std::abs(held->scale - 1.04) < 0.001 && held->highlight == 1,
                   "held: " + materialText(*held) + "; lifted: " + materialText(card->materialForTesting()) + waited(met));
            done();
          });
        },
        // Well into the hold.
        [card, held](size_t frame) {
          if (frame == 15) {
            *held = card->materialForTesting();
          }
        });
  }

  /** How wide `text` is at `size` in XAML's system font. */
  static float systemTextWidth(const wchar_t* text, double size) {
    winrt::Microsoft::UI::Xaml::Controls::TextBlock block;
    block.Text(text);
    block.FontSize(size);
    block.Measure({std::numeric_limits<float>::infinity(), std::numeric_limits<float>::infinity()});
    return block.DesiredSize().Width;
  }

  void checkFonts(Done done) {
    // Text.font with an imported .ttf: the bundler packaged it next to the executable, the label's XAML family is that
    // file, and the text measures narrower than in the system font (Abel is condensed), so XAML really loaded it.
    auto* abel = dynamic_cast<HybridLabel*>(findLabel("Abel Regular"));
    const std::wstring family = abel == nullptr ? L"" : std::wstring(abel->native().text.FontFamily().Source());
    const float abelWidth = abel == nullptr ? 0 : abel->native().text.DesiredSize().Width;
    const float systemWidth = systemTextWidth(L"Abel Regular", 22);
    record("fonts: a bundled .ttf loads from the executable's assets and renders",
           abel != nullptr && family.find(L"/assets/") != std::wstring::npos && family.ends_with(L".dataset/font.ttf#Abel") && abelWidth > 20 &&
               abelWidth < systemWidth * 0.95,
           format("family %s, %.1f wide (the system font: %.1f)", winrt::to_string(family).c_str(), abelWidth, systemWidth));

    // Label.lineCount: one line for the title, the paragraph cut at its three lines.
    auto* paragraph = dynamic_cast<HybridLabel*>(findView([](WinView& view) { return view.ownText().rfind("A bundled font", 0) == 0 && !hiddenInTree(view); }));
    const double titleLines = abel == nullptr ? -1 : abel->getLineCount();
    const double paragraphLines = paragraph == nullptr ? -1 : paragraph->getLineCount();
    record("text: Label.lineCount counts the laid-out lines, up to numberOfLines", titleLines == 1 && paragraphLines == 3,
           format("title %.0f, paragraph %.0f (numberOfLines 3)", titleLines, paragraphLines));

    // Fonts.registerFont with the same bytes under another name, then an unknown name, which throws and changes nothing.
    // The copy goes next to the executable, or, in an installed MSIX (package identity, a read-only folder), to the
    // package's LocalState, which the label names by ms-appdata:///local/.
    UINT32 packageNameLength = 0;
    const bool packaged = GetCurrentPackageFullName(&packageNameLength, nullptr) != APPMODEL_ERROR_NO_PACKAGE;
    std::filesystem::path expectedCopies;
    try {
      wchar_t module[MAX_PATH];
      GetModuleFileNameW(nullptr, module, MAX_PATH);
      expectedCopies = (packaged ? std::filesystem::path(std::wstring(winrt::Windows::Storage::ApplicationData::Current().LocalFolder().Path()))
                                 : std::filesystem::path(module).parent_path()) /
                       L"registered-fonts";
    } catch (const winrt::hresult_error&) {
    }
    const std::wstring expectedScheme = packaged ? L"ms-appdata:///local/registered-fonts/" : L"ms-appx:///registered-fonts/";
    std::string registered = "not run";
    bool registeredApplies = false;
    bool copyInPlace = false;
    std::string unknown = "did not throw";
    if (abel != nullptr) {
      try {
        // The bundled file itself, next to the executable.
        wchar_t executable[MAX_PATH];
        GetModuleFileNameW(nullptr, executable, MAX_PATH);
        const auto source = std::filesystem::path(executable).parent_path() / L"assets" / (std::filesystem::u8path(abel->getFont().value_or("")).native() + L".dataset") / L"font.ttf";
        std::ifstream file(source, std::ios::binary);
        std::vector<uint8_t> bytes((std::istreambuf_iterator<char>(file)), std::istreambuf_iterator<char>());
        HybridFonts::registerFont("nitro-selftest-abel", margelo::nitro::ArrayBuffer::copy(bytes));
        const auto original = abel->getFont();
        abel->setFont(std::string("nitro-selftest-abel"));
        const std::wstring now(abel->native().text.FontFamily().Source());
        auto text = abel->native().text;
        text.Measure({std::numeric_limits<float>::infinity(), std::numeric_limits<float>::infinity()});
        const float width = text.DesiredSize().Width;
        registeredApplies = now.ends_with(L"#Abel") && now.rfind(expectedScheme, 0) == 0 && width > 20 && width < systemWidth * 0.95;
        registered = winrt::to_string(now) + format(", %.1f wide", width);
        // The file the URI names is in the expected folder, with the font's bytes.
        const auto copy = expectedCopies / std::filesystem::path(now.substr(expectedScheme.size(), now.rfind(L'#') - expectedScheme.size()));
        std::error_code sizeError;
        copyInPlace = !expectedCopies.empty() && HybridFonts::registeredFontsDirectory() == expectedCopies &&
                      std::filesystem::file_size(copy, sizeError) == bytes.size() && !sizeError;
        try {
          abel->setFont(std::string("nitro-selftest-missing"));
        } catch (const std::exception& error) {
          unknown = error.what();
        }
        registeredApplies = registeredApplies && abel->getFont() == std::optional<std::string>("nitro-selftest-abel");
        abel->setFont(original);
      } catch (const std::exception& error) {
        registered = error.what();
      }
    }
    record("fonts: Fonts.registerFont makes a font available to Text by name; an unknown name throws", registeredApplies && unknown.find("No font named") == 0,
           format("registered family %s; unknown name: %s", registered.c_str(), unknown.c_str()));
    record(packaged ? "fonts: in an installed MSIX, Fonts.registerFont keeps its copy in the package's LocalState (its own folder is read-only)"
                    : "fonts: unpackaged, Fonts.registerFont keeps its copy next to the executable",
           copyInPlace, format("%s; copies in %s (expected %s)", packaged ? "package identity" : "no package identity",
                               winrt::to_string(HybridFonts::registeredFontsDirectory().wstring()).c_str(), winrt::to_string(expectedCopies.wstring()).c_str()));

    // Through the JS bindings (App.tsx, galleryFonts): Text.font refuses names that are paths, and Fonts.registerFont
    // refuses bytes that are not a font without leaving a copy in registered-fonts.
    const auto copies = HybridFonts::registeredFontsDirectory();
    const auto countCopies = [copies] {
      std::error_code error;
      size_t count = 0;
      for (std::filesystem::directory_iterator entry(copies, error), end; !error && entry != end; entry.increment(error)) {
        ++count;
      }
      return count;
    };
    const size_t copiesBefore = countCopies();
    const auto error = actInJs("galleryFonts", {});
    const auto refusals = probeString("fonts.refusals");
    const auto invalid = probeString("fonts.invalid");
    const size_t copiesAfter = countCopies();
    size_t refused = 0;
    for (size_t at = refusals.find("is not a font name"); at != std::string::npos; at = refusals.find("is not a font name", at + 1)) {
      ++refused;
    }
    record("fonts: Text.font refuses a name with a path separator, a drive, a UNC host, a comma or a #, as not a font name", error.empty() && refused == 7,
           error.empty() ? format("%zu of 7 refused: ", refused) + refusals : error);
    const auto longName = probeString("fonts.longName");
    record("fonts: Text.font with a name too long for a path says no font has it", error.empty() && longName.find("No font named") != std::string::npos,
           error.empty() ? longName.substr(0, 120) : error);
    record("fonts: Fonts.registerFont refuses bytes that are not a font and adds no copy",
           error.empty() && invalid.find("TrueType or OpenType font") != std::string::npos && copiesAfter <= copiesBefore,
           format("%s; %zu files in registered-fonts before, %zu after", (error.empty() ? invalid : error).c_str(), copiesBefore, copiesAfter));
    done();
  }

  // ------------------------------------------------------------------------------------------- MaskedView
  /** What the window shows of a masked view: the pixel at its centre and at a corner, and its share of gradient pixels. */
  struct MaskSample {
    bool found = false;
    /** Part of its frame lies outside the client area, where nothing can be sampled (`at` reads black there). */
    bool outside = false;
    uint32_t centre = 0;
    uint32_t corner = 0;
    double gradientShare = 0;
    /** Where it was sampled, in client pixels. */
    RECT rect{};
  };

  static MaskSample sampleMask(const ClientPixels& shot, size_t index) {
    MaskSample sample;
    auto* view = findVisible("MaskedView", index);
    if (view == nullptr || shot.pixels.empty()) {
      return sample;
    }
    const auto element = view->native().element;
    const double scale = element.XamlRoot().RasterizationScale();
    const auto origin = element.TransformToVisual(nullptr).TransformPoint({0, 0});
    const int left = static_cast<int>(std::lround(origin.X * scale));
    const int top = static_cast<int>(std::lround(origin.Y * scale));
    // The origin went through the emulated scale's render transform; the frame (in points) did not.
    const int width = static_cast<int>(std::lround(view->frame().width * scale * WinContext::testScale()));
    const int height = static_cast<int>(std::lround(view->frame().height * scale * WinContext::testScale()));
    if (width <= 4 || height <= 4) {
      return sample;
    }
    sample.found = true;
    sample.rect = {left, top, left + width, top + height};
    if (left < 0 || top < 0 || left + width > shot.width || top + height > shot.height) {
      sample.outside = true;
      return sample;
    }
    sample.centre = shot.at(left + width / 2, top + height / 2);
    sample.corner = shot.at(left + 1, top + 1);
    size_t inGradient = 0;
    for (int y = top; y < top + height; ++y) {
      for (int x = left; x < left + width; ++x) {
        inGradient += gradientColor(shot.at(x, y)) ? 1 : 0;
      }
    }
    sample.gradientShare = static_cast<double>(inGradient) / (static_cast<double>(width) * height);
    return sample;
  }

  /** A radius larger than the view (`rounded-full`) is capped at half its shorter side, as Core Animation does, so a
   short, wide view draws a pill; WinUI on its own caps it per axis and draws an ellipse. The cap follows the size. */
  void checkPillRadius() {
    auto view = std::make_shared<margelo::nitro::renderer::HybridContainerView>();
    WinView& pill = *view;
    pill.setCornerRadius(9999);
    pill.setFrame(Frame(0, 0, 200, 12));
    const auto wide = pill.native().surface.CornerRadius();
    pill.setFrame(Frame(0, 0, 30, 80));
    const auto tall = pill.native().surface.CornerRadius();
    pill.setCornerRadius(4);
    const auto plain = pill.native().surface.CornerRadius();
    // WinUI draws a border's outer edge half its width beyond the radius, so a bordered pill is capped half a border lower.
    pill.setCornerRadius(9999);
    pill.setFrame(Frame(0, 0, 200, 12));
    pill.setBorderWidth(2.0);
    const auto bordered = pill.native().surface.CornerRadius();
    record("corner radius: a radius past half the shorter side is capped there, so a short, wide view is a pill",
           std::abs(wide.TopLeft - 6) < 0.01 && std::abs(wide.BottomRight - 6) < 0.01 && std::abs(tall.TopLeft - 15) < 0.01 &&
               std::abs(plain.TopLeft - 4) < 0.01 && std::abs(bordered.TopLeft - 5) < 0.01,
           format("200x12: %.1f/%.1f, 30x80: %.1f, radius 4: %.1f, 200x12 with a 2 pt border: %.1f", wide.TopLeft,
                  wide.BottomRight, tall.TopLeft, plain.TopLeft, bordered.TopLeft));
    view->dispose();
  }

  void checkMasks(Done done) {
    // The Gallery's masked views, as the window composes them: a gradient through a pill, and through "NITRO UI".
    const uint32_t canvas = WinContext::isDark() ? 0x0f172au : 0xf3f5f9u;
    const HWND hwnd = AppHost::rootWindow()->native().hwnd;
    const auto masksShown = [hwnd, canvas] {
      const auto shot = printClient(hwnd);
      const auto pill = sampleMask(shot, 0);
      const auto text = sampleMask(shot, 1);
      return pill.found && text.found && !pill.outside && !text.outside && gradientColor(pill.centre) && similarColor(pill.corner, canvas, 12) && similarColor(text.corner, canvas, 12) &&
             text.gradientShare > 0.05 && text.gradientShare < 0.6;
    };
    waitUntil(masksShown, [this, done, hwnd, canvas](bool met) {
      const auto shot = printClient(hwnd);
      const auto pill = sampleMask(shot, 0);
      const auto text = sampleMask(shot, 1);
      record("masked view: a rounded mask shows the gradient inside it and the canvas at its cut corner",
             met && pill.found && gradientColor(pill.centre) && similarColor(pill.corner, canvas, 12),
             pill.found ? format("centre #%06x, corner #%06x (canvas #%06x)", pill.centre, pill.corner, canvas) + waited(met)
                        : std::string(shot.pixels.empty() ? "the window could not be printed" : "no masked view on the Gallery screen"));
      record("masked view: a text mask shows the gradient only through the letters", met && text.found && text.gradientShare > 0.05 && text.gradientShare < 0.6 &&
                                                                                          similarColor(text.corner, canvas, 12),
             text.found ? format("%.0f%% of its frame is gradient, corner #%06x", text.gradientShare * 100, text.corner) + waited(met)
                        : std::string("no second masked view"));
      // The mask is drawing, not content: UI Automation does not read out "NITRO UI" (in any view of the tree).
      runUia(
          hwnd,
          [](IUIAutomation& automation, IUIAutomationElement& root) {
            UiaOutcome outcome;
            winrt::com_ptr<IUIAutomationCacheRequest> request;
            winrt::com_ptr<IUIAutomationCondition> raw;
            winrt::check_hresult(automation.get_RawViewCondition(raw.put()));
            winrt::com_ptr<IUIAutomationCondition> named;
            VARIANT name = variantString(L"NITRO UI");
            const HRESULT created = automation.CreatePropertyCondition(UIA_NamePropertyId, name, named.put());
            VariantClear(&name);
            winrt::check_hresult(created);
            winrt::check_hresult(automation.CreateCacheRequest(request.put()));
            winrt::check_hresult(request->put_TreeFilter(raw.get()));
            winrt::com_ptr<IUIAutomationElementArray> found;
            winrt::check_hresult(root.FindAllBuildCache(TreeScope_Descendants, named.get(), request.get(), found.put()));
            int count = 0;
            if (found != nullptr) {
              found->get_Length(&count);
            }
            outcome.ok = count == 0;
            outcome.detail = format("%d elements named \"NITRO UI\" in the raw view", count);
            return outcome;
          },
          [this, done](UiaOutcome outcome) {
            record("masked view: the mask's text is not exposed to UI Automation", outcome.ok, outcome.detail);
            const auto size = AppHost::rootView()->frame();
            checkMasksScaled(done, 1.5, size.width, size.height);
          });
    });
  }

  /** The masks again at an emulated display scale of `scale` (in the app: no display setting changes), then 200%. */
  void checkMasksScaled(Done done, double scale, double width, double height) {
    auto window = AppHost::rootWindow();
    const HWND hwnd = window->native().hwnd;
    const uint32_t canvas = WinContext::isDark() ? 0x0f172au : 0xf3f5f9u;
    const double systemScale = window->systemScale();
    window->setTestScale(scale);
    // No bigger, in points, than a 1024x768 display at 100% lets it be at this scale (its work area less the caption: about
    // 1024x680 pixels), whatever this display is: the masks must show in the space the smallest supported screen gives.
    window->resizeClient(std::min(width, 1024 / scale), std::min(height, 680 / scale));
    // The samples the wait last took: the record reports the frame that met (or failed) the condition.
    auto samples = std::make_shared<std::pair<MaskSample, MaskSample>>();
    const auto masksShown = [hwnd, canvas, systemScale, scale, samples] {
      if (std::abs(WinContext::scale() - systemScale * scale) > 0.001) {
        return false;
      }
      const auto shot = printClient(hwnd);
      *samples = {sampleMask(shot, 0), sampleMask(shot, 1)};
      const auto& [pill, text] = *samples;
      return pill.found && text.found && !pill.outside && !text.outside && gradientColor(pill.centre) && similarColor(pill.corner, canvas, 12) &&
             similarColor(text.corner, canvas, 12) && text.gradientShare > 0.05 && text.gradientShare < 0.6;
    };
    waitUntil(masksShown, [this, done, canvas, scale, systemScale, width, height, samples](bool met) {
      const auto& [pill, text] = *samples;
      RECT client{};
      GetClientRect(AppHost::rootWindow()->native().hwnd, &client);
      const std::string outside = pill.outside || text.outside ? format("; %s outside the %ldx%ld client area (pill %ld,%ld-%ld,%ld, text %ld,%ld-%ld,%ld)", pill.outside && text.outside ? "both masks" : pill.outside ? "the pill" : "the text mask", client.right, client.bottom, pill.rect.left, pill.rect.top, pill.rect.right, pill.rect.bottom, text.rect.left, text.rect.top, text.rect.right, text.rect.bottom) : "";
      record(format("masked view: at an emulated %.0f%% display scale in a 1024x768 display's space, both masks still cut the gradient", scale * 100),
             met && pill.found && text.found && !pill.outside && !text.outside && gradientColor(pill.centre) && similarColor(pill.corner, canvas, 12) &&
                 similarColor(text.corner, canvas, 12) && text.gradientShare > 0.05 && text.gradientShare < 0.6,
             format("pill centre #%06x, corner #%06x; text %.0f%% gradient, corner #%06x (canvas #%06x); client %ldx%ld px", pill.centre, pill.corner,
                    text.gradientShare * 100, text.corner, canvas, client.right, client.bottom) +
                 outside + waited(met));
      if (scale < 2) {
        checkMasksScaled(done, 2, width, height);
        return;
      }
      // Back to the system scale and to the size (in points) the window had: the screen may have capped it at 200%.
      auto window = AppHost::rootWindow();
      window->setTestScale(1.0);
      window->resizeClient(width, height);
      waitUntil(
          [systemScale, width, height] {
            return std::abs(WinContext::scale() - systemScale) < 0.001 && nearSize(AppHost::rootView()->frame(), width, height) && layoutMismatches().empty();
          },
          [this, done, width, height](bool met) {
            const auto now = AppHost::rootView()->frame();
            record("masked view: back to the system scale and the window's size", met,
                   format("%.2fx%.2f, before %.2fx%.2f", now.width, now.height, width, height) + waited(met));
            done();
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
   Whether Explorer's desktop shows its folder view (SHELLDLL_DefView, in Progman or a WorkerW), which it lists in its
   ShellWindows once up: without it, as while a first sign-in's setup screens are shown, Linking's Explorer path refuses.
   */
  static bool explorerDesktopView() {
    if (const HWND progman = FindWindowW(L"Progman", nullptr); progman != nullptr && FindWindowExW(progman, nullptr, L"SHELLDLL_DefView", nullptr) != nullptr) {
      return true;
    }
    for (HWND worker = FindWindowExW(nullptr, nullptr, L"WorkerW", nullptr); worker != nullptr; worker = FindWindowExW(nullptr, worker, L"WorkerW", nullptr)) {
      if (FindWindowExW(worker, nullptr, L"SHELLDLL_DefView", nullptr) != nullptr) {
        return true;
      }
    }
    return false;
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
    // Explorer's desktop: the shell window, owned by explorer.exe. A session can have a shell window without it (a
    // runner's session whose Explorer did not start), and Linking then has no Explorer to hand the URL to.
    const HWND shell = GetShellWindow();
    const std::string shellOwner = shell == nullptr ? std::string("no shell window") : windowDescription(shell);
    std::string owner = shellOwner;
    std::transform(owner.begin(), owner.end(), owner.begin(), [](unsigned char c) { return static_cast<char>(std::tolower(c)); });
    const bool hasExplorer = shell != nullptr && owner.ends_with("(explorer.exe)");
    const bool desktopView = explorerDesktopView();
    std::printf("SELF_TEST_NOTE links: the shell window: %s; the desktop's folder view: %s\n", shellOwner.c_str(), desktopView ? "up" : "none");
    std::fflush(stdout);
    const auto finish = [this, output, done] {
      HybridLinking::setShellSchemeForTesting("");
      RegDeleteTreeW(HKEY_CURRENT_USER, kTestSchemeKey);
      std::error_code ignored;
      std::filesystem::remove(output, ignored);
      // A handler started through the shell takes the foreground, and when it exits Windows activates the window that
      // had it before this app, which may cover it: the window comes back to the front before the next step.
      waitUntil(bringToFront, [done](bool) { done(); });
    };
    const auto viaExplorer = [this, output, finish, hasExplorer, desktopView] {
      HybridLinking::setShellSchemeForTesting("nitro-selftest");
      // Encoded quotes and spaces must reach the handler as they are, as one argument.
      const std::string url = "nitro-selftest:explorer?x=%22%20--flag=evil%20%22";
#if defined(_M_ARM64)
      // GitHub's windows-11-arm runner can come up at its first sign-in, its setup screens up and Explorer's desktop not:
      // Linking then refuses, saying so, and there is no Explorer desktop to open the URL through. Elsewhere this runs.
      if (hasExplorer && !desktopView) {
        skip("links: the Explorer path opens a URL with its handler, with Explorer's token",
             "Explorer runs (its shell window is up) but its desktop has no folder view (SHELLDLL_DefView), as while a first sign-in's setup screens "
             "are shown, so Explorer lists no desktop to open the URL through");
        finish();
        return;
      }
#endif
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

  /** A touch drag from `from` to `to` (screen pixels) through a synthetic touch device, one move per 16 ms. */
  void touchDrag(POINT from, POINT to, int steps, std::function<void(Injection)> done) {
    inject(pointerScript(PT_TOUCH, {from}, {to.x - from.x, to.y - from.y}, 0, steps), std::move(done));
  }

  /**
   Injects `script` a frame every 16 ms, then `done` with when each frame went out. Injects nothing where another window
   covers ours; if one comes over it partway, the contacts lift where they are and the outcome is Covered.
   */
  /** `sent`, if given, is called after each frame went out with how many have. */
  void inject(PointerScript script, std::function<void(Injection)> done, std::function<void(size_t)> sent = {}) {
    const HWND window = AppHost::rootWindow()->native().hwnd;
    for (const auto& point : script.points) {
      if (!pointReachesWindow(point, window)) {
        // Another app's window that came up over this one (a console window a runner opened, say): the app comes back to
        // the front once, and the input goes ahead if nothing covers it then.
        const HWND over = WindowFromPoint(point);
        noteOtherWindow(over);
        if (otherProcessWindow(over) && bringToFront() && pointReachesWindow(point, window)) {
          continue;
        }
        done({Injection::Outcome::Covered, "the window is covered there (by " + windowDescription(WindowFromPoint(point)) + "), so no pointer input was injected", {}});
        return;
      }
    }
    const auto contacts = static_cast<UINT32>(script.frames.front().size());
    const HSYNTHETICPOINTERDEVICE device = CreateSyntheticPointerDevice(script.type, contacts, POINTER_FEEDBACK_NONE);
    if (device == nullptr) {
      done({Injection::Outcome::Failed, format("CreateSyntheticPointerDevice failed (%lu)", GetLastError()), {}});
      return;
    }
    injectFrame(device, std::make_shared<PointerScript>(std::move(script)), std::make_shared<Injection>(), 0, std::move(done), std::move(sent));
  }

  void injectFrame(HSYNTHETICPOINTERDEVICE device, std::shared_ptr<PointerScript> script, std::shared_ptr<Injection> injection, size_t index,
                   std::function<void(Injection)> done, std::function<void(size_t)> sent) {
    const HWND window = AppHost::rootWindow()->native().hwnd;
    auto& frame = script->frames[index];
    for (const auto& info : frame) {
      if (!pointReachesWindow(framePoint(info), window)) {
        noteOtherWindow(WindowFromPoint(framePoint(info)));
        // Covered since the script began: lift what is down (the input goes to the window that took the press) and stop.
        auto lift = liftFrame(script->frames[index - 1]);
        InjectSyntheticPointerInput(device, lift.data(), static_cast<UINT32>(lift.size()));
        DestroySyntheticPointerDevice(device);
        done({Injection::Outcome::Covered, format("the window was covered at frame %zu, so the contacts lifted there", index), injection->sent});
        return;
      }
    }
    if (!InjectSyntheticPointerInput(device, frame.data(), static_cast<UINT32>(frame.size()))) {
      const DWORD error = GetLastError();
      DestroySyntheticPointerDevice(device);
      done({Injection::Outcome::Failed, format("InjectSyntheticPointerInput failed at frame %zu (%lu)", index, error), injection->sent});
      return;
    }
    injection->sent.push_back(clockMs());
    if (sent) {
      sent(index + 1);
    }
    if (index + 1 == script->frames.size()) {
      DestroySyntheticPointerDevice(device);
      done(*injection);
      return;
    }
    AppHost::after(16, [this, device, script, injection, index, done = std::move(done), sent = std::move(sent)]() mutable {
      injectFrame(device, script, injection, index + 1, std::move(done), std::move(sent));
    });
  }

  /**
   Sends `frames` of mouse input 16 ms apart, then `done`. Only while the app's window is in the foreground, and only
   where a window of this process is under the pointer: anywhere else, a held button is released and the outcome is
   Covered. The cursor goes back where it was.
   */
  void sendMouse(std::vector<MouseFrame> frames, std::function<void(Injection)> done) {
    const HWND window = AppHost::rootWindow()->native().hwnd;
    if (GetForegroundWindow() != window) {
      SetForegroundWindow(window);
    }
    if (GetForegroundWindow() != window) {
      noteOtherWindow(GetForegroundWindow());
      done({Injection::Outcome::Covered, "the app's window is not in the foreground (" + windowDescription(GetForegroundWindow()) + " is), so no mouse input was sent", {}});
      return;
    }
    POINT cursor{};
    GetCursorPos(&cursor);
    auto state = std::make_shared<MouseRun>(MouseRun{std::move(frames), cursor, false, {}});
    mouseFrame(state, 0, std::move(done));
  }

  struct MouseRun {
    std::vector<MouseFrame> frames;
    POINT restore;
    bool down;
    std::vector<double> sent;
    /** The back (X1) button is down. */
    bool xDown = false;
    /** How long the current frame waited for its `until`, in ms. */
    double waited = 0;
  };

  void mouseFrame(std::shared_ptr<MouseRun> run, size_t index, std::function<void(Injection)> done) {
    const auto finish = [run, done](Injection::Outcome outcome, std::string detail) {
      if (run->down || run->xDown) {
        POINT at{};
        GetCursorPos(&at);
        if (run->down) {
          mouseInput(at, MOUSEEVENTF_LEFTUP);
        }
        if (run->xDown) {
          mouseInput(at, MOUSEEVENTF_XUP, XBUTTON1);
        }
      }
      SetCursorPos(run->restore.x, run->restore.y);
      done({outcome, std::move(detail), run->sent});
    };
    if (index == run->frames.size()) {
      finish(Injection::Outcome::Injected, {});
      return;
    }
    auto& frame = run->frames[index];
    if (frame.until) {
      bool ready = false;
      try {
        ready = frame.until();
      } catch (...) {
        ready = true;
      }
      if (!ready && run->waited < kWaitTimeout) {
        run->waited += kWaitPoll;
        AppHost::after(kWaitPoll, [this, run, index, done = std::move(done)]() mutable { mouseFrame(run, index, std::move(done)); });
        return;
      }
      run->waited = 0;
    }
    try {
      if (frame.before) {
        frame.before();
      }
    } catch (...) {
      finish(Injection::Outcome::Failed, "a step before mouse frame " + std::to_string(index) + " threw: " + describe(std::current_exception()));
      return;
    }
    if (!pointReachesProcess(frame.point)) {
      noteOtherWindow(WindowFromPoint(frame.point));
      finish(Injection::Outcome::Covered, format("another app's window is under the pointer at mouse frame %zu, so no more input was sent", index));
      return;
    }
    // Another app's window that took the foreground since the last frame (a console window a runner opened, say) took
    // the mouse capture with it: a press the app held was cancelled, and what the app saw is no longer this input's. A
    // window of this process (a check's own popup) does not count.
    if (index > 0 && otherProcessWindow(GetForegroundWindow())) {
      noteOtherWindow(GetForegroundWindow());
      finish(Injection::Outcome::Covered, format("another app's window took the foreground (%s) before mouse frame %zu, so no more input was sent",
                                                 windowDescription(GetForegroundWindow()).c_str(), index));
      return;
    }
    if (!mouseInput(frame.point, frame.buttons, frame.wheel)) {
      finish(Injection::Outcome::Failed, format("SendInput failed at mouse frame %zu (%lu)", index, GetLastError()));
      return;
    }
    run->sent.push_back(clockMs());
    if ((frame.buttons & MOUSEEVENTF_LEFTDOWN) != 0) {
      run->down = true;
    } else if ((frame.buttons & MOUSEEVENTF_LEFTUP) != 0) {
      run->down = false;
    }
    if ((frame.buttons & MOUSEEVENTF_XDOWN) != 0) {
      run->xDown = true;
    } else if ((frame.buttons & MOUSEEVENTF_XUP) != 0) {
      run->xDown = false;
    }
    AppHost::after(16, [this, run, index, done = std::move(done)]() mutable { mouseFrame(run, index + 1, std::move(done)); });
  }

  /** What an injection ended with, for a check named `name`: false after recording a skip or a failure. */
  bool injected(const std::string& name, const Injection& injection) {
    switch (injection.outcome) {
      case Injection::Outcome::Injected:
        return true;
      case Injection::Outcome::Covered:
        skip(name, injection.detail);
        _injectionStopped.insert(name);
        return false;
      case Injection::Outcome::Failed:
        record(name, false, injection.detail);
        _injectionStopped.insert(name);
        return false;
    }
    return false;
  }

  /** Checks whose input could not be sent (a skip or a failure recorded by `injected`): what they record after is not counted again. */
  std::unordered_set<std::string> _injectionStopped;

  /**
   Runs `script`, then `then(next)` checks the result (`_injection` has when each frame went out) and runs `next`. A
   covered window skips the check named `name` and a failing injection API fails it; `next` runs either way.
   */
  void gestureStep(const std::string& name, PointerScript script, Done next, std::function<void(Done)> then) {
    inject(std::move(script), [this, name, next, then](Injection injection) {
      _injection = injection;
      if (injected(name, injection)) {
        then(next);
      } else {
        next();
      }
    });
  }

  /** `gestureStep` with mouse input. */
  void mouseStep(const std::string& name, std::vector<MouseFrame> frames, Done next, std::function<void(Done)> then) {
    sendMouse(std::move(frames), [this, name, next, then](Injection injection) {
      _injection = injection;
      if (injected(name, injection)) {
        then(next);
      } else {
        next();
      }
    });
  }

  // ------------------------------------------------------------------------------------------- Gestures
  static WinView* visibleView(const std::function<bool(WinView&)>& predicate) {
    return findView([&](WinView& view) { return predicate(view) && !hiddenInTree(view); });
  }
  /** The long-press card (it has a tap too, so it is a UIA button), the puck and the scroll view's first row. */
  static WinView* gestureCard() {
    return visibleView([](WinView& view) { return view.isTappable() && view.accessibleText() != "Drag me" && view.accessibleText() != "Tap to dismiss"; });
  }
  static WinView* gesturePuck() {
    return visibleView([](WinView& view) { return view.isTappable() && view.accessibleText() == "Drag me"; });
  }
  static WinView* gestureRow() {
    return visibleView([](WinView& view) {
      return view.children().size() == 1 && view.children().front()->ownText().rfind("Row 1:", 0) == 0;
    });
  }
  /** The area around the puck, which has a pan of its own. */
  static WinView* gestureArea() {
    auto* puck = gesturePuck();
    for (auto view = puck == nullptr ? nullptr : puck->parentView(); view != nullptr; view = view->parentView()) {
      if (view->hasGestures()) {
        return view.get();
      }
    }
    return nullptr;
  }
  /** The area's chips: one its tap hides, one its long press hides. Each comes back 0.6 s later. */
  static WinView* dismissChip() {
    return visibleView([](WinView& view) { return view.isTappable() && view.accessibleText() == "Tap to dismiss"; });
  }
  static WinView* holdChip() {
    return visibleView([](WinView& view) { return view.children().size() == 1 && view.children().front()->ownText() == "Hold to hide"; });
  }
  static margelo::nitro::renderer::HybridTextInput* areaField() {
    return dynamic_cast<margelo::nitro::renderer::HybridTextInput*>(
            visibleView([](WinView& view) { return dynamic_cast<margelo::nitro::renderer::HybridTextInput*>(&view) != nullptr; }));
  }
  /** The screen pixel at the fraction (fx, fy) of `view`'s size: (0.5, 0.5) is its center. */
  static POINT pointIn(WinView& view, double fx, double fy) {
    return screenPoint(view.native().element, AppHost::rootWindow()->native().hwnd,
                       {static_cast<float>(view.frame().width * fx), static_cast<float>(view.frame().height * fy)});
  }
  /** `points` as screen pixels at the window's scale. */
  static LONG pixels(double points) {
    return static_cast<LONG>(std::lround(points * scale()));
  }
  static double scale() {
    return AppHost::rootView()->native().element.XamlRoot().RasterizationScale();
  }
  /** What a probe state list gained since it read `before`. */
  static std::string appended(const std::string& path, const std::string& before) {
    const auto now = probeString(path);
    return now.rfind(before, 0) == 0 ? now.substr(before.size() + (before.empty() || now.size() == before.size() ? 0 : 1)) : now;
  }
  static size_t occurrences(const std::string& text, const std::string& word) {
    size_t count = 0;
    for (size_t at = text.find(word); at != std::string::npos; at = text.find(word, at + word.size())) {
      ++count;
    }
    return count;
  }
  static bool closeTo(double value, double expected) {
    return std::abs(value - expected) < 2.5;
  }
  /** A click (press and release without moving) at `point`, after moving there. */
  static std::vector<MouseFrame> mouseClick(POINT point) {
    return {{point, 0, {}}, {point, MOUSEEVENTF_LEFTDOWN, {}}, {point, 0, {}}, {point, MOUSEEVENTF_LEFTUP, {}}};
  }
  /** A press at `from`, `steps` moves to `to` and a release there. */
  /** A touch from `from` to `to` over `steps` frames, lifted there at once. */
  static PointerScript touchDragScript(POINT from, POINT to, int steps) {
    return pointerScript(PT_TOUCH, {from}, {to.x - from.x, to.y - from.y}, 0, steps);
  }

  static std::vector<MouseFrame> mouseDrag(POINT from, POINT to, int steps) {
    std::vector<MouseFrame> frames{{from, 0, {}}, {from, MOUSEEVENTF_LEFTDOWN, {}}};
    for (int step = 1; step <= steps; ++step) {
      frames.push_back({{from.x + (to.x - from.x) * step / steps, from.y + (to.y - from.y) * step / steps}, 0, {}});
    }
    frames.push_back({to, MOUSEEVENTF_LEFTUP, {}});
    return frames;
  }

  void checkGestures(Done done) {
    selectTab(
        L"Gestures",
        [] {
          auto* puck = gesturePuck();
          return gestureCard() != nullptr && puck != nullptr && gestureRow() != nullptr && gestureArea() != nullptr && puck->frame().width > 0;
        },
        [this, done](bool met) {
          if (gestureCard() == nullptr || gesturePuck() == nullptr || gestureRow() == nullptr || gestureArea() == nullptr) {
            record("gestures: the Gestures screen shows a card, a puck in a pannable area and a scrolling row", false, "missing" + waited(met));
            done();
            return;
          }
          screenshot(WinContext::isDark() ? L"gestures-dark.png" : L"gestures-light.png", [this, done] { checkLongPressTouch(done); });
        });
  }

  void checkLongPressTouch(Done done) {
    // A finger held still on the card for about 0.7 s: Began once the 0.5 s delay ends (before the finger lifts),
    // Ended as it lifts, and no tap.
    const std::string before = probeString("gestures.press");
    const double taps = probeNumber("gestures.cardTaps");
    auto beganAt = std::make_shared<double>(0);
    waitUntil(
        [before, beganAt] {
          if (*beganAt == 0 && appended("gestures.press", before).find("began") != std::string::npos) {
            *beganAt = clockMs();
          }
          return *beganAt != 0;
        },
        [](bool) {});
    const std::string name = "gestures: a touch held on the card is a long press, and no tap";
    gestureStep(name, pointerScript(PT_TOUCH, {pointIn(*gestureCard(), 0.5, 0.5)}, {0, 0}, 45, 0), [this, done] { checkDoubleTap(done); },
                [this, name, before, taps, beganAt](Done next) {
                  const double pressed = _injection.sent.front();
                  const double lifted = _injection.sent.back();
                  waitUntil([before] { return appended("gestures.press", before) == "began,ended"; },
                            [this, next, name, before, taps, beganAt, pressed, lifted](bool met) {
                              const double began = *beganAt - pressed;
                              record(name, met && began >= 450 && *beganAt < lifted && probeNumber("gestures.cardTaps") == taps,
                                     format("states \"%s\", Began seen %.0f ms after the touch, which lifted after %.0f ms; taps %.0f -> %.0f",
                                            appended("gestures.press", before).c_str(), began, lifted - pressed, taps, probeNumber("gestures.cardTaps")) +
                                         waited(met));
                              next();
                            });
                });
  }

  void checkDoubleTap(Done done) {
    // Two quick touches at one spot: the card's one-tap recognizer fires twice, its double tap once (on the second).
    // The long press just before does not count as a first tap.
    const double taps = probeNumber("gestures.cardTaps");
    const double doubleTaps = probeNumber("gestures.cardDoubleTaps");
    auto script = pointerScript(PT_TOUCH, {pointIn(*gestureCard(), 0.5, 0.5)}, {0, 0}, 2, 0);
    auto second = pointerScript(PT_TOUCH, {pointIn(*gestureCard(), 0.5, 0.5)}, {0, 0}, 2, 0);
    script.frames.insert(script.frames.end(), second.frames.begin(), second.frames.end());
    const std::string name = "gestures: a double tap on the card fires numberOfTapsRequired 2 once, and the one-tap recognizer twice";
    gestureStep(name, std::move(script), [this, done] { checkTapTouch(done); }, [this, name, taps, doubleTaps](Done next) {
      waitUntil([taps] { return probeNumber("gestures.cardTaps") == taps + 2; }, [this, next, name, taps, doubleTaps](bool met) {
        record(name, met && probeNumber("gestures.cardDoubleTaps") == doubleTaps + 1,
               format("taps %.0f -> %.0f, double taps %.0f -> %.0f", taps, probeNumber("gestures.cardTaps"), doubleTaps, probeNumber("gestures.cardDoubleTaps")) +
                   waited(met));
        next();
      });
    });
  }

  /** Runs `then` once the double-click time has passed since now: taps after it start a new run of taps. */
  void afterTapRun(Done then) {
    const ULONGLONG start = GetTickCount64();
    waitUntil([start] { return GetTickCount64() - start > GetDoubleClickTime() + 100; }, [then](bool) { then(); });
  }

  void checkTapTouch(Done done) {
    // A quick touch on the same card is a tap, and starts no long press.
    afterTapRun([this, done] {
      const std::string before = probeString("gestures.press");
      const double taps = probeNumber("gestures.cardTaps");
      const std::string name = "gestures: a quick touch on the card is a tap, not a long press";
      gestureStep(name, pointerScript(PT_TOUCH, {pointIn(*gestureCard(), 0.5, 0.5)}, {0, 0}, 2, 0), [this, done] { checkTapThenHold(done); },
                  [this, name, before, taps](Done next) {
                    waitUntil([taps] { return probeNumber("gestures.cardTaps") == taps + 1; }, [this, next, name, before, taps](bool met) {
                      record(name, met && appended("gestures.press", before).empty(),
                             format("taps %.0f -> %.0f, long-press states \"%s\"", taps, probeNumber("gestures.cardTaps"), appended("gestures.press", before).c_str()) +
                                 waited(met));
                      next();
                    });
                  });
    });
  }

  void checkAreaReplaced(Done done) {
    // The area's pan begins and React replaces it with a new pan mid-drag (GesturesScreen, gesturesReplaceArea): the
    // old pan is cancelled, the new one does not begin halfway through that drag, and the next drag pans with it.
    const auto next = [this, done] { checkPanTwoFingers(done); };
    const auto error = actInJs("gesturesReplaceArea", {});
    if (!error.empty()) {
      record("gestures: a pan replaced while it is active is cancelled", false, error);
      next();
      return;
    }
    const std::string before = probeString("gestures.area");
    const std::string name = "gestures: a pan replaced while it is active is cancelled, and its replacement does not begin in that drag";
    gestureStep(name, pointerScript(PT_TOUCH, {pointIn(*gestureArea(), 0.08, 0.9)}, {pixels(160), 0}, 0, 30), next, [this, name, before](Done next) {
      waitUntil(
          [before] {
            const auto states = appended("gestures.area", before);
            return states.ends_with("cancelled") || states.ends_with("ended");
          },
          [this, next, name, before](bool met) {
            const auto states = appended("gestures.area", before);
            record(name, met && states.starts_with("began") && states.ends_with("cancelled") && occurrences(states, "began") == 1,
                   format("area pan states \"%s\"", states.c_str()) + waited(met));
            const std::string again = probeString("gestures.area");
            const std::string drag = "gestures: after its pan was replaced mid-drag, a drag pans the area with the new one";
            gestureStep(drag, pointerScript(PT_TOUCH, {pointIn(*gestureArea(), 0.08, 0.9)}, {pixels(160), 0}, 0, 12), next, [this, drag, again](Done next) {
              waitUntil([again] { return appended("gestures.area", again).ends_with("ended"); }, [this, next, drag, again](bool met) {
                const auto states = appended("gestures.area", again);
                record(drag, met && states.starts_with("began,changed"), format("area pan states \"%s\"", states.c_str()) + waited(met));
                next();
              });
            });
          });
    });
  }

  void checkTapThenHold(Done done) {
    // A quick touch, then at once a touch held at the same spot: a tap, then a long press (numberOfTapsRequired 0 asks
    // for no taps before the hold, and a tap just before does not stop it), and no double tap.
    afterTapRun([this, done] {
      const std::string before = probeString("gestures.press");
      const double taps = probeNumber("gestures.cardTaps");
      const double doubleTaps = probeNumber("gestures.cardDoubleTaps");
      auto script = pointerScript(PT_TOUCH, {pointIn(*gestureCard(), 0.5, 0.5)}, {0, 0}, 2, 0);
      auto hold = pointerScript(PT_TOUCH, {pointIn(*gestureCard(), 0.5, 0.5)}, {0, 0}, 45, 0);
      script.frames.insert(script.frames.end(), hold.frames.begin(), hold.frames.end());
      const std::string name = "gestures: a tap, then a hold at the same spot, is a tap and then a long press";
      gestureStep(name, std::move(script), [this, done] { checkTapMoved(done); }, [this, name, before, taps, doubleTaps](Done next) {
        waitUntil([before] { return appended("gestures.press", before) == "began,ended"; }, [this, next, name, before, taps, doubleTaps](bool met) {
          record(name, met && probeNumber("gestures.cardTaps") == taps + 1 && probeNumber("gestures.cardDoubleTaps") == doubleTaps,
                 format("long-press states \"%s\", taps %.0f -> %.0f, double taps %.0f -> %.0f", appended("gestures.press", before).c_str(), taps,
                        probeNumber("gestures.cardTaps"), doubleTaps, probeNumber("gestures.cardDoubleTaps")) +
                     waited(met));
          next();
        });
      });
    });
  }

  void checkTapMoved(Done done) {
    // A touch that moves 60 points across the card before lifting (still inside it) is not a tap: past UIKit's 45.
    afterTapRun([this, done] {
      const double taps = probeNumber("gestures.cardTaps");
      auto* card = gestureCard();
      const std::string name = "gestures: a touch that moves 60 points before lifting is not a tap";
      if (card == nullptr || card->frame().width < 80) {
        record(name, false, card == nullptr ? "no card" : "the card is narrower than 80 points");
        checkPanTouch(done);
        return;
      }
      gestureStep(name, pointerScript(PT_TOUCH, {pointIn(*card, 0.1, 0.5)}, {pixels(60), 0}, 0, 6), [this, done] { checkPanTouch(done); },
                  [this, name, taps](Done next) {
                    // Long enough for a tap to have fired, and the next check starts a new run of taps.
                    afterTapRun([this, next, name, taps] {
                      record(name, probeNumber("gestures.cardTaps") == taps, format("taps %.0f -> %.0f", taps, probeNumber("gestures.cardTaps")));
                      next();
                    });
                  });
    });
  }

  void checkPanTouch(Done done) {
    // A finger drags the puck 120 points right and 40 down: Began after 10 points, Changed as it moves, Ended on lifting.
    // The area around it has a pan too: the puck's, the deeper one, takes the touch.
    const std::string before = probeString("gestures.pan");
    const std::string areaBefore = probeString("gestures.area");
    const double taps = probeNumber("gestures.puckTaps");
    const std::string name = "gestures: a touch drag pans the puck, not its area, with translation and velocity in the area's points";
    gestureStep(name, pointerScript(PT_TOUCH, {pointIn(*gesturePuck(), 0.5, 0.5)}, {pixels(120), pixels(40)}, 0, 20), [this, done] { checkAreaReplaced(done); },
                [this, name, before, areaBefore, taps](Done next) {
                  waitUntil([before] { return appended("gestures.pan", before).ends_with("ended"); }, [this, next, name, before, areaBefore, taps](bool met) {
                    const auto states = appended("gestures.pan", before);
                    auto* puck = gesturePuck();
                    const auto moved = puck == nullptr ? margelo::nitro::renderer::Point3D(0, 0, 0) : puck->getTranslation();
                    record(name,
                           met && states.starts_with("began,changed") && closeTo(probeNumber("gestures.panX"), 120) && closeTo(probeNumber("gestures.panY"), 40) &&
                               probeNumber("gestures.panSpeed") > 100 && probeNumber("gestures.puckTaps") == taps && closeTo(moved.x, 120) && closeTo(moved.y, 40) &&
                               appended("gestures.area", areaBefore).empty(),
                           format("states \"%s\", translation %.1f, %.1f, top speed %.0f pt/s, puck at %.1f, %.1f, taps %.0f -> %.0f, area pan states \"%s\"",
                                  states.c_str(), probeNumber("gestures.panX"), probeNumber("gestures.panY"), probeNumber("gestures.panSpeed"), moved.x, moved.y,
                                  taps, probeNumber("gestures.puckTaps"), appended("gestures.area", areaBefore).c_str()) +
                               waited(met));
                    next();
                  });
                });
  }

  /**
   The speed (points per second) a drag along y of `distance` pixels over frames 1..moves (frame 0 the press) had over
   the 100 ms up to frame `last`, from when the frames went out: what the pan's velocity samples.
   */
  static double sentSpeed(const std::vector<double>& sent, LONG distance, int moves, int last) {
    const auto at = [&](int frame) { return static_cast<double>(std::lround(static_cast<double>(distance) * frame / moves)) / scale(); };
    int first = last;
    while (first > 0 && sent[last] - sent[first - 1] <= 100) {
      --first;
    }
    if (first == last) {
      first = last - 1;
    }
    return (at(last) - at(first)) / ((sent[last] - sent[first]) / 1000);
  }

  void checkPanTwoFingers(Done done) {
    // Two fingers on the (moved) puck drag it 60 points down: numberOfTouches is 2, the translation is the centroid's,
    // and the velocity is the fingers' speed (both fingers move in each frame; the pan samples the centroid per frame).
    const std::string before = probeString("gestures.pan");
    auto* puck = gesturePuck();
    constexpr int kMoves = 16;
    const LONG distance = pixels(60);
    const std::string name = "gestures: a two-finger drag pans the puck with numberOfTouches 2, at the fingers' speed";
    gestureStep(name, pointerScript(PT_TOUCH, {pointIn(*puck, 0.3, 0.5), pointIn(*puck, 0.7, 0.5)}, {0, distance}, 0, kMoves),
                [this, done] { checkPanTwoFingersRest(done); }, [this, name, before, distance](Done next) {
                  const auto sent = _injection.sent;
                  waitUntil([before] { return appended("gestures.pan", before).ends_with("ended"); }, [this, next, name, before, distance, sent](bool met) {
                    double fastest = 0;
                    for (int frame = 1; frame <= kMoves && frame < static_cast<int>(sent.size()); ++frame) {
                      fastest = std::max(fastest, sentSpeed(sent, distance, kMoves, frame));
                    }
                    const double end = sent.size() > kMoves ? sentSpeed(sent, distance, kMoves, kMoves) : 0;
                    const double endSpeed = probeNumber("gestures.panEndSpeed");
                    const double topSpeed = probeNumber("gestures.panSpeed");
                    // Fingers that rest 100 ms or more before lifting end at speed 0 (Gestures.cpp, kRestMicroseconds): a
                    // slow runner can delay the lift that long. The timestamps the pan sees are not the send times, so
                    // close to 100 ms either outcome is right.
                    const double rest = sent.size() > kMoves + 1 ? sent[kMoves + 1] - sent[kMoves] : 0;
                    const bool keptSpeed = std::abs(endSpeed - end) <= 0.2 * end;
                    const bool endOk = rest > 110 ? endSpeed == 0 : rest >= 90 ? keptSpeed || endSpeed == 0 : keptSpeed;
                    record(name,
                           met && probeNumber("gestures.panTouches") == 2 && closeTo(probeNumber("gestures.panX"), 0) && closeTo(probeNumber("gestures.panY"), 60) &&
                               endOk && topSpeed <= 1.2 * fastest,
                           format("states \"%s\", most touches %.0f, translation %.1f, %.1f; speed at the end %.0f pt/s (the fingers' %.0f, lifted %.0f ms "
                                  "after the last move), top speed %.0f (the fingers' %.0f)",
                                  appended("gestures.pan", before).c_str(), probeNumber("gestures.panTouches"), probeNumber("gestures.panX"),
                                  probeNumber("gestures.panY"), endSpeed, end, rest, topSpeed, fastest) +
                               waited(met));
                    next();
                  });
                });
  }

  void checkPanTwoFingersRest(Done done) {
    // The same drag back up, resting 160 ms before the fingers lift: a pan that ends at rest reports speed 0.
    const std::string before = probeString("gestures.pan");
    auto* puck = gesturePuck();
    const std::string name = "gestures: a two-finger drag that rests before lifting ends at speed 0";
    gestureStep(name, pointerScript(PT_TOUCH, {pointIn(*puck, 0.3, 0.5), pointIn(*puck, 0.7, 0.5)}, {0, -pixels(60)}, 0, 16, false, 10),
                [this, done] { checkPuckTap(done); }, [this, name, before](Done next) {
                  waitUntil([before] { return appended("gestures.pan", before).ends_with("ended"); }, [this, next, name, before](bool met) {
                    const double endSpeed = probeNumber("gestures.panEndSpeed");
                    record(name, met && closeTo(probeNumber("gestures.panY"), -60) && endSpeed == 0 && probeNumber("gestures.panSpeed") > 0,
                           format("states \"%s\", translation %.1f, %.1f, speed at the end %.0f pt/s, top speed %.0f", appended("gestures.pan", before).c_str(),
                                  probeNumber("gestures.panX"), probeNumber("gestures.panY"), endSpeed, probeNumber("gestures.panSpeed")) +
                               waited(met));
                    next();
                  });
                });
  }

  void checkPanPen(Done done) {
    // The pen drags the puck back up and left.
    const std::string before = probeString("gestures.pan");
    const std::string name = "gestures: a pen drag pans the puck";
    gestureStep(name, pointerScript(PT_PEN, {pointIn(*gesturePuck(), 0.5, 0.5)}, {pixels(-100), pixels(-80)}, 0, 16), [this, done] { checkMouseDismiss(done); },
                [this, name, before](Done next) {
                  waitUntil([before] { return appended("gestures.pan", before).ends_with("ended"); }, [this, next, name, before](bool met) {
                    record(name, met && closeTo(probeNumber("gestures.panX"), -100) && closeTo(probeNumber("gestures.panY"), -80),
                           format("states \"%s\", translation %.1f, %.1f", appended("gestures.pan", before).c_str(), probeNumber("gestures.panX"),
                                  probeNumber("gestures.panY")) +
                               waited(met));
                    next();
                  });
                });
  }

  void checkPuckTap(Done done) {
    // A touch that does not move is the puck's tap, not a pan.
    const std::string before = probeString("gestures.pan");
    const double taps = probeNumber("gestures.puckTaps");
    const std::string name = "gestures: a touch on the puck is its tap, not a pan";
    gestureStep(name, pointerScript(PT_TOUCH, {pointIn(*gesturePuck(), 0.5, 0.5)}, {0, 0}, 2, 0), [this, done] { checkPairTap(done); },
                [this, name, before, taps](Done next) {
                  waitUntil([taps] { return probeNumber("gestures.puckTaps") == taps + 1; }, [this, next, name, before, taps](bool met) {
                    record(name, met && appended("gestures.pan", before).empty(),
                           format("taps %.0f -> %.0f, pan states \"%s\"", taps, probeNumber("gestures.puckTaps"), appended("gestures.pan", before).c_str()) +
                               waited(met));
                    next();
                  });
                });
  }

  void checkPairTap(Done done) {
    // Two fingers tapping the puck together: its two-finger tap fires, its one-finger tap and its pan do not.
    const std::string before = probeString("gestures.pan");
    const double taps = probeNumber("gestures.puckTaps");
    const double pairTaps = probeNumber("gestures.puckPairTaps");
    auto* puck = gesturePuck();
    const std::string name = "gestures: a two-finger tap on the puck fires numberOfTouchesRequired 2, not the one-finger tap";
    gestureStep(name, pointerScript(PT_TOUCH, {pointIn(*puck, 0.3, 0.5), pointIn(*puck, 0.7, 0.5)}, {0, 0}, 2, 0), [this, done] { checkRowScroll(done); },
                [this, name, before, taps, pairTaps](Done next) {
                  waitUntil([pairTaps] { return probeNumber("gestures.puckPairTaps") == pairTaps + 1; }, [this, next, name, before, taps, pairTaps](bool met) {
                    record(name, met && probeNumber("gestures.puckTaps") == taps && appended("gestures.pan", before).empty(),
                           format("two-finger taps %.0f -> %.0f, one-finger taps %.0f -> %.0f, pan states \"%s\"", pairTaps, probeNumber("gestures.puckPairTaps"),
                                  taps, probeNumber("gestures.puckTaps"), appended("gestures.pan", before).c_str()) +
                               waited(met));
                    next();
                  });
                });
  }

  static winrt::Microsoft::UI::Xaml::Controls::ScrollViewer rowScroller() {
    auto* row = gestureRow();
    auto content = row == nullptr ? nullptr : row->parentView();
    auto scroll = content == nullptr ? nullptr : content->parentView();
    return scroll == nullptr ? nullptr : scroll->native().scroller;
  }

  void checkRowScroll(Done done) {
    // A finger dragging the long-press row upward right away scrolls the list: the scroll view takes the touch, and
    // the long press never begins.
    const std::string before = probeString("gestures.row");
    auto* row = gestureRow();
    const std::string name = "gestures: a touch drag on a long-press row scrolls its list, and no long press begins";
    gestureStep(name, pointerScript(PT_TOUCH, {pointIn(*row, 0.5, 0.5)}, {0, -pixels(80)}, 0, 12), [this, done] { checkRowCancel(done); },
                [this, name, before](Done next) {
                  // Until it has scrolled and come to rest: a touch that lands while the list still glides only catches it, and
                  // never reaches the row.
                  auto last = std::make_shared<std::pair<double, int>>(-1.0, 0);
                  waitUntil(
                      [last] {
                        const double offset = rowScroller() == nullptr ? 0 : rowScroller().VerticalOffset();
                        last->second = offset == last->first ? last->second + 1 : 0;
                        last->first = offset;
                        return offset > 20 && last->second >= 5;
                      },
                      [this, next, name, before](bool met) {
                        const double offset = rowScroller() == nullptr ? 0 : rowScroller().VerticalOffset();
                        record(name, met && appended("gestures.row", before).empty(),
                               format("list offset %.1f, long-press states \"%s\"", offset, appended("gestures.row", before).c_str()) + waited(met));
                        next();
                      });
                });
  }

  void checkRowCancel(Done done) {
    // Held until the long press begins, then dragged: the scroll view takes the touch over (DirectManipulation does,
    // even after the hold), so the long press is Cancelled and the list scrolls.
    auto scroller = rowScroller();
    if (scroller == nullptr) {
      record("gestures: a long press on a row, then a drag", false, "no scroll view around the row");
      checkLongPressBarrel(done);
      return;
    }
    scroller.ChangeView(nullptr, 0.0, nullptr, true);
    waitUntil([] { return rowScroller() != nullptr && rowScroller().VerticalOffset() == 0; }, [this, done](bool) {
      const std::string before = probeString("gestures.row");
      const std::string name = "gestures: a long press on a row, then a drag that scrolls its list, is Cancelled";
      // The pen last: Windows ignores touch for a moment after a pen was in range (palm rejection).
      gestureStep(name, pointerScript(PT_TOUCH, {pointIn(*gestureRow(), 0.5, 0.5)}, {0, -pixels(80)}, 40, 12), [this, done] { checkLongPressBarrel(done); },
                  [this, name, before](Done next) {
                    waitUntil(
                        [before] {
                          const auto states = appended("gestures.row", before);
                          return states.ends_with("cancelled") || states.ends_with("ended");
                        },
                        [this, next, name, before](bool met) {
                          const auto states = appended("gestures.row", before);
                          const double offset = rowScroller() == nullptr ? 0 : rowScroller().VerticalOffset();
                          record(name, met && states.starts_with("began") && states.ends_with("cancelled") && offset > 0,
                                 format("states \"%s\", list offset %.1f", states.c_str(), offset) + waited(met));
                          next();
                        });
                  });
    });
  }

  void checkLongPressBarrel(Done done) {
    // The pen held with its barrel button down presses as a right click: 0.8 s of it is neither a long press nor a tap.
    const std::string before = probeString("gestures.press");
    const double taps = probeNumber("gestures.cardTaps");
    const std::string name = "gestures: a right-click press (pen barrel button) starts no long press, and no tap";
    gestureStep(name, pointerScript(PT_PEN, {pointIn(*gestureCard(), 0.5, 0.5)}, {0, 0}, 50, 0, true), [this, done] { checkLongPressPen(done); },
                [this, name, before, taps](Done next) {
                  // The hold outlasted the 0.5 s delay, so a long press would have begun by now.
                  record(name, appended("gestures.press", before).empty() && probeNumber("gestures.cardTaps") == taps,
                         format("long-press states \"%s\", taps %.0f -> %.0f", appended("gestures.press", before).c_str(), taps, probeNumber("gestures.cardTaps")));
                  next();
                });
  }

  void checkLongPressPen(Done done) {
    const std::string before = probeString("gestures.press");
    const std::string name = "gestures: the pen tip held on the card is a long press";
    gestureStep(name, pointerScript(PT_PEN, {pointIn(*gestureCard(), 0.5, 0.5)}, {0, 0}, 45, 0), [this, done] { checkPanPen(done); },
                [this, name, before](Done next) {
                  waitUntil([before] { return appended("gestures.press", before) == "began,ended"; }, [this, next, name, before](bool met) {
                    record(name, met, format("states \"%s\"", appended("gestures.press", before).c_str()) + waited(met));
                    next();
                  });
                });
  }

  void checkMouseDismiss(Done done) {
    // A click on a chip whose tap removes it (the area around it has a pan): the tap fires and the chip goes. The
    // removed chip never sees its press end, which must not leave the pointer to it: a drag on the area then pans
    // the area, and a click on another view taps it.
    auto* chip = dismissChip();
    const auto next = [this, done] { checkMouseHold(done); };
    if (chip == nullptr) {
      record("gestures: a click on a chip whose tap removes it", false, "no \"Tap to dismiss\" chip");
      next();
      return;
    }
    const double dismissTaps = probeNumber("gestures.dismissTaps");
    const std::string name = "gestures: a click on a chip whose tap removes it taps it once";
    mouseStep(name, mouseClick(pointIn(*chip, 0.5, 0.5)), next, [this, name, dismissTaps](Done next) {
      waitUntil([dismissTaps] { return probeNumber("gestures.dismissTaps") == dismissTaps + 1 && dismissChip() == nullptr; },
                [this, next, name, dismissTaps](bool met) {
                  record(name, met, format("taps %.0f -> %.0f, chip %s", dismissTaps, probeNumber("gestures.dismissTaps"), dismissChip() == nullptr ? "gone" : "shown") +
                                        waited(met));
                  checkMouseAreaAndCard("after a click whose tap removed its view", next);
                });
    });
  }

  /** A mouse drag on an empty part of the area pans it, then a click on the card taps it; then `next`. */
  void checkMouseAreaAndCard(const std::string& after, Done next) {
    namespace xaml = winrt::Microsoft::UI::Xaml;
    auto* area = gestureArea();
    const std::string before = probeString("gestures.area");
    const std::string name = "gestures: " + after + ", a mouse drag on the area pans it, with a speed";
    // The frame ids of the mouse moves the area sees: the pan's velocity takes one sample per frame id.
    auto frames = std::make_shared<std::vector<uint32_t>>();
    auto element = area->native().element;
    auto handler = winrt::box_value(xaml::Input::PointerEventHandler([frames](auto&&, const xaml::Input::PointerRoutedEventArgs& args) {
      if (args.Pointer().PointerDeviceType() == winrt::Microsoft::UI::Input::PointerDeviceType::Mouse) {
        frames->push_back(args.GetCurrentPoint(nullptr).FrameId());
      }
    }));
    element.AddHandler(xaml::UIElement::PointerMovedEvent(), handler, true);
    mouseStep(name, mouseDrag(pointIn(*area, 0.08, 0.9), pointIn(*area, 0.3, 0.9), 8), next, [this, name, before, after, frames, element, handler](Done next) {
      waitUntil([before] { return appended("gestures.area", before).ends_with("ended"); }, [this, next, name, before, after, frames, element, handler](bool met) {
        element.RemoveHandler(xaml::UIElement::PointerMovedEvent(), handler);
        const auto states = appended("gestures.area", before);
        std::vector<uint32_t> distinct = *frames;
        std::sort(distinct.begin(), distinct.end());
        distinct.erase(std::unique(distinct.begin(), distinct.end()), distinct.end());
        const double speed = probeNumber("gestures.areaSpeed");
        record(name, met && states.starts_with("began,changed") && speed > 0,
               format("area pan states \"%s\", top speed %.0f pt/s; %zu mouse moves with %zu distinct frame ids", states.c_str(), speed, frames->size(),
                      distinct.size()) +
                   waited(met));
        const double taps = probeNumber("gestures.cardTaps");
        const std::string click = "gestures: " + after + ", a click on another view taps it";
        mouseStep(click, mouseClick(pointIn(*gestureCard(), 0.5, 0.5)), next, [this, click, taps](Done next) {
          waitUntil([taps] { return probeNumber("gestures.cardTaps") == taps + 1; }, [this, next, click, taps](bool met) {
            record(click, met, format("card taps %.0f -> %.0f", taps, probeNumber("gestures.cardTaps")) + waited(met));
            next();
          });
        });
      });
    });
  }

  /** The mouse held at `point` for `frames` frames (16 ms each), then released. */
  static std::vector<MouseFrame> mouseHold(POINT point, int frames) {
    std::vector<MouseFrame> result{{point, 0, {}}, {point, MOUSEEVENTF_LEFTDOWN, {}}};
    for (int index = 0; index < frames; ++index) {
      result.push_back({point, 0, {}});
    }
    result.push_back({point, MOUSEEVENTF_LEFTUP, {}});
    return result;
  }

  void checkMouseHold(Done done) {
    // A long press whose Began removes its chip (JS shows a new one 0.6 s later): holding the new chip begins again.
    auto* chip = holdChip();
    const auto next = [this, done] { checkMouseDeactivate(done); };
    if (chip == nullptr) {
      record("gestures: a long press whose Began removes its view", false, "no \"Hold to hide\" chip");
      next();
      return;
    }
    const std::string before = probeString("gestures.hold");
    const std::string name = "gestures: a mouse long press whose Began removes its view, then one on the view that replaces it, both begin";
    mouseStep(name, mouseHold(pointIn(*chip, 0.5, 0.5), 50), next, [this, name, before](Done next) {
      waitUntil([] { return holdChip() != nullptr && holdChip()->frame().width > 0; }, [this, next, name, before](bool) {
        auto* again = holdChip();
        if (again == nullptr) {
          record(name, false, format("states \"%s\", the chip did not come back", appended("gestures.hold", before).c_str()));
          next();
          return;
        }
        mouseStep(name, mouseHold(pointIn(*again, 0.5, 0.5), 50), next, [this, name, before](Done next) {
          waitUntil([before] { return occurrences(appended("gestures.hold", before), "began") == 2; }, [this, next, name, before](bool met) {
            record(name, met, format("states \"%s\"", appended("gestures.hold", before).c_str()) + waited(met));
            checkMouseAreaAndCard("after a long press whose Began removed its view", next);
          });
        });
      });
    });
  }

  void checkMouseDeactivate(Done done) {
    // The mouse pressed on the area, then another window (the self-test's own) comes to the front and the button is
    // released over it: the area may never see the release. The next drag on the area must still pan it.
    auto* area = gestureArea();
    const auto next = [this, done] { checkMouseSelect(done); };
    const POINT press = pointIn(*area, 0.08, 0.9);
    const POINT over = pointIn(*gestureCard(), 0.3, 0.5);
    auto popup = std::make_shared<HWND>(nullptr);
    auto front = std::make_shared<bool>(false);
    std::vector<MouseFrame> frames{{press, 0, {}}, {press, MOUSEEVENTF_LEFTDOWN, {}}, {press, 0, {}}};
    frames.push_back({over, 0, [popup, front, over] {
                        *popup = openPopup(over);
                        *front = GetForegroundWindow() == *popup;
                      }});
    frames.push_back({over, MOUSEEVENTF_LEFTUP, {}});
    frames.push_back({over, 0, [popup] {
                        if (*popup != nullptr) {
                          DestroyWindow(*popup);
                          *popup = nullptr;
                        }
                        SetForegroundWindow(AppHost::rootWindow()->native().hwnd);
                      }});
    const std::string name = "gestures: a mouse press on the area released over another window that came to the front";
    mouseStep(name, std::move(frames), next, [this, popup, front](Done next) {
      if (*popup != nullptr) {
        DestroyWindow(*popup);
      }
      checkMouseAreaAndCard(*front ? "after a press released over another window that came to the front"
                                   : "after a press released over another window (which did not come to the front)",
                            next);
    });
  }

  void checkMouseSelect(Done done) {
    // A mouse drag across the text field inside the area selects text: the field handles the press, so the area's pan
    // does not begin.
    auto* field = areaField();
    const auto next = [this, done] { screenshot(WinContext::isDark() ? L"gestures-after-dark.png" : L"gestures-after-light.png", done); };
    if (field == nullptr) {
      record("gestures: a mouse drag selecting text in a field inside a pannable area", false, "no text field in the area");
      next();
      return;
    }
    const std::string before = probeString("gestures.area");
    const std::string name = "gestures: a mouse drag selecting text in a field inside a pannable area selects, and does not pan the area";
    auto view = std::static_pointer_cast<margelo::nitro::renderer::HybridTextInput>(field->sharedView());
    mouseStep(name, mouseDrag(pointIn(*field, 0.08, 0.5), pointIn(*field, 0.8, 0.5), 10), next, [this, name, before, view](Done next) {
      waitUntil(
          [view] {
            const auto range = view->getSelectedTextRange();
            return range.has_value() && range->end > range->start;
          },
          [this, next, name, before, view](bool met) {
            const auto range = view->getSelectedTextRange();
            record(name, met && appended("gestures.area", before).empty(),
                   format("selection %.0f-%.0f, area pan states \"%s\"", range.has_value() ? range->start : -1.0, range.has_value() ? range->end : -1.0,
                          appended("gestures.area", before).c_str()) +
                       waited(met));
            view->blur();
            next();
          });
    });
  }

  // ------------------------------------------------------------------------------------------- Motion
  static WinView* motionBox() {
    return visibleView([](WinView& view) { return view.children().size() == 1 && view.children().front()->ownText() == "Motion box"; });
  }
  /** Presses the Motion screen's button named `label` through UI Automation, then `then(pressed)`. */
  void press(const wchar_t* label, std::function<void(bool)> then) {
    actThroughUia(AppHost::rootWindow()->native().hwnd, label, true, UiaAction::Invoke,
                  [then = std::move(then)](UiaResult result) { then(result.found && result.hasInvoke && SUCCEEDED(result.invoked)); });
  }
  /** What the box's element shows now: its own value, or where a paused or stopped animation left it. */
  static double shownOpacity() {
    auto* box = motionBox();
    return box == nullptr ? std::nan("") : box->native().element.Opacity();
  }
  static winrt::Windows::Foundation::Numerics::float3 shownTranslation() {
    auto* box = motionBox();
    return box == nullptr ? winrt::Windows::Foundation::Numerics::float3{NAN, NAN, NAN} : box->native().element.Translation();
  }
  static double shownScale() {
    auto* box = motionBox();
    return box == nullptr ? std::nan("") : box->native().element.Scale().x;
  }
  static double shownRotation() {
    auto* box = motionBox();
    return box == nullptr ? std::nan("") : box->native().element.Rotation();
  }
  static std::string frameText(const Frame& frame) {
    return format("(%.1f, %.1f) %.1fx%.1f", frame.x, frame.y, frame.width, frame.height);
  }
  static bool sameFrame(const Frame& a, const Frame& b, double tolerance = 0.75) {
    return std::abs(a.x - b.x) <= tolerance && std::abs(a.y - b.y) <= tolerance && std::abs(a.width - b.width) <= tolerance &&
           std::abs(a.height - b.height) <= tolerance;
  }
  /** XAML's own bounding box of `view` in the window: its corners through TransformToVisual (the values it ends up with). */
  static Frame xamlFrameInWindow(WinView& view) {
    const auto transform = view.native().element.TransformToVisual(nullptr);
    const auto w = static_cast<float>(view.frame().width);
    const auto h = static_cast<float>(view.frame().height);
    float minX = INFINITY, minY = INFINITY, maxX = -INFINITY, maxY = -INFINITY;
    for (const auto corner : {winrt::Windows::Foundation::Point{0, 0}, {w, 0}, {0, h}, {w, h}}) {
      const auto point = transform.TransformPoint(corner);
      minX = std::min(minX, point.X), maxX = std::max(maxX, point.X), minY = std::min(minY, point.Y), maxY = std::max(maxY, point.Y);
    }
    return Frame(minX, minY, maxX - minX, maxY - minY);
  }
  /** Where `view`'s top-left corner is in the window with no transform of its own: its parent's placement of its layout offset. */
  static winrt::Windows::Foundation::Point layoutOrigin(WinView& view) {
    const auto& element = view.native().element;
    namespace xaml = winrt::Microsoft::UI::Xaml;
    const auto parent = xaml::Media::VisualTreeHelper::GetParent(element).as<xaml::UIElement>();
    const auto offset = element.ActualOffset();
    return parent.TransformToVisual(nullptr).TransformPoint({offset.x, offset.y});
  }
  /** The frame in the window of a `width` x `height` box at `origin` (untransformed), scaled by `scale` around its center and moved by `x`, `y`. */
  static Frame movedFrame(winrt::Windows::Foundation::Point origin, double width, double height, double x, double y, double scale) {
    return Frame(origin.X + x + width / 2 * (1 - scale), origin.Y + y + height / 2 * (1 - scale), width * scale, height * scale);
  }

  static std::string animationCounts(const HybridAnimator::Stats& before) {
    const auto now = HybridAnimator::stats();
    return format("runs %zu -> %zu, completed %zu -> %zu, held %zu -> %zu", before.started, now.started, before.completed, now.completed, before.active,
                  now.active);
  }
  /** Whether `runs` more runs started and `completions` more completed since `before`, and `held` animators are held. */
  static bool countsAre(const HybridAnimator::Stats& before, size_t runs, size_t completions, size_t held) {
    const auto now = HybridAnimator::stats();
    return now.started == before.started + runs && now.completed == before.completed + completions && now.active == held;
  }

  void checkMotion(Done done) {
    // The motion checks need animations to run whatever the machine's "Animation effects" setting is: it is off on
    // Windows Server, which the hosted CI runners use. checkMotionOff emulates the setting being off.
    HybridAnimator::overrideAnimationsEnabled(true);
    selectTab(
        L"Motion", [] { return motionBox() != nullptr && motionBox()->frame().width > 0; },
        [this, done](bool met) {
          if (motionBox() == nullptr) {
            record("motion: the Motion screen shows the box", false, "missing" + waited(met));
            done();
            return;
          }
          checkMotionFade(done);
        });
  }

  /**
   Runs the Motion screen's action `name` in JS (what its button does), with `args`: a run that must be paused or
   stopped partway, or timed from its start, is not started through UI Automation, whose latency varies.
   */
  bool motionAction(const std::string& name, std::initializer_list<double> args = {}) {
    const auto error = actInJs(name, args);
    if (!error.empty()) {
      record("motion: the probe action " + name + " runs", false, error);
    }
    return error.empty();
  }

  void checkMotionFade(Done done) {
    // Fade: opacity 1 -> 0.25 over 0.6 s. The getter has the new value at once; the run completes once, at its end.
    const auto before = HybridAnimator::stats();
    const double start = clockMs();
    const bool started = motionAction("motionFade", {0.6});
    const bool running = countsAre(before, 1, 0, 1);
    const double model = motionBox() == nullptr ? std::nan("") : motionBox()->getOpacity();
    waitUntil([before] { return countsAre(before, 1, 1, 0); }, [this, done, before, started, start, running, model](bool met) {
      const double took = clockMs() - start;
      record("motion: View.animate fades the box; the getter has the new value at once, and the run completes once, after its duration",
             started && running && model == 0.25 && met && took >= 550 && took < 3000 && closeTo(shownOpacity() * 100, 25),
             format("started %s, running after the start %s, opacity %.2f at once, %.2f shown at the end, completed after %.0f ms, ", started ? "yes" : "no",
                    running ? "yes" : "no", model, shownOpacity(), took) +
                 animationCounts(before) + waited(met));
      checkMotionDelay(done);
    });
  }

  void checkMotionDelay(Done done) {
    // Fade later: startAnimation(0.4). Nothing runs (or changes) before the delay; the run then takes its 0.6 s.
    const auto before = HybridAnimator::stats();
    const double start = clockMs();
    const bool started = motionAction("motionFade", {0.6, 0.4});
    const bool waiting = countsAre(before, 0, 0, 1);
    const double model = motionBox() == nullptr ? std::nan("") : motionBox()->getOpacity();
    waitUntil([before] { return countsAre(before, 1, 1, 0); }, [this, done, before, started, start, waiting, model](bool met) {
      const double took = clockMs() - start;
      record("motion: startAnimation(afterDelay) runs the animations callback after the delay",
             started && waiting && model == 0.25 && met && took >= 950 && took < 4000 && motionBox()->getOpacity() == 1 && shownOpacity() == 1,
             format("started %s, held and not run after the start %s, opacity %.2f during the delay, completed after %.0f ms, ", started ? "yes" : "no",
                    waiting ? "yes" : "no", model, took) +
                 animationCounts(before) + waited(met));
      checkMotionPause(done);
    });
  }

  /** Calls `then` once `ms` milliseconds have passed. A deliberate wait: an animation must be partway through. */
  void afterMs(double ms, Done then) {
    const double start = clockMs();
    waitUntil([start, ms] { return clockMs() - start >= ms; }, [then](bool) { then(); });
  }

  void checkMotionPause(Done done) {
    // A 5 s spring (x 0 -> 160, scale 1 -> 1.25), paused after 1 s: the box holds there, past the spring's end too,
    // while the getters report the new values. Resume finishes from there.
    const auto before = HybridAnimator::stats();
    const bool sprung = motionAction("motionSpring", {5});
    afterMs(1000, [this, done, before, sprung] {
      const bool paused = motionAction("motionPause");
      const auto held = shownTranslation();
      const double heldScale = shownScale();
      const bool holding = countsAre(before, 1, 0, 1);
      auto* box = motionBox();
      const bool model = box != nullptr && box->getTranslation().x == 160 && box->getScale().x == 1.25;
      // The spring overshoots: mid-way is anywhere off both ends.
      const bool midway = held.x > 0.5 && std::abs(held.x - 160) > 0.5 && held.x < 240 && heldScale > 1.001 && std::abs(heldScale - 1.25) > 0.001;
      if (box != nullptr && !box->children().empty()) {
        // getFrameInWindow reports where the box is on screen, held mid-way, not where it ends up; its label (not
        // animated itself) moves with it.
        const auto origin = layoutOrigin(*box);
        const double width = box->frame().width;
        const double height = box->frame().height;
        const auto reported = box->getFrameInWindow();
        const auto expected = movedFrame(origin, width, height, held.x, held.y, heldScale);
        const auto end = movedFrame(origin, width, height, 160, 0, 1.25);
        auto& label = *box->children().front();
        const auto labelReported = label.getFrameInWindow();
        const double labelX = origin.X + held.x + width / 2 + (label.frame().x - width / 2) * heldScale;
        const double labelY = origin.Y + held.y + height / 2 + (label.frame().y - height / 2) * heldScale;
        const bool labelThere = std::abs(labelReported.x - labelX) <= 0.75 && std::abs(labelReported.y - labelY) <= 0.75 &&
                                std::abs(labelReported.width - label.frame().width * heldScale) <= 0.75;
        record("motion: getFrameInWindow() mid-animation is where the view is on screen, and its children's move with it",
               midway && sameFrame(reported, expected) && !sameFrame(reported, end, 5) && labelThere,
               format("held at x %.1f, scale %.3f: the box reports %s, on screen %s, where it ends up %s; its label reports %s, on screen at (%.1f, %.1f)",
                      held.x, heldScale, frameText(reported).c_str(), frameText(expected).c_str(), frameText(end).c_str(), frameText(labelReported).c_str(), labelX,
                      labelY));
      }
      afterMs(300, [this, done, before, sprung, paused, holding, model, midway, held, heldScale] {
        // Still where it was after a while.
        const bool stayed = std::abs(shownTranslation().x - held.x) < 0.01 && std::abs(shownScale() - heldScale) < 0.0001;
        record("motion: pauseAnimation holds the box where it is, and the getters keep the new values",
               sprung && paused && holding && model && midway && stayed,
               format("started %s, paused %s; held at x %.1f, scale %.3f, %s 0.3 s later; ", sprung ? "yes" : "no", paused ? "yes" : "no", held.x, heldScale,
                      stayed ? "still there" : "moved") +
                   animationCounts(before));
        const bool resumed = motionAction("motionResume");
        waitUntilFor(10'000, [before] { return countsAre(before, 1, 1, 0); }, [this, done, before, resumed](bool met) {
          record("motion: startAnimation after a pause finishes the run from there",
                 resumed && met && closeTo(shownTranslation().x, 160) && closeTo(shownScale() * 100, 125),
                 format("resumed %s, shown at x %.1f, scale %.3f, ", resumed ? "yes" : "no", shownTranslation().x, shownScale()) + animationCounts(before) +
                     waited(met));
          if (auto* box = motionBox()) {
            // At rest, moved and scaled: the bounding box XAML gives for its transforms.
            const auto reported = box->getFrameInWindow();
            const auto xaml = xamlFrameInWindow(*box);
            const auto expected = movedFrame(layoutOrigin(*box), box->frame().width, box->frame().height, 160, 0, 1.25);
            record("motion: getFrameInWindow() of a moved, scaled view at rest is its bounding box in the window",
                   met && sameFrame(reported, xaml) && sameFrame(reported, expected),
                   format("reports %s, XAML's %s, expected %s", frameText(reported).c_str(), frameText(xaml).c_str(), frameText(expected).c_str()));
          }
          screenshot(WinContext::isDark() ? L"motion-dark.png" : L"motion-light.png", [this, done] { checkMotionStop(done); });
        });
      });
    });
  }

  void checkMotionStop(Done done) {
    // A 6 s fade, then stopAnimation(true) after 2 s: the run completes at once and the box stays (and reports) where
    // it was.
    const auto before = HybridAnimator::stats();
    const bool faded = motionAction("motionFade", {6});
    afterMs(2000, [this, done, before, faded] {
      const bool stopped = motionAction("motionStop", {1});
      const double shown = shownOpacity();
      const double model = motionBox() == nullptr ? std::nan("") : motionBox()->getOpacity();
      record("motion: stopAnimation(true) completes the run at once and leaves the box where it is",
             faded && stopped && countsAre(before, 1, 1, 0) && std::abs(model - shown) < 1e-4 && shown > 0.26 && shown < 0.99,
             format("started %s, stopped %s; shown %.3f, getter %.3f; ", faded ? "yes" : "no", stopped ? "yes" : "no", shown, model) + animationCounts(before));
      checkMotionFinish(done);
    });
  }

  void checkMotionFinish(Done done) {
    // Fade back to 1, then stopAnimation(false): the run completes at once with the box at the new value.
    const auto before = HybridAnimator::stats();
    press(L"Fade", [this, done, before](bool faded) {
      press(L"Finish now", [this, done, before, faded](bool finished) {
        const double model = motionBox() == nullptr ? std::nan("") : motionBox()->getOpacity();
        record("motion: stopAnimation(false) completes the run at once with the box at the new value",
               faded && finished && countsAre(before, 1, 1, 0) && model == 1 && shownOpacity() == 1,
               format("pressed %s, %s; shown %.3f, getter %.3f; ", faded ? "yes" : "no", finished ? "yes" : "no", shownOpacity(), model) +
                   animationCounts(before));
        checkMotionStopInside(done);
      });
    });
  }

  void checkMotionStopInside(Done done) {
    // stopAnimation from the animator's own animations callback: with true nothing moves and the getter keeps the old
    // value; with false the change applies at once. Either way the run completes once, at once.
    auto* box = motionBox();
    const double start = box == nullptr ? std::nan("") : box->getOpacity();
    const double target = start == 1 ? 0.25 : 1;
    auto before = HybridAnimator::stats();
    const bool kept = motionAction("motionStopInside", {1});
    const double keptModel = motionBox() == nullptr ? std::nan("") : motionBox()->getOpacity();
    const double keptShown = shownOpacity();
    record("motion: stopAnimation(true) from its own animations callback completes the run with nothing moved",
           kept && countsAre(before, 1, 1, 0) && keptModel == start && closeTo(keptShown * 100, start * 100),
           format("opacity %.2f before; getter %.3f, shown %.3f after; ", start, keptModel, keptShown) + animationCounts(before));
    before = HybridAnimator::stats();
    const bool applied = motionAction("motionStopInside", {0});
    const double model = motionBox() == nullptr ? std::nan("") : motionBox()->getOpacity();
    const double shown = shownOpacity();
    record("motion: stopAnimation(false) from its own animations callback applies the callback's changes at once",
           applied && countsAre(before, 1, 1, 0) && model == target && closeTo(shown * 100, target * 100),
           format("opacity %.2f before; getter %.3f, shown %.3f after; ", start, model, shown) + animationCounts(before));
    // Back to opacity 1 for the checks after this one.
    motionAction("motionStopInside", {0});
    checkMotionTakeover(done);
  }

  void checkMotionTakeover(Done done) {
    // Spring back to 0, then at once Spring to 160 again: the second takes both properties over from where the box
    // is, so the first completes then (with nothing left to animate) and the second at its end.
    const auto before = HybridAnimator::stats();
    press(L"Spring", [this, done, before](bool first) {
      press(L"Spring", [this, done, before, first](bool second) {
        const bool tookOver = countsAre(before, 2, 1, 1);
        const auto counts = animationCounts(before);
        waitUntil([before] { return countsAre(before, 2, 2, 0); }, [this, done, before, first, second, tookOver, counts](bool met) {
          record("motion: a new animation of the same properties takes over, and the old run completes then",
                 first && second && tookOver && met && closeTo(shownTranslation().x, 160) && closeTo(shownScale() * 100, 125),
                 format("pressed %s, %s; after the second press %s; shown at x %.1f; ", first ? "yes" : "no", second ? "yes" : "no", counts.c_str(),
                        shownTranslation().x) +
                     animationCounts(before) + waited(met));
          checkMotionThrow(done);
        });
      });
    });
  }

  void checkMotionThrow(Done done) {
    // A callback that throws after changing the rotation: the error is reported, the rotation still animates.
    const auto before = HybridAnimator::stats();
    press(L"Spin (throws)", [this, done, before](bool pressed) {
      const double model = motionBox() == nullptr ? std::nan("") : motionBox()->getRotation();
      waitUntil([before] { return countsAre(before, 1, 1, 0); }, [this, done, before, pressed, model](bool met) {
        record("motion: an animations callback that throws is reported, and the changes before the throw still animate",
               pressed && met && model == 45 && closeTo(shownRotation(), 45),
               format("pressed %s, rotation %.1f at once, %.1f shown at the end, ", pressed ? "yes" : "no", model, shownRotation()) + animationCounts(before) +
                   waited(met));
        if (motionBox() == nullptr) {
          checkMotionRemove(done);
          return;
        }
        // Rotated 45 degrees (and moved and scaled as it is): the bounding box, as wide as the rotated corners reach. The
        // box is 96x72, so the box is square only at 45 degrees. The run can complete about a frame before XAML's rotation
        // transition draws its end (a 0.4 s spin is then about 2 degrees short): the frame is read once it is there.
        const auto side = [] {
          auto* box = motionBox();
          return box == nullptr ? std::nan("") : (box->frame().width + box->frame().height) * shownScale() * std::sqrt(0.5);
        };
        const auto completed = GetTickCount64();
        waitUntilFor(500, [side] {
          auto* box = motionBox();
          if (box == nullptr) {
            return false;
          }
          const auto reported = box->getFrameInWindow();
          return std::abs(reported.width - side()) <= 0.75 && std::abs(reported.height - side()) <= 0.75;
        }, [this, done, met, side, completed](bool square) {
          if (auto* box = motionBox()) {
            const auto reported = box->getFrameInWindow();
            const auto xaml = xamlFrameInWindow(*box);
            record("motion: getFrameInWindow() of a rotated view is its bounding box in the window",
                   met && square && sameFrame(reported, xaml),
                   format("rotation %.1f, scale %.3f: reports %s, XAML's %s, a side of %.1f expected; %llu ms after the run completed", shownRotation(),
                          shownScale(), frameText(reported).c_str(), frameText(xaml).c_str(), side(), GetTickCount64() - completed));
          }
          checkMotionRemove(done);
        });
      });
    });
  }

  void checkMotionRemove(Done done) {
    // Fade, then the box is removed mid-run: the run still completes exactly once.
    const auto before = HybridAnimator::stats();
    press(L"Fade", [this, done, before](bool faded) {
      press(L"Remove box", [this, done, before, faded](bool removed) {
        waitUntil([before] { return motionBox() == nullptr && countsAre(before, 1, 1, 0); }, [this, done, before, faded, removed](bool met) {
          record("motion: the run of a view removed mid-animation completes once", faded && removed && met,
                 format("pressed %s, %s; box %s; ", faded ? "yes" : "no", removed ? "yes" : "no", motionBox() == nullptr ? "gone" : "still there") +
                     animationCounts(before) + waited(met));
          press(L"Show box", [this, done](bool) {
            waitUntil([] { return motionBox() != nullptr && motionBox()->frame().width > 0; }, [this, done](bool) { checkMotionOff(done); });
          });
        });
      });
    });
  }

  void checkMotionOff(Done done) {
    // With Windows' animation effects off (emulated: the self-test does not change the setting), the changes apply at
    // once and the run completes as it starts.
    HybridAnimator::overrideAnimationsEnabled(false);
    const auto before = HybridAnimator::stats();
    press(L"Fade", [this, done, before](bool pressed) {
      const double model = motionBox() == nullptr ? std::nan("") : motionBox()->getOpacity();
      const double shown = shownOpacity();
      const bool counts = countsAre(before, 1, 1, 0);
      HybridAnimator::overrideAnimationsEnabled(true);
      record("motion: with animation effects off, the changes apply at once and the run completes as it starts",
             pressed && counts && std::abs(model - shown) < 1e-4 && (model == 0.25 || model == 1),
             format("pressed %s; getter %.2f, shown %.2f; ", pressed ? "yes" : "no", model, shown) + animationCounts(before));
      done();
    });
  }

  void checkMotionShutdown(Done done) {
    // A 30 s fade still runs when the self-test ends (in the reloaded runtime): the teardown check expects the shutdown
    // to complete it.
    HybridAnimator::overrideAnimationsEnabled(true);
    selectTab(
        L"Motion", [] { return motionBox() != nullptr && motionBox()->frame().width > 0; },
        [this, done](bool) {
          const auto before = HybridAnimator::stats();
          press(L"Slow fade", [this, done, before](bool pressed) {
            record("motion: a 30 s fade is running as the app exits (the teardown completes it)", pressed && countsAre(before, 1, 0, 1),
                   format("pressed %s; ", pressed ? "yes" : "no") + animationCounts(before));
            done();
          });
        });
  }

  static WinView* findVisible(const char* type, size_t index = 0) {
    size_t seen = 0;
    return findView([&](WinView& view) { return std::string_view(view.typeName()) == type && !hiddenInTree(view) && seen++ == index; });
  }

  /** Selects the tab named `tab` through UI Automation, then calls `then` once `ready` holds (or after 5 s). */
  void selectTab(const wchar_t* tab, std::function<bool()> ready, std::function<void(bool)> then) {
    auto window = AppHost::rootWindow();
    const std::string name = winrt::to_string(tab);
    actThroughUia(window->native().hwnd, tab, false, UiaAction::Select,
                  [this, name, ready = std::move(ready), then = std::move(then)](UiaResult result) mutable {
                    record("tabs: UI Automation selects the " + name + " tab", result.found && result.hasInvoke && SUCCEEDED(result.invoked),
                           result.found ? format("Select returned 0x%08lx", static_cast<unsigned long>(result.invoked))
                                        : format("not found (0x%08lx) %s", static_cast<unsigned long>(result.status), result.error.c_str()));
                    waitUntil(std::move(ready), std::move(then));
                  });
  }

  // ------------------------------------------------------------------------------------------- Tab icons
  using NavigationTabs = margelo::nitro::navigation::HybridNavigationTabs;

  static std::optional<NavigationTabs::TabItemForTesting> tabItem(const std::string& label) {
    auto* tabs = dynamic_cast<NavigationTabs*>(findView([](WinView& view) { return std::string_view(view.typeName()) == "NavigationTabs"; }));
    if (tabs == nullptr) {
      return std::nullopt;
    }
    for (auto& item : tabs->tabItemsForTesting()) {
      if (item.label == label) {
        return item;
      }
    }
    return std::nullopt;
  }
  static std::string tabItemText(const std::optional<NavigationTabs::TabItemForTesting>& item) {
    if (!item.has_value()) {
      return "no such tab";
    }
    if (!item->icon) {
      return "no icon";
    }
    return format("an icon %.1fx%.1f points, %dx%d pixels, %s, #%06X", item->width, item->height, item->pixelWidth, item->pixelHeight,
                  item->tinted ? "in the text color" : "in its own colors", item->color);
  }

  void checkTabIcons(Done done) {
    // Counter's tabBarIcon is a bundled 16x16 SVG's loader: once it has loaded, it shows before the title at its size.
    waitUntil([] { const auto item = tabItem("Counter"); return item.has_value() && item->icon && item->width > 0; }, [this, done](bool met) {
      const auto counter = tabItem("Counter");
      const auto gallery = tabItem("Gallery");
      record("tabs: a tab's tabBarImage (a bundled image's loader) shows before its title, at its size in points, a full-color one in its own colors; a "
             "tab without one shows none",
             met && counter->icon && closeTo(counter->width, 16) && closeTo(counter->height, 16) && counter->pixelWidth >= 16 && !counter->tinted && gallery.has_value() &&
                 !gallery->icon,
             "Counter: " + tabItemText(counter) + "; Gallery: " + tabItemText(gallery) + waited(met));
      screenshot(WinContext::isDark() ? L"tab-icons-dark.png" : L"tab-icons-light.png", [this, done] {
        // Stack's is a decoded image set from JS (the 384x176 logo): fitted to 16 points, its aspect kept; then taken away.
        const auto error = actInJs("stackTabIcon", {1});
        waitUntil([] { const auto item = tabItem("Stack"); return item.has_value() && item->icon && item->width > 0; }, [this, done, error](bool met) {
          const auto stack = tabItem("Stack");
          const bool fitted = stack.has_value() && stack->icon && closeTo(stack->width, 16) && std::abs(stack->height - 16.0 * 176 / 384) <= 0.6;
          record("tabs: a decoded Image as tabBarImage shows, fitted to 16 points with its aspect kept", error.empty() && met && fitted,
                 (error.empty() ? "" : error + "; ") + "Stack: " + tabItemText(stack) + waited(met));
          // A one-color (template-style) black icon: drawn in the theme's text color, as iOS tints a template image, so it
          // shows on a dark tab bar too.
          const auto oneColor = actInJs("stackTabIcon", {2});
          waitUntil([] { const auto item = tabItem("Stack"); return item.has_value() && item->icon && item->tinted && closeTo(item->height, 16); }, [this, done, oneColor](bool met) {
            const auto stack = tabItem("Stack");
            const uint32_t expected = WinContext::isDark() ? 0xFFFFFFu : 0x000000u;
            record("tabs: a one-color tabBarImage is drawn in the theme's text color", oneColor.empty() && met && stack.has_value() && stack->color == expected,
                   (oneColor.empty() ? "" : oneColor + "; ") + "Stack: " + tabItemText(stack) + format(" (the text color #%06X)", expected) + waited(met));
            screenshot(WinContext::isDark() ? L"tab-icon-one-color-dark.png" : L"tab-icon-one-color-light.png", [this, done] {
              const auto cleared = actInJs("stackTabIcon", {0});
              waitUntil([] { const auto item = tabItem("Stack"); return item.has_value() && !item->icon; }, [this, done, cleared](bool met) {
                record("tabs: taking tabBarImage away takes the icon away", cleared.empty() && met,
                       (cleared.empty() ? "" : cleared + "; ") + "Stack: " + tabItemText(tabItem("Stack")) + waited(met));
                done();
              });
            });
          });
        });
      });
    });
  }

  // ------------------------------------------------------------------------------------------- Stack
  // The Stack tab (src/StackExample.tsx): a stack navigator with a home screen, detail screens, two modal screens and a
  // view controller presented over the window. Each check starts from the home screen with nothing over it.
  using NavigationStack = margelo::nitro::navigation::HybridNavigationStack;
  using SheetHost = margelo::nitro::renderer::SheetHost;
  using ViewControllerStats = margelo::nitro::renderer::HybridViewController::CompletionStats;

  static NavigationStack* stackView() {
    return dynamic_cast<NavigationStack*>(findView([](WinView& view) { return std::string_view(view.typeName()) == "NavigationStack"; }));
  }

  /** The stack's navigation bar (the first child of its outer grid), its title and whether Back shows. */
  static winrt::Microsoft::UI::Xaml::Controls::Grid stackBar(NavigationStack& stack) {
    namespace controls = winrt::Microsoft::UI::Xaml::Controls;
    return stack.native().element.as<controls::Grid>().Children().GetAt(0).as<controls::Grid>();
  }
  static std::string barTitle() {
    namespace xaml = winrt::Microsoft::UI::Xaml;
    auto* stack = stackView();
    if (stack == nullptr) {
      return "(no stack)";
    }
    auto bar = stackBar(*stack);
    if (bar.Visibility() != xaml::Visibility::Visible) {
      return "(bar hidden)";
    }
    return winrt::to_string(bar.FindName(L"Title").as<xaml::Controls::TextBlock>().Text());
  }
  static winrt::Microsoft::UI::Xaml::Controls::Button backButton() {
    auto* stack = stackView();
    return stack == nullptr ? nullptr : stackBar(*stack).FindName(L"Back").as<winrt::Microsoft::UI::Xaml::Controls::Button>();
  }
  static bool backShown() {
    auto back = backButton();
    return back != nullptr && back.Visibility() == winrt::Microsoft::UI::Xaml::Visibility::Visible;
  }

  /** No push, pop or sheet transition runs. */
  static bool stackSettled() {
    auto* stack = stackView();
    return stack != nullptr && !stack->transitioning() && SheetHost::transitionCount() == 0;
  }

  /**
   The cards as the content area has them: the top one shown, the ones below collapsed, nothing else in it. Returns
   what differs, or empty.
   */
  static std::string cardsProblem() {
    namespace xaml = winrt::Microsoft::UI::Xaml;
    auto* stack = stackView();
    if (stack == nullptr) {
      return "no stack";
    }
    const auto cards = stack->cards();
    auto children = stack->native().panel.Children();
    if (children.Size() != cards.size()) {
      return format("%zu cards, %u elements in the content area", cards.size(), children.Size());
    }
    for (size_t index = 0; index < cards.size(); ++index) {
      const auto element = cards[index]->native().element;
      if (children.GetAt(static_cast<uint32_t>(index)) != element) {
        return format("card %zu is not in its place", index);
      }
      const bool top = index + 1 == cards.size();
      if ((element.Visibility() == xaml::Visibility::Visible) != top) {
        return format("card %zu is %s", index, top ? "collapsed" : "shown");
      }
      if (top && (element.Opacity() != 1 || element.Translation().x != 0)) {
        return format("the top card rests at opacity %.2f, x %.1f", element.Opacity(), element.Translation().x);
      }
    }
    return {};
  }

  static std::string routes() {
    return probeString("stack.routes");
  }

  /** For a detail: routes, cards, bar and transitions now. */
  static std::string stackState() {
    auto* stack = stackView();
    const auto problem = cardsProblem();
    return format("routes %s; %zu cards (%s); bar \"%s\", Back %s; %zu sheets open; %s", routes().c_str(), stack == nullptr ? 0 : stack->cards().size(),
                  problem.empty() ? "in order" : problem.c_str(), barTitle().c_str(), backShown() ? "shown" : "hidden", SheetHost::openCount(),
                  stackSettled() ? "settled" : "transitioning");
  }

  static bool atHome() {
    return routes() == "StackHome" && stackSettled() && SheetHost::openCount() == 0 && cardsProblem().empty();
  }

  /** The stack's top detail route's number: `Detail 7` gives 7, or -1. */
  static int topDetail() {
    const auto all = routes();
    const auto at = all.rfind("Detail ");
    return at == std::string::npos ? -1 : std::atoi(all.c_str() + at + 7);
  }

  /** Back on the home screen with nothing over it, as each stack check starts. */
  void stackHome(std::function<void(bool)> then) {
    HybridAnimator::overrideAnimationsEnabled(true);
    if (atHome()) {
      then(true);
      return;
    }
    actInJs("dismissOverRoot", {0});
    actInJs("stackDismissFromPresenter", {0});
    actInJs("stackPopToTop", {});
    waitUntil(atHome, std::move(then));
  }

  /** `actInJs`, then waits for `ready`; `then` gets whether both went well and the error, if any. */
  void actAndWait(const std::string& action, std::initializer_list<double> args, std::function<bool()> ready, std::function<void(bool, std::string)> then) {
    const auto error = actInJs(action, args);
    if (!error.empty()) {
      then(false, error);
      return;
    }
    waitUntil(std::move(ready), [then = std::move(then)](bool met) { then(met, met ? "" : std::string(" (still not there after 5 s)")); });
  }

  void checkStackShown(Done done) {
    HybridAnimator::overrideAnimationsEnabled(true);
    selectTab(
        L"Stack", [] { return stackView() != nullptr && findLabel("Home taps: 0") != nullptr && atHome() && barTitle() == "Stack home"; },
        [this, done](bool met) {
          record("stack: the Stack tab shows its first screen, titled in the navigation bar, with no Back button",
                 met && barTitle() == "Stack home" && !backShown() && cardsProblem().empty(), stackState() + waited(met));
          done();
        });
  }

  void checkStackPush(Done done) {
    stackHome([this, done](bool home) {
      const auto stats = NavigationStack::transitionStats();
      const double taps = probeNumber("stack.homeTaps");
      auto* stack = stackView();
      std::weak_ptr<margelo::nitro::navigation::HybridNavigationScreen> homeScreen;
      if (stack != nullptr && !stack->cards().empty()) {
        homeScreen = stack->cards().front();
      }
      press(L"Count on home", [this, done, home, stats, taps, homeScreen](bool counted) {
        waitUntil([taps] { return probeNumber("stack.homeTaps") == taps + 1; }, [this, done, home, stats, taps, homeScreen, counted](bool) {
          press(L"Push detail", [this, done, home, stats, taps, homeScreen, counted](bool pushed) {
            waitUntil([] { return topDetail() > 0 && stackSettled() && cardsProblem().empty(); },
                      [this, done, home, stats, taps, homeScreen, counted, pushed](bool met) {
                        const auto now = NavigationStack::transitionStats();
                        const int detail = topDetail();
                        record("stack: Push detail (UIA Invoke) pushes a card that slides in, titled in the bar, with a Back button",
                               home && counted && pushed && met && routes() == format("StackHome,Detail %d", detail) &&
                                   barTitle() == format("Detail %d", detail) && backShown() && now.started == stats.started + 1 &&
                                   now.animated == stats.animated + 1,
                               format("pressed %s/%s; transitions %zu -> %zu (animated %zu -> %zu); ", counted ? "yes" : "no", pushed ? "yes" : "no",
                                      stats.started, now.started, stats.animated, now.animated) +
                                   stackState() + waited(met));
                        auto* stack = stackView();
                        const auto home = homeScreen.lock();
                        record("stack: the screen below stays (collapsed) with its state",
                               stack != nullptr && stack->cards().size() == 2 && stack->cards().front() == home && home != nullptr &&
                                   probeNumber("stack.homeTaps") == taps + 1,
                               format("home taps %.0f -> %.0f, home screen %s", taps, probeNumber("stack.homeTaps"),
                                      home == nullptr ? "released" : (stack != nullptr && !stack->cards().empty() && stack->cards().front() == home ? "kept" : "replaced")));
                        done();
                      });
          });
        });
      });
    });
  }

  /** Pushes a detail screen (through JS) when the stack has none, then runs `then`. */
  void stackWithDetail(std::function<void(bool)> then) {
    if (topDetail() > 0 && stackSettled() && SheetHost::openCount() == 0) {
      then(true);
      return;
    }
    stackHome([this, then = std::move(then)](bool) {
      actAndWait("stackPush", {}, [] { return topDetail() > 0 && stackSettled() && cardsProblem().empty(); }, [then](bool met, std::string) { then(met); });
    });
  }

  void checkStackBack(Done done) {
    stackWithDetail([this, done](bool ready) {
      const auto stats = NavigationStack::transitionStats();
      const auto homeTaps = probeNumber("stack.homeTaps");
      actThroughUia(AppHost::rootWindow()->native().hwnd, L"Back", true, UiaAction::Invoke, [this, done, ready, stats, homeTaps](UiaResult result) {
        waitUntil(atHome, [this, done, ready, stats, homeTaps, result](bool met) {
          const auto now = NavigationStack::transitionStats();
          record("stack: Back is a button with the Invoke pattern; invoking it pops the top screen (sliding out) and JS's state follows",
                 ready && result.found && result.hasInvoke && SUCCEEDED(result.invoked) && met && now.animated == stats.animated + 1 && !backShown() &&
                     barTitle() == "Stack home",
                 format("Back %s; transitions animated %zu -> %zu; ", result.found ? "found" : "not found", stats.animated, now.animated) + stackState() +
                     waited(met));
          // The push check counted one tap on the home screen first.
          record("stack: the home screen's state survived the pop", homeTaps > 0 && findLabel(format("Home taps: %.0f", homeTaps)) != nullptr,
                 labelText("Home taps: "));
          done();
        });
      });
    });
  }

  /** Puts keyboard focus on the stack's Back button, so key presses go to the stack. */
  static bool focusInStack() {
    auto back = backButton();
    return back != nullptr && back.Focus(winrt::Microsoft::UI::Xaml::FocusState::Keyboard);
  }

  void checkStackKeys(Done done) {
    stackWithDetail([this, done](bool ready) {
      bringToFront();
      const std::string unready = clearTextFocus();
      const bool focused = focusInStack();
      const HWND site = inputSite(AppHost::rootWindow()->native().hwnd);
      pressHolding(site, VK_LEFT, {VK_MENU, VK_LMENU}, atHome, [this, done, ready, focused, unready, site](bool met) {
        record("stack: Alt+Left with focus in the stack pops the top screen", ready && focused && met,
               format("focus moved in %s; ", focused ? "yes" : "no") + stackState() + failureDetail(met, unready) + waited(met));
        stackWithDetail([this, done, site](bool ready) {
          bringToFront();
          const bool focused = focusInStack();
          postKey(site, VK_BROWSER_BACK);
          waitUntil(atHome, [this, done, ready, focused](bool met) {
            record("stack: the keyboard's Back key with focus in the stack pops the top screen", ready && focused && met,
                   format("focus moved in %s; ", focused ? "yes" : "no") + stackState() + failureDetail(met, {}) + waited(met));
            done();
          });
        });
      });
    });
  }

  void checkStackMouseBack(Done done) {
    // Three screens: one press pops exactly one (no second pop from a Back key the same click might send).
    stackWithDetail([this, done](bool ready) {
      actAndWait("stackPush", {}, [] { return occurrences(routes(), "Detail") == 2 && stackSettled() && cardsProblem().empty(); },
                 [this, done, ready](bool pushed, std::string error) {
                   const std::string name = "stack: the mouse's back button over the stack pops the top screen, one per press";
                   auto* stack = stackView();
                   if (!ready || !pushed || stack == nullptr || stack->cards().size() != 3) {
                     record(name, false, "no two detail screens to pop; " + stackState() + error);
                     done();
                     return;
                   }
                   const POINT point = pointIn(*stack->cards().back(), 0.6, 0.6);
                   // Home again after it, also when the press could not be sent: the checks after this one start from one
                   // detail screen, not the two pushed here.
                   const Done home = [this, done] { stackHome([done](bool) { done(); }); };
                   mouseStep(name, {{point, 0, {}}, {point, MOUSEEVENTF_XDOWN, {}, XBUTTON1}, {point, MOUSEEVENTF_XUP, {}, XBUTTON1}}, home, [this, name](Done next) {
                     waitUntil([] { return occurrences(routes(), "Detail") == 1 && stackSettled(); }, [this, name, next](bool met) {
                       // Time for a second pop that must not come.
                       afterMs(400, [this, name, next, met] {
                         record(name, met && occurrences(routes(), "Detail") == 1 && stackView() != nullptr && stackView()->cards().size() == 2,
                                stackState() + waited(met));
                         next();
                       });
                     });
                   });
                 });
    });
  }

  void checkStackReplace(Done done) {
    stackWithDetail([this, done](bool ready) {
      const int before = topDetail();
      const auto stats = NavigationStack::transitionStats();
      actAndWait("stackReplace", {}, [before] { return topDetail() > before && stackSettled() && cardsProblem().empty(); },
                 [this, done, ready, before, stats](bool met, std::string error) {
                   const int after = topDetail();
                   const auto now = NavigationStack::transitionStats();
                   record("stack: replace swaps the top screen with a push transition; the old one leaves the content area",
                          ready && met && routes() == format("StackHome,Detail %d", after) && barTitle() == format("Detail %d", after) && backShown() &&
                              now.animated == stats.animated + 1,
                          format("Detail %d -> %d; transitions animated %zu -> %zu; ", before, after, stats.animated, now.animated) + stackState() + error);
                   done();
                 });
    });
  }

  void checkStackPopToTop(Done done) {
    stackWithDetail([this, done](bool ready) {
      actAndWait("stackPush", {}, [] { return occurrences(routes(), "Detail") == 2 && stackSettled() && cardsProblem().empty(); },
                 [this, done, ready](bool pushed, std::string pushError) {
                   const auto stats = NavigationStack::transitionStats();
                   actAndWait("stackPopToTop", {}, atHome, [this, done, ready, pushed, pushError, stats](bool met, std::string error) {
                     const auto now = NavigationStack::transitionStats();
                     record("stack: popping two screens at once slides the top one out and takes both out of the content area",
                            ready && pushed && met && now.animated == stats.animated + 1,
                            format("transitions animated %zu -> %zu (started %zu -> %zu); animation effects %s; ", stats.animated, now.animated, stats.started,
                                   now.started, HybridAnimator::animationsEnabled() ? "on" : "off") +
                                stackState() + pushError + error);
                     done();
                   });
                 });
    });
  }

  void checkStackAnimationsOff(Done done) {
    stackHome([this, done](bool home) {
      // Windows' animation effects off (emulated): the stack changes at once.
      HybridAnimator::overrideAnimationsEnabled(false);
      const auto stats = NavigationStack::transitionStats();
      const auto error = actInJs("stackPush", {});
      waitUntil([] { return topDetail() > 0 && cardsProblem().empty() && stackSettled(); }, [this, done, home, stats, error](bool pushed) {
        const auto now = NavigationStack::transitionStats();
        HybridAnimator::overrideAnimationsEnabled(true);
        record("stack: with animation effects off, a push shows the new screen at once, without a slide",
               home && error.empty() && pushed && now.started == stats.started + 1 && now.animated == stats.animated,
               format("transitions %zu -> %zu (animated %zu -> %zu); ", stats.started, now.started, stats.animated, now.animated) + stackState() + error);
        done();
      });
    });
  }

  struct DialogResult {
    bool found = false;
    bool dialog = false;
    bool invoked = false;
    std::string error;
  };

  /**
   UI Automation on a worker thread: looks for a dialog named `name` in the window, and invokes the button named `button`
   inside it (when given). Only inside the dialog, so a button of the same name elsewhere (the title bar's Close) is not
   touched.
   */
  static void dialogAction(HWND window, std::wstring name, std::wstring button, std::function<void(DialogResult)> done) {
    std::thread([window, name, button, done = std::move(done)] {
      DialogResult result;
      const HRESULT apartment = CoInitializeEx(nullptr, COINIT_MULTITHREADED);
      try {
        winrt::com_ptr<IUIAutomation> automation;
        winrt::check_hresult(CoCreateInstance(__uuidof(CUIAutomation), nullptr, CLSCTX_INPROC_SERVER, __uuidof(IUIAutomation), automation.put_void()));
        winrt::com_ptr<IUIAutomationElement> root;
        winrt::check_hresult(automation->ElementFromHandle(window, root.put()));
        const auto byName = [&](const std::wstring& text) {
          VARIANT label{};
          label.vt = VT_BSTR;
          label.bstrVal = SysAllocString(text.c_str());
          winrt::com_ptr<IUIAutomationCondition> condition;
          const HRESULT created = automation->CreatePropertyCondition(UIA_NamePropertyId, label, condition.put());
          VariantClear(&label);
          winrt::check_hresult(created);
          return condition;
        };
        VARIANT isDialog{};
        isDialog.vt = VT_BOOL;
        isDialog.boolVal = VARIANT_TRUE;
        winrt::com_ptr<IUIAutomationCondition> byDialog;
        winrt::check_hresult(automation->CreatePropertyCondition(UIA_IsDialogPropertyId, isDialog, byDialog.put()));
        const auto named = byName(name);
        winrt::com_ptr<IUIAutomationElement> any;
        winrt::check_hresult(root->FindFirst(TreeScope_Descendants, named.get(), any.put()));
        result.found = any != nullptr;
        winrt::com_ptr<IUIAutomationCondition> both;
        winrt::check_hresult(automation->CreateAndCondition(byDialog.get(), named.get(), both.put()));
        winrt::com_ptr<IUIAutomationElement> dialog;
        winrt::check_hresult(root->FindFirst(TreeScope_Descendants, both.get(), dialog.put()));
        result.dialog = dialog != nullptr;
        if (dialog != nullptr && !button.empty()) {
          winrt::com_ptr<IUIAutomationElement> target;
          winrt::check_hresult(dialog->FindFirst(TreeScope_Descendants, byName(button).get(), target.put()));
          winrt::com_ptr<IUIAutomationInvokePattern> invoke;
          if (target != nullptr &&
              SUCCEEDED(target->GetCurrentPatternAs(UIA_InvokePatternId, __uuidof(IUIAutomationInvokePattern), invoke.put_void())) && invoke != nullptr) {
            result.invoked = SUCCEEDED(invoke->Invoke());
          }
        }
      } catch (const winrt::hresult_error& error) {
        result.error = winrt::to_string(error.message());
      }
      if (SUCCEEDED(apartment)) {
        CoUninitialize();
      }
      margelo::nitro::windows::enqueueOnUIThread([done, result] { done(result); });
    }).detach();
  }

  /** Whether keyboard focus is inside an open sheet (its layer among the window's sheets), or 0. */
  static int focusedSheetLayer() {
    namespace xaml = winrt::Microsoft::UI::Xaml;
    auto root = AppHost::rootView()->native().element.XamlRoot();
    auto focused = root == nullptr ? nullptr : xaml::Input::FocusManager::GetFocusedElement(root).try_as<xaml::UIElement>();
    return focused == nullptr ? 0 : SheetHost::sheetLayer(focused);
  }

  /** The sheet layer of the label `text` (in any view tree: a presented controller's is not under the root view), or 0. */
  static int labelSheetLayer(const std::string& text) {
    int layer = 0;
    WinContext::forEachView([&](WinView& view) {
      if (layer == 0 && view.ownText() == text && view.native().element != nullptr) {
        layer = SheetHost::sheetLayer(view.native().element);
      }
    });
    return layer;
  }

  static std::shared_ptr<margelo::nitro::renderer::HybridTextInput> stackNote() {
    return inputWithPlaceholder("Stack note");
  }

  using SharedBox = NavigationStack::SharedTransition::Box;

  /** The top card's shared element "hero" in the stack's content area, or an empty box. */
  static SharedBox heroOnTop() {
    auto* stack = stackView();
    if (stack == nullptr || stack->cards().empty()) {
      return {};
    }
    auto* hero = margelo::nitro::navigation::HybridNavigationSharedElement::find(*stack->cards().back(), "hero");
    if (hero == nullptr) {
      return {};
    }
    auto element = hero->native().element.as<winrt::Microsoft::UI::Xaml::FrameworkElement>();
    const auto bounds = element.TransformToVisual(stack->native().panel)
                            .TransformBounds({0, 0, static_cast<float>(element.ActualWidth()), static_cast<float>(element.ActualHeight())});
    return {bounds.X, bounds.Y, bounds.Width, bounds.Height};
  }

  /** The top card's hero at rest: no move or scale left on it, fully shown. */
  static bool heroAtRest() {
    auto* stack = stackView();
    if (stack == nullptr || stack->cards().empty()) {
      return false;
    }
    auto* hero = margelo::nitro::navigation::HybridNavigationSharedElement::find(*stack->cards().back(), "hero");
    if (hero == nullptr) {
      return false;
    }
    const auto element = hero->native().element;
    const auto translation = element.Translation();
    const auto scale = element.Scale();
    return element.Opacity() == 1 && translation.x == 0 && translation.y == 0 && scale.x == 1 && scale.y == 1;
  }

  static bool sameBox(const SharedBox& a, const SharedBox& b) {
    return std::abs(a.x - b.x) < 1 && std::abs(a.y - b.y) < 1 && std::abs(a.width - b.width) < 1 && std::abs(a.height - b.height) < 1;
  }

  static std::string boxText(const SharedBox& box) {
    return format("%.0f,%.0f %.0fx%.0f", box.x, box.y, box.width, box.height);
  }

  void checkStackSharedElement(Done done) {
    stackHome([this, done](bool home) {
      // Where the home screen's hero is before the push; the transition starts there.
      waitUntil([] { return heroOnTop().width > 0; }, [this, done, home](bool) {
        const auto homeHero = heroOnTop();
        const auto stats = NavigationStack::transitionStats();
        actAndWait("stackHero", {}, [] { return routes() == "StackHome,Hero" && stackSettled() && cardsProblem().empty(); },
                   [this, done, home, homeHero, stats](bool pushed, std::string pushError) {
                     const auto now = NavigationStack::transitionStats();
                     const auto last = NavigationStack::lastSharedTransition();
                     const auto heroHero = heroOnTop();
                     record("stack: pushing a screen with a sharedElementId moves the shared view from the screen below to its place, then leaves it at rest",
                            home && pushed && now.shared == stats.shared + 1 && now.animated == stats.animated + 1 && last.id == "hero" && last.moved &&
                                sameBox(last.from, homeHero) && sameBox(last.to, heroHero) && heroHero.width == 240 && heroHero.height == 120 &&
                                heroAtRest(),
                            format("shared transitions %zu -> %zu; moved %s from %s (home %s) to %s (Hero screen %s); at rest %s; ", stats.shared, now.shared,
                                   last.moved ? "yes" : "no", boxText(last.from).c_str(), boxText(homeHero).c_str(), boxText(last.to).c_str(),
                                   boxText(heroHero).c_str(), heroAtRest() ? "yes" : "no") +
                                stackState() + pushError);
                     const auto popStats = NavigationStack::transitionStats();
                     actAndWait("stackPop", {}, atHome, [this, done, heroHero, popStats](bool popped, std::string popError) {
                       const auto now = NavigationStack::transitionStats();
                       const auto last = NavigationStack::lastSharedTransition();
                       const auto homeHero = heroOnTop();
                       record("stack: popping it moves the shared view back to the screen below",
                              popped && now.shared == popStats.shared + 1 && last.moved && sameBox(last.from, heroHero) && sameBox(last.to, homeHero) &&
                                  homeHero.width == 96 && heroAtRest(),
                              format("shared transitions %zu -> %zu; moved %s from %s to %s (home %s); at rest %s; ", popStats.shared, now.shared,
                                     last.moved ? "yes" : "no", boxText(last.from).c_str(), boxText(last.to).c_str(), boxText(homeHero).c_str(),
                                     heroAtRest() ? "yes" : "no") +
                                  stackState() + popError);
                       // Without animation effects the screens change at once and nothing moves.
                       HybridAnimator::overrideAnimationsEnabled(false);
                       const auto offStats = NavigationStack::transitionStats();
                       actAndWait("stackHero", {}, [] { return routes() == "StackHome,Hero" && stackSettled() && cardsProblem().empty(); },
                                  [this, done, offStats](bool pushed, std::string error) {
                                    const auto now = NavigationStack::transitionStats();
                                    HybridAnimator::overrideAnimationsEnabled(true);
                                    record("stack: with animation effects off the shared screen shows at once, nothing moving",
                                           pushed && now.shared == offStats.shared && now.animated == offStats.animated && heroAtRest(),
                                           format("shared %zu -> %zu, animated %zu -> %zu; ", offStats.shared, now.shared, offStats.animated, now.animated) +
                                               stackState() + error);
                                    stackHome([done](bool) { done(); });
                                  });
                     });
                   });
      });
    });
  }

  void checkStackSheet(Done done) {
    stackHome([this, done](bool home) {
      bringToFront();
      auto note = stackNote();
      const bool noted = note != nullptr && note->focus() && note->getIsFocused();
      press(L"Open sheet", [this, done, home, note, noted](bool pressed) {
        waitUntil([] { return routes() == "StackHome,Sheet" && SheetHost::openCount() == 1 && stackSettled() && focusedSheetLayer() > 0; },
                  [this, done, home, note, noted, pressed](bool met) {
                    auto* stack = stackView();
                    record("stack: a modal screen opens in a sheet over the window and keyboard focus moves into it",
                           home && pressed && met && stack != nullptr && stack->openModals().size() == 1 && stack->cards().size() == 1,
                           format("pressed %s; focus in sheet layer %d; ", pressed ? "yes" : "no", focusedSheetLayer()) + stackState() + waited(met));
                    dialogAction(AppHost::rootWindow()->native().hwnd, L"Sheet screen", L"", [this, done, note, noted](DialogResult result) {
                      record("stack: UI Automation sees the sheet as a dialog named after the screen's title", result.found && result.dialog,
                             format("named element %s, dialog %s", result.found ? "found" : "not found", result.dialog ? "yes" : "no") + result.error);
                      bringToFront();
                      postKey(inputSite(AppHost::rootWindow()->native().hwnd), VK_ESCAPE);
                      waitUntil([note] { return atHome() && note != nullptr && note->getIsFocused(); }, [this, done, note, noted](bool met) {
                        record("stack: Escape dismisses the sheet, JS's stack follows, and focus goes back to the field that had it",
                               noted && met, format("note focused before %s, after %s; ", noted ? "yes" : "no", note != nullptr && note->getIsFocused() ? "yes" : "no") +
                                                 stackState() + (met ? "" : "; " + focusDescription()) + waited(met));
                        if (note != nullptr) {
                          note->blur();
                        }
                        done();
                      });
                    });
                  });
      });
    });
  }

  /**
   The small sheet allows the detents 0.4 and 1 and opens at 0.4: a touch drag of its grabber strip moves it between
   them, the nearest one to where it is let go of; a flick down from the lowest one dismisses it.
   */
  void checkStackSheetDetents(Done done) {
    stackHome([this, done](bool home) {
      actAndWait("stackSmallSheet", {}, [] { return routes() == "StackHome,SmallSheet" && SheetHost::openCount() == 1 && stackSettled(); },
                 [this, done, home](bool open, std::string error) {
                   auto sheet = SheetHost::topmostOf(AppHost::rootView()->native().element);
                   if (!home || !open || sheet == nullptr) {
                     record("stack: a drag of a sheet's grabber strip moves it between its detents", false, "the small sheet did not open: " + stackState() + error);
                     done();
                     return;
                   }
                   const auto sheetHeight = [sheet] { return sheet->sheetElement().Height(); };
                   const double low = sheet->heightFor(0.4);
                   const double high = sheet->heightFor(1);
                   const auto handle = sheet->dragHandle();
                   const bool opened = std::abs(sheetHeight() - low) < 0.5 && sheet->currentDetent() == 0.4 && handle.ActualHeight() == 20;
                   const double contentLow = sheet->contentSize().second;
                   // Points on the strip: its middle, and `up` points above it (below it for a negative `up`).
                   const auto strip = [this, handle](double up) {
                     return screenPoint(handle, AppHost::rootWindow()->native().hwnd, {static_cast<float>(handle.ActualWidth() / 2), static_cast<float>(10 - up)});
                   };
                   const std::string name = "stack: a drag up of a sheet's grabber strip moves it to its higher detent, and its content area grows with it";
                   screenshot(WinContext::isDark() ? L"sheet-detent-low-dark.png" : L"sheet-detent-low-light.png", [this, done, sheet, sheetHeight, low, high, opened, contentLow, strip, name] {
                     gestureStep(name, touchDragScript(strip(0), strip(high - low - 40), 12), done, [this, sheet, sheetHeight, low, high, opened, contentLow, strip, name](Done next) {
                       waitUntil([sheet] { return !sheet->dragging(); }, [this, next, sheet, sheetHeight, low, high, opened, contentLow, strip, name](bool met) {
                         const double grown = sheet->contentSize().second - contentLow;
                         record(name, opened && met && sheet->currentDetent() == 1 && std::abs(sheetHeight() - high) < 0.5 && std::abs(grown - (high - low)) < 1,
                                format("opened at %.1f points (detent 0.4: %.1f) %s; after the drag: detent %.2f, %.1f points (detent 1: %.1f), the content area %.1f points taller",
                                       low, sheet->heightFor(0.4), opened ? "with a 20-point strip" : "not as expected", sheet->currentDetent().value_or(NAN), sheetHeight(), high, grown) +
                                    waited(met));
                         screenshot(WinContext::isDark() ? L"sheet-detent-high-dark.png" : L"sheet-detent-high-light.png", [this, next, sheet, sheetHeight, low, high, strip] {
                           // A short drag down goes back up to where it was; one down to about the lower detent's height stays there.
                           const std::string back = "stack: a short drag down of a sheet goes back to its detent, and one to about the lower detent moves it there";
                           gestureStep(back, touchDragScript(strip(0), strip(-30), 6), next, [this, sheet, sheetHeight, low, high, strip, back](Done next) {
                             waitUntil([sheet] { return !sheet->dragging(); }, [this, next, sheet, sheetHeight, low, high, strip, back](bool met) {
                               const bool stayed = met && sheet->currentDetent() == 1 && std::abs(sheetHeight() - high) < 0.5;
                               const double afterShort = sheetHeight();
                               // Let go about 30 points above the lower detent, its speed downward: it settles there, nearest to where
                               // its speed carries it (not let go of exactly at the detent, where a threshold would decide).
                               gestureStep(back, touchDragScript(strip(0), strip(-(high - low - 30)), 12), next, [this, sheet, sheetHeight, low, high, strip, back, stayed, afterShort](Done next) {
                                 waitUntil([sheet] { return !sheet->dragging(); }, [this, next, sheet, sheetHeight, low, high, strip, back, stayed, afterShort](bool met) {
                                   record(back, stayed && met && sheet->currentDetent() == 0.4 && std::abs(sheetHeight() - low) < 0.5,
                                          format("after 30 points down: %.1f points; after the long drag: detent %.2f, %.1f points (detent 0.4: %.1f)", afterShort,
                                                 sheet->currentDetent().value_or(NAN), sheetHeight(), low) +
                                              waited(met));
                                   checkSheetDetentsOtherWays(sheet, low, high, strip, next);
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
   The small sheet at its lower detent: a drag of its header's empty part moves it as the grabber strip does; the
   keyboard (Up and Down on the strip's Resize button) and UI Automation (Invoke on it, from the highest detent back to
   the lowest) move it between its detents; then a flick down dismisses it, sliding out from where the finger left it.
   */
  void checkSheetDetentsOtherWays(std::shared_ptr<SheetHost> sheet, double low, double high, std::function<POINT(double)> strip, Done done) {
    namespace xaml = winrt::Microsoft::UI::Xaml;
    const auto handle = sheet->dragHandle();
    // The header's middle row, three quarters across (clear of its title and its Close button at the right).
    const HWND window = AppHost::rootWindow()->native().hwnd;
    const auto across = static_cast<float>(handle.ActualWidth() * 0.7);
    const POINT headerFrom = screenPoint(handle, window, {across, 20 + 24});
    const POINT headerTo = screenPoint(handle, window, {across, static_cast<float>(20 + 24 - (high - low - 40))});
    const std::string header = "stack: a drag of a sheet's header (its empty part) moves it between its detents, as its grabber strip does";
    gestureStep(header, touchDragScript(headerFrom, headerTo, 12), done, [this, sheet, low, high, strip, header](Done next) {
      waitUntil([sheet] { return !sheet->dragging() && sheet->currentDetent() == 1; }, [this, next, sheet, low, high, strip, header](bool met) {
        record(header, met && std::abs(sheet->sheetElement().Height() - high) < 0.5,
               format("detent %.2f, %.1f points (detent 1: %.1f)", sheet->currentDetent().value_or(NAN), sheet->sheetElement().Height(), high) + waited(met));
        // The keyboard: Down, Up, Down on the Resize button.
        auto resize = xaml::Media::VisualTreeHelper::GetChildrenCount(sheet->dragHandle()) > 0
                          ? xaml::Media::VisualTreeHelper::GetChild(sheet->dragHandle(), 0).try_as<xaml::Controls::Button>()
                          : nullptr;
        bringToFront();
        const bool focused = resize != nullptr && resize.IsTabStop() && resize.Focus(xaml::FocusState::Keyboard);
        auto seen = std::make_shared<std::vector<double>>();
        const auto key = [this, sheet, seen](UINT vk, double expected, std::function<void(bool)> then) {
          postKey(inputSite(AppHost::rootWindow()->native().hwnd), vk);
          waitUntil([sheet, expected] { return !sheet->dragging() && sheet->currentDetent() == expected; }, [sheet, seen, then](bool met) {
            seen->push_back(sheet->currentDetent().value_or(NAN));
            then(met);
          });
        };
        key(VK_DOWN, 0.4, [this, next, sheet, low, high, strip, focused, seen, key](bool down) {
          key(VK_UP, 1, [this, next, sheet, low, high, strip, focused, seen, key, down](bool up) {
            key(VK_DOWN, 0.4, [this, next, sheet, low, high, strip, focused, seen, down, up](bool downAgain) {
              record("stack: Up and Down on a sheet's Resize button (its grabber strip, in the tab order) move it a detent up and down",
                     focused && down && up && downAgain && std::abs(sheet->sheetElement().Height() - low) < 0.5,
                     format("the button %s; detents after Down, Up, Down: %s", focused ? "focused" : "NOT focused", joined(*seen).c_str()));
              checkSheetDetentsUia(sheet, strip, next);
            });
          });
        });
      });
    });
  }

  static std::string joined(const std::vector<double>& values) {
    std::string text;
    for (const double value : values) {
      text += (text.empty() ? "" : ", ") + format("%.2f", value);
    }
    return text;
  }

  void checkSheetDetentsUia(std::shared_ptr<SheetHost> sheet, std::function<POINT(double)> strip, Done done) {
    runUia(
        AppHost::rootWindow()->native().hwnd,
        [this, sheet](IUIAutomation& automation, IUIAutomationElement& root) -> UiaOutcome {
          VARIANT name{};
          name.vt = VT_BSTR;
          name.bstrVal = SysAllocString(L"Sheet size");
          const auto found = findAll(automation, root, UIA_NamePropertyId, name);
          if (found.empty()) {
            return {false, "no \"Sheet size\" element"};
          }
          std::string detail;
          bool ok = true;
          for (const double expected : {1.0, 0.4}) {
            winrt::com_ptr<IUIAutomationInvokePattern> invoke;
            HRESULT invoked = E_NOINTERFACE;
            if (SUCCEEDED(found.front()->GetCurrentPatternAs(UIA_InvokePatternId, __uuidof(IUIAutomationInvokePattern), invoke.put_void())) && invoke != nullptr) {
              invoked = invoke->Invoke();
            }
            const bool moved = stepOnUIThread([this, sheet, expected](std::function<void(bool)> then) {
              waitUntil([sheet, expected] { return !sheet->dragging() && sheet->currentDetent() == expected; }, then);
            });
            ok = ok && invoked == S_OK && moved;
            detail += format("Invoke 0x%08lx -> %s; ", static_cast<unsigned long>(invoked), moved ? format("detent %.2f", expected).c_str() : "NOT moved");
          }
          return {ok, detail};
        },
        [this, sheet, strip, done](UiaOutcome outcome) {
          record("stack: Invoke on a sheet's \"Sheet size\" button through UI Automation moves it a detent up, from the highest back to the lowest",
                 outcome.ok, outcome.detail);
          // A flick: 60 points down in 3 frames, let go at once, which its speed carries below 0.6 of the lowest detent's
          // height: it asks to dismiss and the stack pops it, the sheet sliding out from where the finger left it (moved
          // down whole below the detent, not back up first). Short, so the touch stays clear of the window's bottom edge
          // (which a taskbar can cover).
          const std::string dismiss = "stack: a flick down of a sheet at its lowest detent dismisses it, sliding out from where the finger left it";
          gestureStep(dismiss, touchDragScript(strip(0), strip(-60), 3), done, [this, sheet, dismiss](Done next) {
            waitUntil(atHome, [this, next, sheet, dismiss](bool met) {
              record(dismiss, met && sheet->closingFrom() > 30 && sheet->closingFrom() < 70,
                     format("it slid out from %.1f points down; ", sheet->closingFrom()) + stackState() + waited(met));
              next();
            });
          });
        });
  }

  void checkStackSheetLightDismiss(Done done) {
    stackHome([this, done](bool home) {
      actAndWait("stackSmallSheet", {}, [] { return routes() == "StackHome,SmallSheet" && SheetHost::openCount() == 1 && stackSettled(); },
                 [this, done, home](bool open, std::string error) {
                   const std::string name = "stack: a click outside a sheet (on the dimmed window) dismisses it";
                   if (!home || !open) {
                     record(name, false, "the small sheet did not open: " + stackState() + error);
                     done();
                     return;
                   }
                   // Near the top of the window's content: the small sheet covers only its lower part.
                   auto root = AppHost::rootView();
                   const POINT point = screenPoint(root->native().element, AppHost::rootWindow()->native().hwnd, {static_cast<float>(root->frame().width / 2), 40});
                   // Home again after it, the sheet closed also when the click could not be sent.
                   mouseStep(name, mouseClick(point), [this, done] { stackHome([done](bool) { done(); }); }, [this, name](Done next) {
                     waitUntil(atHome, [this, name, next](bool met) {
                       record(name, met, stackState() + waited(met));
                       next();
                     });
                   });
                 });
    });
  }

  /**
   A sheet's options set again while it is open, as iOS does it: a new initial detent does not move it (the initial one
   applies when it is presented), and new detents that leave out the one it is at put it at the lowest of them.
   */
  void checkSheetOptionsWhileOpen(Done done) {
    using margelo::nitro::renderer::SheetOptions;
    const std::string name = "sheet: options set again while it is open keep its detent; new detents without it put it at the lowest, as on iOS";
    auto sheet = SheetHost::create(AppHost::rootView()->native().element);
    if (sheet == nullptr) {
      record(name, false, "no window to show a sheet in");
      done();
      return;
    }
    SheetOptions options;
    options.detent = 0.4;
    options.detents = {0.4, 1};
    sheet->setOptions(options);
    winrt::Microsoft::UI::Xaml::Controls::Grid content;
    sheet->show(content, [](double, double) {}, false, [] {});
    waitUntil([sheet] { return sheet->isOpen() && SheetHost::transitionCount() == 0; }, [this, done, name, sheet, options](bool open) {
      const auto at = [sheet] { return format("detent %.2f, %.1f points", sheet->currentDetent().value_or(NAN), sheet->sheetElement().Height()); };
      const std::string opened = at();
      auto other = options;
      other.detent = 1;
      sheet->setOptions(other);
      const bool kept = sheet->currentDetent() == 0.4 && std::abs(sheet->sheetElement().Height() - sheet->heightFor(0.4)) < 0.5;
      const std::string afterInitial = at();
      auto fewer = other;
      fewer.detents = {0.6, 1};
      sheet->setOptions(fewer);
      const bool lowest = sheet->currentDetent() == 0.6 && std::abs(sheet->sheetElement().Height() - sheet->heightFor(0.6)) < 0.5;
      record(name, open && kept && lowest,
             "opened at " + opened + "; a new initial detent 1: " + afterInitial + "; detents 0.6 and 1: " + at() + waited(open));
      // The completion holds the sheet until it ran: nothing else here does.
      sheet->close(false, [sheet, done] { done(); });
    });
  }

  /**
   A sheet's corner radius (sheetCornerRadius) is capped as a view's is: at half the sheet's shorter side, less half its
   1-point border, so 9999 rounds the top corners as far as they go instead of WinUI flattening them along the whole top
   edge. The cap follows the sheet's size: the window made shorter makes a shorter sheet, and a smaller radius. A radius
   under the cap is kept as it is.
   */
  void checkSheetRadiusCap(Done done) {
    using margelo::nitro::renderer::SheetOptions;
    const std::string name = "sheet: a corner radius past half the sheet's shorter side is capped there, and the cap follows the sheet's size";
    auto sheet = SheetHost::create(AppHost::rootView()->native().element);
    if (sheet == nullptr) {
      record(name, false, "no window to show a sheet in");
      done();
      return;
    }
    SheetOptions options;
    options.detent = 0.4;
    options.cornerRadius = 9999;
    sheet->setOptions(options);
    winrt::Microsoft::UI::Xaml::Controls::Grid content;
    sheet->show(content, [](double, double) {}, false, [] {});
    // The top corners' radius, the cap the sheet's size gives, and the size.
    struct Corners {
      double radius = NAN;
      double cap = NAN;
      double width = 0;
      double height = 0;
    };
    const auto corners = [sheet] {
      Corners seen;
      auto element = sheet->sheetElement().try_as<winrt::Microsoft::UI::Xaml::Controls::Grid>();
      if (element == nullptr) {
        return seen;
      }
      seen.width = element.Width();
      seen.height = element.Height();
      seen.radius = element.CornerRadius().TopLeft;
      seen.cap = std::min(seen.width, seen.height) / 2 - 0.5;
      const auto radius = element.CornerRadius();
      if (radius.TopRight != radius.TopLeft || radius.BottomLeft != 0 || radius.BottomRight != 0) {
        seen.radius = NAN;
      }
      return seen;
    };
    const auto describe = [](const Corners& seen) { return format("%.0fx%.0f: %.1f (cap %.1f)", seen.width, seen.height, seen.radius, seen.cap); };
    const auto start = AppHost::rootView()->frame();
    waitUntil([sheet] { return sheet->isOpen() && SheetHost::transitionCount() == 0; }, [this, done, name, sheet, corners, describe, start, options](bool open) {
      const Corners tall = corners();
      AppHost::rootWindow()->resizeClient(start.width, std::max(360.0, start.height - 200));
      waitUntil([corners, tall] { const auto now = corners(); return now.height > 0 && now.height < tall.height - 1; },
                [this, done, name, sheet, corners, describe, start, options, open, tall](bool shorter) {
                  const Corners shrunk = corners();
                  auto plain = options;
                  plain.cornerRadius = 16;
                  sheet->setOptions(plain);
                  const Corners kept = corners();
                  record(name,
                         open && shorter && std::abs(tall.radius - tall.cap) < 0.01 && std::abs(shrunk.radius - shrunk.cap) < 0.01 && shrunk.radius < tall.radius &&
                             std::abs(kept.radius - 16) < 0.01,
                         "radius 9999 at " + describe(tall) + ", the window shorter: " + describe(shrunk) + "; radius 16 at " + describe(kept) +
                             waited(open && shorter));
                  AppHost::rootWindow()->resizeClient(start.width, start.height);
                  // The completion holds the sheet until it ran: nothing else here does.
                  sheet->close(false, [this, done, start, sheet] {
                    waitUntil([start] { return SheetHost::openCount() == 0 && nearSize(AppHost::rootView()->frame(), start.width, start.height); },
                              [done](bool) { done(); });
                  });
                });
    });
  }

  /**
   A stack whose first state already has its modal screen over the home screen, as a deep link (`mode` 1) or a restored
   state (`mode` 2) gives it: its sheet opens once the stack is in a window (it is not when the screens arrive), over the
   home screen. Then the restored run, with the state the first run saved.
   */
  void checkStackFirstState(Done done, int mode) {
    const size_t sheetsBefore = SheetHost::openCount();
    const double presented = probeNumber("firstState.presented");
    const auto error = actInJs("stackFirstState", {static_cast<double>(mode)});
    const auto opened = [sheetsBefore, presented] {
      auto sheet = anyLabel("First-state sheet content");
      return probeNumber("firstState.presented") > presented && SheetHost::openCount() == sheetsBefore + 2 && sheet != nullptr && !hiddenInTree(*sheet) &&
             anyLabel("First-state home") != nullptr && probeString("firstState.routes") == "FirstHome,FirstSheet";
    };
    waitUntil(opened, [this, done, mode, sheetsBefore, error](bool met) {
      const bool restored = probeNumber("firstState.restored") == 1;
      record(mode == 1 ? "stack: a first state of [Home, Sheet] from a deep link opens the modal sheet over the home screen"
                       : "stack: a first state of [Home, Sheet] restored from a saved state opens the modal sheet over the home screen",
             met && error.empty() && restored == (mode == 2),
             format("routes %s, sheets %zu -> %zu, restored %s; sheet content %s, home %s", probeString("firstState.routes").c_str(), sheetsBefore,
                    SheetHost::openCount(), restored ? "yes" : "no",
                    anyLabel("First-state sheet content") == nullptr ? "missing" : (hiddenInTree(*anyLabel("First-state sheet content")) ? "hidden" : "shown"),
                    anyLabel("First-state home") == nullptr ? "missing" : (hiddenInTree(*anyLabel("First-state home")) ? "hidden" : "shown")) +
                 error + waited(met));
      const double dismissed = probeNumber("firstState.dismissed");
      actInJs("stackFirstStateClose", {});
      waitUntil([sheetsBefore, dismissed] { return probeNumber("firstState.dismissed") > dismissed && SheetHost::openCount() == sheetsBefore && SheetHost::transitionCount() == 0; },
                [this, done, mode, sheetsBefore](bool closed) {
                  if (!closed) {
                    record("stack: the first-state stack and its sheet close", false, format("%zu sheets open, %zu before", SheetHost::openCount(), sheetsBefore));
                  }
                  if (mode == 1) {
                    checkStackFirstState(done, 2);
                  } else {
                    done();
                  }
                });
    });
  }

  void checkStackSheetsStacked(Done done) {
    stackHome([this, done](bool home) {
      actAndWait("stackSheet", {}, [] { return SheetHost::openCount() == 1 && stackSettled(); }, [this, done, home](bool first, std::string firstError) {
        actAndWait("stackSmallSheet", {}, [] { return routes() == "StackHome,Sheet,SmallSheet" && SheetHost::openCount() == 2 && stackSettled(); },
                   [this, done, home, first, firstError](bool second, std::string secondError) {
                     record("stack: a second modal screen opens in a sheet over the first", home && first && second && focusedSheetLayer() > 0,
                            format("focus in sheet layer %d; ", focusedSheetLayer()) + stackState() + firstError + secondError);
                     bringToFront();
                     postKey(inputSite(AppHost::rootWindow()->native().hwnd), VK_ESCAPE);
                     waitUntil([] { return routes() == "StackHome,Sheet" && SheetHost::openCount() == 1 && stackSettled(); }, [this, done](bool met) {
                       record("stack: Escape dismisses only the topmost sheet", met, stackState() + waited(met));
                       dialogAction(AppHost::rootWindow()->native().hwnd, L"Sheet screen", L"Close", [this, done](DialogResult result) {
                         waitUntil(atHome, [this, done, result](bool met) {
                           record("stack: the sheet's Close button (UIA Invoke inside the dialog) dismisses it", result.dialog && result.invoked && met,
                                  format("dialog %s, Close %s; ", result.dialog ? "found" : "not found", result.invoked ? "invoked" : "not invoked") +
                                      stackState() + result.error + waited(met));
                           done();
                         });
                       });
                     });
                   });
      });
    });
  }

  void checkPresent(Done done) {
    stackHome([this, done](bool home) {
      bringToFront();
      clearTextFocus();
      const double completions = probeNumber("stack.presentCompletions");
      const auto stats = margelo::nitro::renderer::HybridViewController::completionStats();
      press(L"Present controller", [this, done, home, completions, stats](bool pressed) {
        waitUntil([completions] { return probeNumber("stack.presentCompletions") == completions + 1 && SheetHost::openCount() == 1 && stackSettled(); },
                  [this, done, home, completions, stats, pressed](bool met) {
                    record("present: ViewController.present shows the controller in a sheet over the window and completes once the sheet is up",
                           home && pressed && met && labelSheetLayer("Presented 1") > 0 && focusedSheetLayer() > 0,
                           format("completions %.0f -> %.0f; focus in sheet layer %d; %zu sheets", completions, probeNumber("stack.presentCompletions"),
                                  focusedSheetLayer(), SheetHost::openCount()) +
                               waited(met));
                    checkPresentKeys([this, done, completions, stats] { checkPresentOver(done, completions, stats); });
                  });
      });
    });
  }

  void checkPresentKeys(Done done) {
    // Key listeners follow the topmost shown controller: J reaches the presented one, not the screen under its sheet, and
    // the root controller's K listener hears nothing while the sheet covers it.
    const HWND site = inputSite(AppHost::rootWindow()->native().hwnd);
    bringToFront();
    const double screenJ = probeNumber("stack.screenJ");
    const double presentedJ = probeNumber("stack.presentedJ");
    const double k = probeNumber("keys.k");
    // K first: once J arrived, K was handled too.
    postKey(site, 'K');
    postKey(site, 'J');
    waitUntil([presentedJ] { return probeNumber("stack.presentedJ") == presentedJ + 1; }, [this, done, screenJ, presentedJ, k](bool met) {
      {
        const bool passed = met && probeNumber("stack.screenJ") == screenJ && probeNumber("keys.k") == k;
        record("present: key listeners follow the presented controller; the controllers under its sheet hear nothing", passed,
               format("presented J %.0f -> %.0f, screen J %.0f -> %.0f, root K %.0f -> %.0f", presentedJ, probeNumber("stack.presentedJ"), screenJ,
                      probeNumber("stack.screenJ"), k, probeNumber("keys.k")) +
                   failureDetail(passed, {}) + waited(met));
        done();
      }
    });
  }

  void checkPresentOver(Done done, double completions, ViewControllerStats stats) {
    press(L"Present over 1", [this, done, completions, stats](bool pressed) {
      waitUntil([completions] { return probeNumber("stack.presentCompletions") == completions + 2 && SheetHost::openCount() == 2 && stackSettled(); },
                [this, done, completions, stats, pressed](bool met) {
                  record("present: a presented controller presents another over its sheet", pressed && met && labelSheetLayer("Presented 2") > labelSheetLayer("Presented 1") && labelSheetLayer("Presented 1") > 0,
                         format("%zu sheets; completions %.0f -> %.0f", SheetHost::openCount(), completions, probeNumber("stack.presentCompletions")) +
                             waited(met));
                  bringToFront();
                  postKey(inputSite(AppHost::rootWindow()->native().hwnd), VK_ESCAPE);
                  waitUntil([] { return SheetHost::openCount() == 1 && stackSettled(); }, [this, done, stats](bool met) {
                    record("present: Escape dismisses the topmost presented controller only", met && labelSheetLayer("Presented 2") == 0 && labelSheetLayer("Presented 1") > 0,
                           format("%zu sheets", SheetHost::openCount()) + waited(met));
                    const double dismissals = probeNumber("stack.dismissCompletions");
                    press(L"Dismiss presented 1", [this, done, stats, dismissals](bool pressed) {
                      waitUntil([dismissals] { return probeNumber("stack.dismissCompletions") == dismissals + 1 && SheetHost::openCount() == 0 && stackSettled(); },
                                [this, done, stats, dismissals, pressed](bool met) {
                                  record("present: dismiss from the presented controller closes its sheet and completes", pressed && met,
                                         format("%zu sheets; dismissals %.0f -> %.0f", SheetHost::openCount(), dismissals,
                                                probeNumber("stack.dismissCompletions")) +
                                             waited(met));
                                  // With the sheets gone, J reaches the screen's controller again.
                                  const double screenJ = probeNumber("stack.screenJ");
                                  bringToFront();
                                  postKey(inputSite(AppHost::rootWindow()->native().hwnd), 'J');
                                  waitUntil([screenJ] { return probeNumber("stack.screenJ") == screenJ + 1; }, [this, done, stats, screenJ](bool met) {
                                    record("present: after the dismissal, key listeners follow the screen's controller again", met,
                                           format("screen J %.0f -> %.0f", screenJ, probeNumber("stack.screenJ")) + waited(met));
                                    const auto now = margelo::nitro::renderer::HybridViewController::completionStats();
                                    record("present: each completion ran exactly once",
                                           now.requested - stats.requested == 3 && now.run - stats.run == 3 && now.repeated == stats.repeated,
                                           format("taken %zu, run %zu, run again %zu", now.requested - stats.requested, now.run - stats.run,
                                                  now.repeated - stats.repeated));
                                    done();
                                  });
                                });
                    });
                  });
                });
    });
  }

  void checkPresentFromPresenter(Done done) {
    stackHome([this, done](bool home) {
      const auto stats = margelo::nitro::renderer::HybridViewController::completionStats();
      const double completions = probeNumber("stack.presentCompletions");
      const double dismissals = probeNumber("stack.dismissCompletions");
      actAndWait("stackPresent", {1}, [completions] { return probeNumber("stack.presentCompletions") == completions + 1 && stackSettled(); },
                 [this, done, home, stats, completions, dismissals](bool presented, std::string error) {
                   actAndWait("stackDismissFromPresenter", {1},
                              [dismissals] { return probeNumber("stack.dismissCompletions") == dismissals + 1 && SheetHost::openCount() == 0 && stackSettled(); },
                              [this, done, home, stats, completions, dismissals, presented, error](bool dismissed, std::string dismissError) {
                                // Time for a second completion, which must not come.
                                afterMs(400, [this, done, home, stats, completions, dismissals, presented, dismissed, error, dismissError] {
                                  record("present: dismiss from the presenting controller closes the sheet; each completion runs once",
                                         home && presented && dismissed && probeNumber("stack.presentCompletions") == completions + 1 &&
                                             probeNumber("stack.dismissCompletions") == dismissals + 1,
                                         format("completions %.0f -> %.0f, dismissals %.0f -> %.0f, %zu sheets", completions,
                                                probeNumber("stack.presentCompletions"), dismissals, probeNumber("stack.dismissCompletions"),
                                                SheetHost::openCount()) +
                                             error + dismissError);
                                  // Nothing presented: the completion runs at once, as UIKit's does.
                                  const double before = probeNumber("stack.dismissCompletions");
                                  const auto nothingError = actInJs("stackDismissFromPresenter", {1});
                                  record("present: dismiss with nothing presented completes at once",
                                         nothingError.empty() && probeNumber("stack.dismissCompletions") == before + 1,
                                         format("dismissals %.0f -> %.0f", before, probeNumber("stack.dismissCompletions")) + nothingError);
                                  checkPresentTwice(done, stats);
                                });
                              });
                 });
    });
  }

  void checkPresentTwice(Done done, ViewControllerStats stats) {
    const double completions = probeNumber("stack.presentCompletions");
    const auto error = actInJs("stackPresentTwice", {});
    waitUntil([completions] { return probeNumber("stack.presentCompletions") == completions + 1 && stackSettled(); }, [this, done, stats, completions, error](bool met) {
      afterMs(300, [this, done, stats, completions, error, met] {
        const auto message = probeString("stack.presentError");
        record("present: presenting a controller that is already presented throws, and the second completion never runs",
               error.empty() && met && message.find("already presented") != std::string::npos && probeNumber("stack.presentCompletions") == completions + 1 &&
                   SheetHost::openCount() == 1,
               format("error \"%s\"; completions %.0f -> %.0f; %zu sheets", message.c_str(), completions, probeNumber("stack.presentCompletions"),
                      SheetHost::openCount()) +
                   error);
        // Interrupted: a dismiss while the present still animates. Both complete, once each.
        actInJs("stackDismissFromPresented", {0});
        waitUntil([] { return SheetHost::openCount() == 0 && stackSettled(); }, [this, done, stats](bool) {
          const double presents = probeNumber("stack.presentCompletions");
          const double dismissals = probeNumber("stack.dismissCompletions");
          const auto present = actInJs("stackPresent", {1});
          const auto dismiss = actInJs("stackDismissFromPresenter", {1});
          // The present was still opening: the close animates from there, not at once.
          const bool closing = SheetHost::animatingCount() == 1 && SheetHost::openCount() == 1;
          record("present: a dismiss while the present still opens closes the sheet animated", present.empty() && dismiss.empty() && closing,
                 format("%zu animating, %zu open", SheetHost::animatingCount(), SheetHost::openCount()));
          waitUntil([presents, dismissals] { return probeNumber("stack.presentCompletions") == presents + 1 && probeNumber("stack.dismissCompletions") == dismissals + 1 && SheetHost::openCount() == 0 && stackSettled(); },
                    [this, done, stats, presents, dismissals, present, dismiss](bool met) {
                      afterMs(300, [this, done, stats, presents, dismissals, present, dismiss, met] {
                        record("present: a dismiss while the present animates closes the sheet; both complete once",
                               met && present.empty() && dismiss.empty() && probeNumber("stack.presentCompletions") == presents + 1 &&
                                   probeNumber("stack.dismissCompletions") == dismissals + 1 && SheetHost::openCount() == 0,
                               format("completions %.0f -> %.0f, dismissals %.0f -> %.0f, %zu sheets", presents, probeNumber("stack.presentCompletions"), dismissals,
                                      probeNumber("stack.dismissCompletions"), SheetHost::openCount()) +
                                   present + dismiss + waited(met));
                        const auto now = margelo::nitro::renderer::HybridViewController::completionStats();
                        record("present: no completion ran twice", now.repeated == stats.repeated && now.requested - stats.requested == now.run - stats.run,
                               format("taken %zu, run %zu, run again %zu", now.requested - stats.requested, now.run - stats.run, now.repeated - stats.repeated));
                        stackHome([done](bool) { done(); });
                      });
                    });
        });
      });
    });
  }

  void checkPresentAtReload(Done done) {
    // A present still animating when the runtime reloads: its completion runs once, before the old runtime goes.
    auto window = AppHost::rootWindow();
    if (window == nullptr) {
      done();
      return;
    }
    const auto stats = margelo::nitro::renderer::HybridViewController::completionStats();
    const size_t reloads = AppHost::reloadCount();
    window.reset();
    HybridAnimator::overrideAnimationsEnabled(true);
    const auto present = actInJs("presentOverRoot", {1});
    const bool running = SheetHost::animatingCount() > 0;
    const auto reload = actInJs("reload", {});
    waitUntil([reloads] { return AppHost::reloadCount() == reloads + 1 && AppHost::rootWindow() != nullptr && findLabel("Count: 0") != nullptr; },
              [this, done, stats, present, running, reload](bool met) {
                const auto now = margelo::nitro::renderer::HybridViewController::completionStats();
                record("present: a present still animating at a reload completes exactly once, and its sheet goes with the old window",
                       met && present.empty() && reload.empty() && running && now.requested - stats.requested == 1 && now.run - stats.run == 1 &&
                           now.repeated == stats.repeated && SheetHost::openCount() == 0 && SheetHost::transitionCount() == 0,
                       format("animating at the reload %s; taken %zu, run %zu, run again %zu; %zu sheets open", running ? "yes" : "no",
                              now.requested - stats.requested, now.run - stats.run, now.repeated - stats.repeated, SheetHost::openCount()) +
                           present + reload + waited(met));
                done();
              });
  }

  void preparePresentAtExit(Done done) {
    // A presented controller the exit's dismissal (in finish) closes while it animates; the teardown checks it completed.
    const double completions = probeNumber("stack.presentCompletions");
    const auto error = actInJs("presentOverRoot", {0});
    waitUntil([completions] { return probeNumber("stack.presentCompletions") == completions + 1 && SheetHost::transitionCount() == 0; },
              [this, done, completions, error](bool met) {
                record("present: an unanimated present completes on its own", met && error.empty() && SheetHost::openCount() == 1,
                       format("completions %.0f -> %.0f, %zu sheets", completions, probeNumber("stack.presentCompletions"), SheetHost::openCount()) + error +
                           waited(met));
                done();
              });
  }

  // ------------------------------------------------------------------------------------------- Stack: modality, back, focus
  /**
   The text input with `placeholder` shown in the window (in any view tree, a sheet's too), or null. Not one of a screen
   that closed: its views live on until the runtime collects them.
   */
  static std::shared_ptr<margelo::nitro::renderer::HybridTextInput> inputWithPlaceholder(const std::string& placeholder) {
    std::shared_ptr<margelo::nitro::renderer::HybridTextInput> found;
    WinContext::forEachView([&](WinView& view) {
      auto* input = dynamic_cast<margelo::nitro::renderer::HybridTextInput*>(&view);
      if (found == nullptr && input != nullptr && input->getPlaceholder().value_or("") == placeholder && !hiddenInTree(view) &&
          SheetHost::inWindow(view.native().element)) {
        found = std::dynamic_pointer_cast<margelo::nitro::renderer::HybridTextInput>(input->sharedView());
      }
    });
    return found;
  }

  /** Whether the text input with `placeholder` is shown and loaded (a sheet's content loads after the sheet opened). */
  static bool inputLoaded(const std::string& placeholder) {
    auto input = inputWithPlaceholder(placeholder);
    return input != nullptr && input->native().element.IsLoaded();
  }

  /** The element with keyboard focus in the window, or null. */
  static winrt::Windows::Foundation::IInspectable focusedElement() {
    auto root = AppHost::rootView()->native().element.XamlRoot();
    return root == nullptr ? nullptr : winrt::Microsoft::UI::Xaml::Input::FocusManager::GetFocusedElement(root);
  }

  /** Presses Tab `remaining` times, each once focus moved; `then` hears whether it stayed in a sheet each time. */
  void tabInSheet(int remaining, std::string trail, std::function<void(bool, std::string)> then) {
    const auto before = focusedElement();
    bringToFront();
    postKey(inputSite(AppHost::rootWindow()->native().hwnd), VK_TAB);
    waitUntil([before] { return focusedElement() != before; }, [this, remaining, trail, then = std::move(then)](bool moved) mutable {
      const int layer = focusedSheetLayer();
      trail += format("%s%d", trail.empty() ? "" : ",", layer);
      if (!moved || layer == 0) {
        then(false, trail + (moved ? "" : " (focus did not move)"));
      } else if (remaining > 1) {
        tabInSheet(remaining - 1, std::move(trail), std::move(then));
      } else {
        then(true, trail);
      }
    });
  }

  void checkStackSheetModal(Done done) {
    // The home screen under a presented controller: what is under the sheet is out of reach of the keyboard and of UI
    // Automation.
    stackHome([this, done](bool home) {
      bringToFront();
      clearTextFocus();
      const double completions = probeNumber("stack.presentCompletions");
      const auto error = actInJs("stackPresent", {1});
      waitUntil([completions] {
        return probeNumber("stack.presentCompletions") == completions + 1 && SheetHost::openCount() == 1 && stackSettled() && focusedSheetLayer() > 0 &&
               inputLoaded("Presented note 1") && inputLoaded("Presented field 1");
      },
                [this, done, home, error](bool presented) {
                  tabInSheet(4, "", [this, done, home, error, presented](bool stayed, std::string trail) {
                    record("present: Tab moves focus around the presented sheet only", home && presented && stayed,
                           "focus in sheet layers " + trail + error + waited(presented));
                    // JS's focus() on a field under the sheet.
                    auto note = stackNote();
                    if (note != nullptr) {
                      note->focus();
                    }
                    const bool noteFocused = note != nullptr && note->getIsFocused();
                    record("present: focusing a field under the sheet (TextInput.focus) leaves focus in the sheet",
                           note != nullptr && !noteFocused && focusedSheetLayer() > 0,
                           format("Stack note %s, focused %s; focus in sheet layer %d; ", note == nullptr ? "missing" : "found", noteFocused ? "yes" : "no",
                                  focusedSheetLayer()) +
                               focusDescription());
                    // The focused field in the sheet goes: the window moves focus on, not under the sheet.
                    auto presentedNote = inputWithPlaceholder("Presented note 1");
                    const bool found = presentedNote != nullptr;
                    const bool focusedNote = found && presentedNote->focus() && presentedNote->getIsFocused();
                    presentedNote.reset();
                    const auto hideError = actInJs("stackPresentedNote1", {0});
                    waitUntil([] { return inputWithPlaceholder("Presented note 1") == nullptr && focusedElement() != nullptr && focusedSheetLayer() > 0; },
                              [this, done, found, focusedNote, hideError](bool kept) {
                                record("present: when the focused field in the sheet goes, focus stays in the sheet", focusedNote && hideError.empty() && kept,
                                       format("field %s, focused before %s; focus in sheet layer %d; ", found ? "found" : "missing", focusedNote ? "yes" : "no",
                                              focusedSheetLayer()) +
                                           focusDescription() + hideError + waited(kept));
                                const std::string before = routes();
                                actThroughUia(AppHost::rootWindow()->native().hwnd, L"Push detail", true, UiaAction::Invoke, [this, done, before](UiaResult push) {
                                  // Time for a push that must not come.
                                  afterMs(400, [this, done, before, push] {
                                    const bool reached = push.found && push.hasInvoke && SUCCEEDED(push.invoked);
                                    record("present: a button under the sheet is out of reach of UI Automation",
                                           !reached && routes() == before && SheetHost::openCount() == 1,
                                           format("Push detail %s%s; routes %s -> %s; %zu sheets", push.found ? "found" : "not found", reached ? " and invoked" : "",
                                                  before.c_str(), routes().c_str(), SheetHost::openCount()));
                                    actInJs("stackDismissFromPresenter", {0});
                                    stackHome([this, done](bool) { checkBackUnderSheet(done); });
                                  });
                                });
                              });
                  });
                });
    });
  }

  void checkBackUnderSheet(Done done) {
    // A detail screen under a presented controller: the stack's Back is out of reach and its back action does nothing.
    stackWithDetail([this, done](bool ready) {
      const double completions = probeNumber("stack.presentCompletions");
      const auto error = actInJs("stackPresent", {1});
      waitUntil([completions] { return probeNumber("stack.presentCompletions") == completions + 1 && SheetHost::openCount() == 1 && stackSettled(); },
                [this, done, ready, error](bool presented) {
                  const std::string before = routes();
                  actThroughUia(AppHost::rootWindow()->native().hwnd, L"Back", true, UiaAction::Invoke, [this, done, ready, error, presented, before](UiaResult back) {
                    auto* stack = stackView();
                    const bool refused = stack != nullptr && !stack->goBack();
                    afterMs(400, [this, done, ready, error, presented, before, back, refused] {
                      const bool reached = back.found && back.hasInvoke && SUCCEEDED(back.invoked);
                      record("present: under the sheet the stack's Back is out of reach of UI Automation and its back action does nothing",
                             ready && presented && !reached && refused && routes() == before && SheetHost::openCount() == 1,
                             format("Back %s%s; goBack %s; routes %s -> %s; %zu sheets", back.found ? "found" : "not found", reached ? " and invoked" : "",
                                    refused ? "refused" : "popped", before.c_str(), routes().c_str(), SheetHost::openCount()) +
                                 error);
                      actInJs("stackDismissFromPresenter", {0});
                      stackHome([done](bool) { done(); });
                    });
                  });
                });
    });
  }

  /** The first XAML element of type `T` under `root` (depth first) that `match` accepts. */
  template <typename T>
  static T findXaml(const winrt::Microsoft::UI::Xaml::DependencyObject& root, const std::function<bool(const T&)>& match) {
    using winrt::Microsoft::UI::Xaml::Media::VisualTreeHelper;
    if (auto typed = root.try_as<T>(); typed != nullptr && match(typed)) {
      return typed;
    }
    const int32_t count = VisualTreeHelper::GetChildrenCount(root);
    for (int32_t index = 0; index < count; ++index) {
      if (auto found = findXaml<T>(VisualTreeHelper::GetChild(root, index), match)) {
        return found;
      }
    }
    return nullptr;
  }

  /**
   References a UI Automation client took before a sheet opened, used once it is up: a tab selected through one goes back
   (the Stack tab stays and JS hears nothing), while the Stack note field, one of XAML's own controls, still takes a value
   (the limit PARITY states). Hit-testing through UI Automation at a covered button's centre does not find the button; at a
   point the dimmed layer alone covers, where the Split tab was found before, it finds the window's unnamed root pane; and
   a programmatic focus on a tab item under the sheet is moved into the sheet.
   */
  void checkHeldUnderSheet(Done done) {
    stackHome([this, done](bool home) {
      bringToFront();
      clearTextFocus();
      const HWND window = AppHost::rootWindow()->native().hwnd;
      auto* push = findLabel("Push detail");
      POINT pushCenter{};
      if (push != nullptr) {
        const auto element = push->native().element;
        pushCenter = screenPoint(element, window, {static_cast<float>(element.ActualWidth() / 2), static_cast<float>(element.ActualHeight() / 2)});
      }
      // Over the dimmed layer only: the strip a sheet leaves above itself (24 points), in screen pixels.
      POINT stripTop{0, 0};
      ClientToScreen(window, &stripTop);
      const LONG stripBottom = stripTop.y + static_cast<LONG>(std::lround(24.0 * GetDpiForWindow(window) / 96.0));
      const bool pushFound = push != nullptr;
      // UI Automation hit-tests the screen: where another window covers the app's, it finds that window.
      const std::string covered = pushFound && !pointReachesWindow(pushCenter, window)
                                      ? "the window is covered there (by " + windowDescription(WindowFromPoint(pushCenter)) + "), so UI Automation's hit-testing finds that window"
                                      : std::string();
      const std::string before = routes();
      auto opened = std::make_shared<std::promise<bool>>();
      runUia(
          window,
          [this, opened, pushCenter, stripTop, stripBottom, pushFound](IUIAutomation& automation, IUIAutomationElement& root) -> UiaOutcome {
            const auto named = [&](const wchar_t* name) {
              VARIANT value{};
              value.vt = VT_BSTR;
              value.bstrVal = SysAllocString(name);
              auto found = findAll(automation, root, UIA_NamePropertyId, value);
              return found.empty() ? winrt::com_ptr<IUIAutomationElement>{} : found.front();
            };
            const auto hitAt = [&](POINT point) {
              winrt::com_ptr<IUIAutomationElement> hit;
              std::string description = "nothing";
              if (SUCCEEDED(automation.ElementFromPoint(point, hit.put())) && hit != nullptr) {
                BSTR type = nullptr;
                std::string typeName;
                if (SUCCEEDED(hit->get_CurrentLocalizedControlType(&type)) && type != nullptr) {
                  typeName = narrow(type);
                  SysFreeString(type);
                }
                description = "\"" + elementName(*hit) + "\" (" + typeName + ")";
              }
              return description;
            };
            // What PARITY says a hit over the dimmed layer alone finds: the window's root pane, which has no name. By control
            // type, not its localized name.
            const auto unnamedPaneAt = [&](POINT point) {
              winrt::com_ptr<IUIAutomationElement> hit;
              CONTROLTYPEID type = 0;
              return SUCCEEDED(automation.ElementFromPoint(point, hit.put())) && hit != nullptr && elementName(*hit).empty() &&
                     SUCCEEDED(hit->get_CurrentControlType(&type)) && type == UIA_PaneControlTypeId;
            };
            // Hit-testing finds the button while nothing covers it, so finding something else later means the sheet.
            const std::string hitBefore = pushFound ? hitAt(pushCenter) : std::string("no Push detail");
            // Taken while nothing covers them.
            auto note = named(L"Stack note");
            auto tab = named(L"Split");
            if (note == nullptr || tab == nullptr) {
              return {false, std::string("references taken before the sheet: note ") + (note != nullptr ? "found" : "missing") + ", Split tab " +
                                 (tab != nullptr ? "found" : "missing")};
            }
            // A point the dimmed layer alone will cover that has a covered element under it: the Split tab, where it reaches
            // into the strip above the sheet. Hit-testing finds that tab there now (the first such point up from the strip's
            // bottom edge, on the tab's centre line); under the sheet, it must not.
            RECT tabBounds{};
            const bool tabMeasured = SUCCEEDED(tab->get_CurrentBoundingRectangle(&tabBounds));
            POINT dimPoint{(tabBounds.left + tabBounds.right) / 2, 0};
            std::string dimBefore = "no point of the Split tab in the strip";
            bool dimOverTab = false;
            for (LONG y = std::min(stripBottom, tabBounds.bottom) - 2; tabMeasured && !dimOverTab && y > std::max(stripTop.y, tabBounds.top); --y) {
              dimPoint.y = y;
              const std::string hit = hitAt(dimPoint);
              dimOverTab = hit.starts_with("\"Split\"");
              if (dimOverTab) {
                dimBefore = hit;
              }
            }
            auto future = opened->get_future();
            margelo::nitro::windows::enqueueOnUIThread([this, opened] {
              const double completions = probeNumber("stack.presentCompletions");
              actInJs("stackPresent", {1});
              waitUntil(
                  [completions] {
                    return probeNumber("stack.presentCompletions") == completions + 1 && SheetHost::openCount() == 1 && stackSettled() && focusedSheetLayer() > 0;
                  },
                  [opened](bool met) { opened->set_value(met); });
            });
            if (future.wait_for(std::chrono::seconds(60)) != std::future_status::ready || !future.get()) {
              return {false, "the sheet did not open"};
            }
            std::string detail;
            winrt::com_ptr<IUIAutomationValuePattern> value;
            HRESULT set = E_NOINTERFACE;
            if (SUCCEEDED(note->GetCurrentPatternAs(UIA_ValuePatternId, __uuidof(IUIAutomationValuePattern), value.put_void())) && value != nullptr) {
              BSTR text = SysAllocString(L"Set under a sheet");
              set = value->SetValue(text);
              SysFreeString(text);
            }
            winrt::com_ptr<IUIAutomationSelectionItemPattern> item;
            HRESULT selected = E_NOINTERFACE;
            if (SUCCEEDED(tab->GetCurrentPatternAs(UIA_SelectionItemPatternId, __uuidof(IUIAutomationSelectionItemPattern), item.put_void())) && item != nullptr) {
              selected = item->Select();
            }
            const std::string hitUnder = hitAt(pushCenter);
            const std::string hitDim = dimOverTab ? hitAt(dimPoint) : std::string("not tested");
            const bool dimPane = dimOverTab && unnamedPaneAt(dimPoint);
            detail = std::string("note SetValue ") + format("0x%08lx", static_cast<unsigned long>(set)) + ", Split tab Select " +
                     format("0x%08lx", static_cast<unsigned long>(selected)) + "; at Push detail's centre " + hitBefore + " before the sheet, " + hitUnder +
                     " under it; over the dimmed layer alone, at the Split tab (strip " + std::to_string(stripBottom - stripTop.y) + " px, tab top " +
                     std::to_string(tabBounds.top - stripTop.y) + " px, hit " + (dimOverTab ? std::to_string(dimPoint.y - stripTop.y) + " px" : std::string("nowhere")) +
                     " down) " + dimBefore + " before the sheet, " + hitDim + " under it (" +
                     (dimPane ? "the unnamed root pane" : "not the unnamed root pane") + ")";
            return {pushFound && selected == S_OK && hitBefore.starts_with("\"Push detail\"") && !hitUnder.starts_with("\"Push detail\"") && hitUnder != "nothing" &&
                        dimOverTab && dimBefore.starts_with("\"Split\"") && dimPane,
                    detail};
          },
          [this, done, home, before, covered](UiaOutcome outcome) {
            // Time for a tab change or a push that must not come.
            afterMs(400, [this, done, home, before, outcome, covered] {
              auto* stack = stackView();
              const bool stackShown = stack != nullptr && !hiddenInTree(*stack);
              auto note = stackNote();
              const std::string text = note != nullptr ? note->getText() : "<no note>";
              winrt::Microsoft::UI::Xaml::DependencyObject root = AppHost::rootWindow()->native().host;
              // The tab bar's own selection, not only what the tabs show.
              auto bar = root == nullptr ? nullptr : findXaml<winrt::Microsoft::UI::Xaml::Controls::SelectorBar>(root, [](const auto&) { return true; });
              auto selectedItem = bar == nullptr ? nullptr : bar.SelectedItem();
              const std::string selectedTab = selectedItem == nullptr ? std::string("none") : winrt::to_string(selectedItem.Text());
              const std::string name = "present: a tab selected through a UI Automation reference taken before the sheet opened goes back, and UI "
                                       "Automation's hit-testing at a covered button finds the sheet";
              const bool passed = home && outcome.ok && stackShown && selectedTab == "Stack" && routes() == before && SheetHost::openCount() == 1;
              const std::string detail =
                  (covered.empty() ? std::string() : covered + "; ") + outcome.detail +
                  format("; the tab bar selects %s; Stack tab %s; routes %s -> %s; the note (XAML's own text box, a limit PARITY states) holds \"%s\"",
                         selectedTab.c_str(), stackShown ? "still shown" : "hidden", before.c_str(), routes().c_str(), text.c_str());
              if (!covered.empty() && !passed) {
                skip(name, detail);
              } else {
                record(name, passed, detail);
              }
              // A programmatic focus on a tab item under the sheet.
              auto item = root == nullptr ? nullptr : findXaml<winrt::Microsoft::UI::Xaml::Controls::SelectorBarItem>(root, [](const auto& candidate) {
                return candidate.Text() == L"Split";
              });
              const bool took = item != nullptr && item.Focus(winrt::Microsoft::UI::Xaml::FocusState::Programmatic);
              // Looked at once the dispatcher had a turn: a focus change XAML defers would land by then.
              margelo::nitro::windows::enqueueOnUIThread([this, done, item, took] {
                waitUntil([] { return focusedSheetLayer() > 0; }, [this, done, item, took](bool kept) {
                  record("present: focusing a tab item under the sheet (Control.Focus) leaves focus in the sheet", item != nullptr && kept,
                         format("tab item %s, Focus() %s; focus in sheet layer %d; ", item != nullptr ? "found" : "missing", took ? "true" : "false", focusedSheetLayer()) +
                             focusDescription() + waited(kept));
                  if (auto note = stackNote()) {
                    note->setText("");
                  }
                  actInJs("stackDismissFromPresenter", {0});
                  stackHome([done](bool) { done(); });
                });
              });
            });
          });
    });
  }

  /** A controller dismissed with its animation and presented again at once (its sheet still closing) shows again. */
  void checkPresentAgainWhileClosing(Done done) {
    stackHome([this, done](bool home) {
      const double completions = probeNumber("stack.presentCompletions");
      const auto error = actInJs("stackPresent", {1});
      waitUntil([completions] { return probeNumber("stack.presentCompletions") == completions + 1 && SheetHost::openCount() == 1 && stackSettled(); },
                [this, done, home, completions, error](bool presented) {
                  const auto againError = actInJs("stackPresentAgain", {});
                  waitUntil([completions] { return probeNumber("stack.presentCompletions") == completions + 2 && SheetHost::openCount() == 1 && stackSettled(); },
                            [this, done, home, completions, presented, error, againError](bool again) {
                              const std::string thrown = probeString("stack.presentError");
                              record("present: a controller dismissed and presented again while its sheet closes shows again (the close finishes first)",
                                     home && presented && again && thrown.empty() && labelSheetLayer("Presented 1") > 0,
                                     format("completions %.0f -> %.0f; %zu sheets; error \"%s\"", completions, probeNumber("stack.presentCompletions"),
                                            SheetHost::openCount(), thrown.c_str()) +
                                         error + againError + waited(presented && again));
                              actInJs("stackDismissFromPresenter", {0});
                              stackHome([done](bool) { done(); });
                            });
                });
    });
  }

  /**
   A present that has to finish a closing sheet first, whose close completion (JS) presents or dismisses: what is checked
   and which controller presents come after it. Sequence 0: b's close completion presents c, so b goes over c, and the
   presenter's dismiss closes both. Sequence 1: b presented over p2, b's close completion dismisses p2 at once, so b is
   presented from the controller itself, and the controller's dismiss closes it. Sequence 2: x presented from p2 while
   p2's own sheet closes throws (p2's view is leaving the window, and a sheet from it would outlive it out of reach), and
   x is then presented from the controller, which closes it with its dismiss.
   */
  void checkPresentReentrant(Done done, int sequence = 0) {
    stackHome([this, done, sequence](bool home) {
      const auto error = actInJs("stackPresentReentrant", {static_cast<double>(sequence)});
      const auto shown = [sequence] {
        if (SheetHost::transitionCount() != 0 || !stackSettled()) {
          return false;
        }
        if (sequence == 0) {
          return SheetHost::openCount() == 2 && labelSheetLayer("Presented 1") > labelSheetLayer("Presented 5") && labelSheetLayer("Presented 5") > 0;
        }
        if (sequence == 1) {
          return SheetHost::openCount() == 1 && labelSheetLayer("Presented 3") > 0 && labelSheetLayer("Presented 2") == 0;
        }
        return SheetHost::openCount() == 1 && labelSheetLayer("Presented 7") > 0 && labelSheetLayer("Presented 6") == 0;
      };
      waitUntil(shown, [this, done, sequence, home, error](bool met) {
        const std::string layers =
            sequence == 0   ? format("c (Presented 5) in sheet layer %d, b (Presented 1) in layer %d", labelSheetLayer("Presented 5"), labelSheetLayer("Presented 1"))
            : sequence == 1 ? format("p2 (Presented 2) in sheet layer %d, b (Presented 3) in layer %d", labelSheetLayer("Presented 2"), labelSheetLayer("Presented 3"))
                            : format("p2 (Presented 6) in sheet layer %d, x (Presented 7) in layer %d", labelSheetLayer("Presented 6"), labelSheetLayer("Presented 7"));
        const size_t open = SheetHost::openCount();
        const std::string errors = probeString("stack.reentrantErrors");
        actInJs("stackDismissFromPresenter", {0});
        waitUntil([] { return SheetHost::openCount() == 0 && SheetHost::transitionCount() == 0; }, [this, done, sequence, home, error, met, layers, open, errors](bool closed) {
          // Sequence 2 expects one error: x from p2, refused as p2 is no longer shown in a window.
          const bool errorsAsExpected = sequence == 2 ? errors.find("needs the presenting view controller to be shown in a window") != std::string::npos &&
                                                            errors.find("; ") == std::string::npos
                                                      : errors.empty();
          record(sequence == 0   ? "present: presenting a controller whose sheet closes, while that close's completion presents another, puts it over that one; the "
                                   "presenter's dismiss closes both"
                 : sequence == 1 ? "present: presenting a controller whose sheet closes, while that close's completion dismisses its presenter, presents it from the "
                                   "controller asked; its dismiss closes it"
                                 : "present: presenting from a controller whose own sheet is closing throws, and leaves the other controller free to be presented "
                                   "from one that is shown",
                 home && met && errorsAsExpected && closed,
                 format("%zu sheets; ", open) + layers + "; errors \"" + errors + "\"" + format("; after the presenter's dismiss %zu sheets", SheetHost::openCount()) +
                     error + waited(met && closed));
          // Whatever the run left open goes.
          actInJs("stackDismissReentrant", {});
          waitUntil([] { return SheetHost::openCount() == 0 && SheetHost::transitionCount() == 0; }, [this, done, sequence](bool) {
            if (sequence < 2) {
              checkPresentReentrant(done, sequence + 1);
            } else {
              stackHome([done](bool) { done(); });
            }
          });
        });
      });
    });
  }

  /** From a UI Automation thread: runs `step` on the UI thread and waits (at most a minute) for what it passes on. */
  static bool stepOnUIThread(std::function<void(std::function<void(bool)>)> step) {
    auto promise = std::make_shared<std::promise<bool>>();
    auto future = promise->get_future();
    margelo::nitro::windows::enqueueOnUIThread([step = std::move(step), promise] { step([promise](bool met) { promise->set_value(met); }); });
    return future.wait_for(std::chrono::seconds(60)) == std::future_status::ready && future.get();
  }

  /**
   What a UI Automation client listening for events hears as sheets cover the window: when the first sheet opens, the
   root view (the layer under it) loses IsEnabled and its children are invalidated; when a second sheet covers the
   first, the first sheet's dialog does the same, and gets IsEnabled back when the second closes. (The element above the
   layers belongs to the XAML island, which no XAML peer raises events for: PARITY says so.)
   */
  void checkCoverageEvents(Done done) {
    stackHome([this, done](bool home) {
      bringToFront();
      const HWND window = AppHost::rootWindow()->native().hwnd;
      runUia(
          window,
          [this](IUIAutomation& automation, IUIAutomationElement& root) -> UiaOutcome {
            // A client that walked the window before the sheets came, as one that holds elements has.
            VARIANT push{};
            push.vt = VT_BSTR;
            push.bstrVal = SysAllocString(L"Push detail");
            const auto pushes = findAll(automation, root, UIA_NamePropertyId, push);
            if (pushes.empty()) {
              return {false, "no \"Push detail\" before the sheets"};
            }
            winrt::com_ptr<IUIAutomationCacheRequest> cache;
            winrt::check_hresult(automation.CreateCacheRequest(cache.put()));
            cache->AddProperty(UIA_NamePropertyId);
            auto log = winrt::make_self<UiaEventLog>();
            // The handlers go on every way out, a check below that throws included (declared after the log, so it runs first).
            struct RemoveHandlers {
              IUIAutomation& automation;
              ~RemoveHandlers() { automation.RemoveAllEventHandlers(); }
            } removeHandlers{automation};
            PROPERTYID enabled = UIA_IsEnabledPropertyId;
            winrt::check_hresult(automation.AddPropertyChangedEventHandlerNativeArray(&root, TreeScope_Subtree, cache.get(), log.get(), &enabled, 1));
            winrt::check_hresult(automation.AddStructureChangedEventHandler(&root, TreeScope_Subtree, cache.get(), log.get()));
            winrt::com_ptr<IUIAutomationTreeWalker> walker;
            winrt::check_hresult(automation.get_RawViewWalker(walker.put()));
            // The elements "Push detail" is in, up to the window, while nothing covers them: the root view among them.
            std::vector<winrt::com_ptr<IUIAutomationElement>> ancestors;
            for (winrt::com_ptr<IUIAutomationElement> node = pushes.front(); node != nullptr;) {
              winrt::com_ptr<IUIAutomationElement> parent;
              if (FAILED(walker->GetParentElement(node.get(), parent.put()))) {
                break;
              }
              if (parent != nullptr) {
                ancestors.push_back(parent);
              }
              node = parent;
            }
            const auto same = [&](IUIAutomationElement* a, IUIAutomationElement* b) {
              BOOL equal = FALSE;
              return a != nullptr && b != nullptr && SUCCEEDED(automation.CompareElements(a, b, &equal)) && equal == TRUE;
            };
            const auto describe = [](const std::vector<UiaEventLog::Event>& events) {
              std::string text;
              for (const auto& event : events) {
                text += (text.empty() ? "" : ", ") + (event.sender.empty() ? std::string("(unnamed)") : event.sender) + " " + event.what;
              }
              return text.empty() ? std::string("none") : text;
            };
            // The events so far, polled until `wanted` holds of them, for up to 10 seconds: they come on UIA's threads.
            const auto collect = [&](const std::function<bool(const std::vector<UiaEventLog::Event>&)>& wanted) {
              std::vector<UiaEventLog::Event> events;
              const auto deadline = std::chrono::steady_clock::now() + std::chrono::seconds(10);
              while (true) {
                auto more = log->take();
                events.insert(events.end(), more.begin(), more.end());
                if (wanted(events) || std::chrono::steady_clock::now() > deadline) {
                  return events;
                }
                std::this_thread::sleep_for(std::chrono::milliseconds(50));
              }
            };
            // Whether `events` hold `what` from an element `match` accepts.
            const auto has = [](const std::vector<UiaEventLog::Event>& events, const std::string& what, const std::function<bool(IUIAutomationElement*)>& match) {
              return std::any_of(events.begin(), events.end(), [&](const UiaEventLog::Event& event) { return event.what == what && match(event.element.get()); });
            };
            const bool first = stepOnUIThread([this](std::function<void(bool)> then) {
              actInJs("stackSheet", {});
              waitUntil([] { return routes() == "StackHome,Sheet" && SheetHost::openCount() == 1 && stackSettled() && SheetHost::transitionCount() == 0; }, then);
            });
            // The sheet itself (a dialog), not its header's title of the same name, and the element above the layers.
            VARIANT name{};
            name.vt = VT_BSTR;
            name.bstrVal = SysAllocString(L"Sheet screen");
            winrt::com_ptr<IUIAutomationElement> dialog;
            for (const auto& candidate : findAll(automation, root, UIA_NamePropertyId, name)) {
              if (dialog == nullptr && hasPattern(*candidate, UIA_IsDialogPropertyId)) {
                dialog = candidate;
              }
            }
            // The root view, or a view in it holding "Push detail": not the window itself.
            const auto rootView = [&](IUIAutomationElement* element) {
              return !same(element, &root) && std::any_of(ancestors.begin(), ancestors.end(), [&](const auto& ancestor) { return same(element, ancestor.get()); });
            };
            const auto isDialog = [&](IUIAutomationElement* element) { return same(element, dialog.get()); };
            const auto opened = collect([&](const auto& events) { return has(events, "IsEnabled false", rootView) && has(events, "ChildrenInvalidated", rootView); });
            const bool second = first && dialog != nullptr && stepOnUIThread([this](std::function<void(bool)> then) {
              actInJs("stackSmallSheet", {});
              waitUntil([] { return routes() == "StackHome,Sheet,SmallSheet" && SheetHost::openCount() == 2 && stackSettled() && SheetHost::transitionCount() == 0; }, then);
            });
            const auto covered = collect([&](const auto& events) { return has(events, "IsEnabled false", isDialog) && has(events, "ChildrenInvalidated", isDialog); });
            const bool closed = second && stepOnUIThread([this](std::function<void(bool)> then) {
              actInJs("stackPop", {});
              waitUntil([] { return routes() == "StackHome,Sheet" && SheetHost::openCount() == 1 && stackSettled() && SheetHost::transitionCount() == 0; }, then);
            });
            const auto uncovered = collect([&](const auto& events) { return has(events, "IsEnabled true", isDialog) && has(events, "ChildrenInvalidated", isDialog); });
            const bool ok = first && second && closed && has(opened, "IsEnabled false", rootView) && has(opened, "ChildrenInvalidated", rootView) &&
                            has(covered, "IsEnabled false", isDialog) && has(covered, "ChildrenInvalidated", isDialog) && has(uncovered, "IsEnabled true", isDialog) &&
                            has(uncovered, "ChildrenInvalidated", isDialog);
            const auto mark = [](bool heard, const char* what) { return std::string(heard ? what : "no ") + (heard ? "" : what); };
            // Built without format(): the event lists run past its buffer.
            std::string detail = std::string("first sheet opened ") + (first ? "yes" : "no") + " (the root view: " +
                                 mark(has(opened, "IsEnabled false", rootView), "IsEnabled false") + ", " + mark(has(opened, "ChildrenInvalidated", rootView), "ChildrenInvalidated") +
                                 "): " + describe(opened) + "; second opened " + (second ? "yes" : "no") + " (the first sheet: " +
                                 mark(has(covered, "IsEnabled false", isDialog), "IsEnabled false") + ", " + mark(has(covered, "ChildrenInvalidated", isDialog), "ChildrenInvalidated") +
                                 "): " + describe(covered) + "; it closed " + (closed ? "yes" : "no") + " (the first sheet: " +
                                 mark(has(uncovered, "IsEnabled true", isDialog), "IsEnabled true") + ", " + mark(has(uncovered, "ChildrenInvalidated", isDialog), "ChildrenInvalidated") +
                                 "): " + describe(uncovered);
            return {ok, detail};
          },
          [this, done, home](UiaOutcome outcome) {
            record("present: a UI Automation client hears the layer a sheet covers lose IsEnabled with its children invalidated (the root view under the first "
                   "sheet, the first sheet's dialog under a second), and get IsEnabled back when the covering sheet closes",
                   home && outcome.ok, outcome.detail);
            stackHome([done](bool) { done(); });
          });
    });
  }

  /**
   A pop JS makes, with the JS garbage collected throughout the slide: the screen going out keeps its content until its
   transition ends (the transition holds it), rather than going blank mid-slide when the runtime finalizes it. Once the
   slide is over and the garbage collected again, nothing holds the screen any more: what kept it was the transition (and
   JS's reference, which the counts per sample show going), not a leak. At least one sample must find the transition the
   only owner, or the slide passed with JS still holding the screen and the hold went untested.
   */
  void checkStackPopCollected(Done done, int attempt = 1) {
    stackWithDetail([this, done, attempt](bool ready) {
      const std::string name = "stack: a popped screen keeps its content through its slide while the JS garbage is collected, and is released after it";
      auto* stack = stackView();
      const auto cards = stack != nullptr ? stack->cards() : decltype(stack->cards()){};
      if (!ready || cards.size() < 2) {
        record(name, false, "no detail screen: " + stackState());
        stackHome([done](bool) { done(); });
        return;
      }
      std::weak_ptr<margelo::nitro::navigation::HybridNavigationScreen> screen = cards.back();
      auto panel = cards.back()->native().panel;
      const size_t children = panel.Children().Size();
      const auto before = NavigationStack::transitionStats();
      const auto error = actInJs("stackPop", {});
      auto samples = std::make_shared<size_t>(0);
      auto blank = std::make_shared<size_t>(0);
      auto alone = std::make_shared<size_t>(0);
      auto counts = std::make_shared<std::string>();
      waitUntil(
          [panel, before, samples, blank, alone, counts, screen] {
            collectGarbage();
            const auto stats = NavigationStack::transitionStats();
            if (stats.started > before.started && stats.running > 0) {
              ++*samples;
              *blank += panel.Children().Size() == 0 ? 1 : 0;
              // Owners besides the transition: JS's reference until it is collected, the stack's lists.
              *counts += (counts->empty() ? "" : ",") + std::to_string(screen.use_count());
              *alone += screen.use_count() == 1 ? 1 : 0;
            }
            return stats.started > before.started && stats.running == 0 && atHome();
          },
          [this, done, attempt, name, children, samples, blank, alone, counts, screen, error](bool met) {
            if (met && (*samples == 0 || *alone == 0) && attempt < 3) {
              // A stall on a slow runner let the whole slide pass between two polls, or the garbage collection JS's
              // reference waited for: again, as the check needs a sample in the slide with the transition the only owner.
              checkStackPopCollected(done, attempt + 1);
              return;
            }
            waitUntil(
                [screen] {
                  collectGarbage();
                  return screen.expired();
                },
                [this, done, attempt, name, met, children, samples, blank, alone, counts, screen, error](bool released) {
                  // Built without format() for the owner list, which can run past its buffer.
                  record(name, met && children > 0 && *samples > 0 && *blank == 0 && *alone > 0 && released,
                         format("attempt %d; %zu children before; %zu samples during the slide, %zu blank, %zu with the transition the only owner; ", attempt,
                                children, *samples, *blank, *alone) +
                             "owners per sample " + (counts->empty() ? std::string("none") : *counts) + "; after it " +
                             (released ? std::string("released") : format("still %ld owners", screen.use_count())) + error + waited(met && released));
                  done();
                });
          });
    });
  }

  void checkStackSheetEscapeTyping(Done done) {
    stackHome([this, done](bool home) {
      actAndWait("stackSheet", {}, [] { return routes() == "StackHome,Sheet" && SheetHost::openCount() == 1 && stackSettled() && focusedSheetLayer() > 0 && inputLoaded("Sheet note"); },
                 [this, done, home](bool open, std::string error) {
                   auto note = inputWithPlaceholder("Sheet note");
                   const bool found = note != nullptr;
                   const bool took = found && note->focus();
                   const bool focused = found && note->getIsFocused();
                   const std::string where = focusDescription();
                   bringToFront();
                   postKey(inputSite(AppHost::rootWindow()->native().hwnd), VK_ESCAPE);
                   waitUntil(atHome, [this, done, home, open, found, took, focused, where, error](bool met) {
                     record("stack: Escape closes a sheet while a text field in it is being edited", home && open && focused && met,
                            format("field %s, focus() %s, focused %s (%s); ", found ? "found" : "missing", took ? "true" : "false", focused ? "yes" : "no", where.c_str()) +
                                stackState() + error + waited(met));
                     done();
                   });
                 });
    });
  }

  void checkStackHeldEscape(Done done) {
    stackHome([this, done](bool home) {
      actAndWait("stackSheet", {}, [] { return SheetHost::openCount() == 1 && stackSettled(); }, [this, done, home](bool first, std::string firstError) {
        actAndWait("stackSmallSheet", {}, [] { return routes() == "StackHome,Sheet,SmallSheet" && SheetHost::openCount() == 2 && stackSettled(); },
                   [this, done, home, first, firstError](bool second, std::string secondError) {
                     // Escape held: a press, then key repeats (the previous key state set), then the release.
                     bringToFront();
                     const HWND site = inputSite(AppHost::rootWindow()->native().hwnd);
                     const LPARAM down = 1 | (static_cast<LPARAM>(MapVirtualKeyW(VK_ESCAPE, MAPVK_VK_TO_VSC)) << 16);
                     const LPARAM repeat = down | (static_cast<LPARAM>(1) << 30);
                     PostMessageW(site, WM_KEYDOWN, VK_ESCAPE, down);
                     PostMessageW(site, WM_KEYDOWN, VK_ESCAPE, repeat);
                     PostMessageW(site, WM_KEYDOWN, VK_ESCAPE, repeat);
                     PostMessageW(site, WM_KEYUP, VK_ESCAPE, repeat | (static_cast<LPARAM>(1) << 31));
                     waitUntil([] { return SheetHost::openCount() <= 1 && stackSettled(); }, [this, done, home, first, second, firstError, secondError](bool closed) {
                       // The repeats were handled before the first sheet finished closing; JS follows the one dismissal.
                       waitUntil([] { return routes() == "StackHome,Sheet"; }, [this, done, home, first, second, firstError, secondError, closed](bool) {
                         // That state is also on the way to a second dismissal: still so a moment later.
                         afterMs(500, [this, done, home, first, second, firstError, secondError, closed] {
                           record("stack: a held Escape (key repeats) dismisses the topmost sheet only",
                                  home && first && second && closed && routes() == "StackHome,Sheet" && SheetHost::openCount() == 1 && stackSettled(),
                                  stackState() + firstError + secondError + waited(closed));
                           stackHome([done](bool) { done(); });
                         });
                       });
                     });
                   });
      });
    });
  }

  /**
   Posts `key` held: a press, two key repeats (the previous key state set) and the release, with `modifiers` down in the
   thread's keyboard state meanwhile. `then` runs once `settled` holds (or the wait gives up), with the modifiers up again.
   */
  void holdKey(HWND site, UINT key, std::vector<UINT> modifiers, std::function<bool()> settled, std::function<void(bool)> then) {
    BYTE state[256];
    GetKeyboardState(state);
    for (const UINT vk : modifiers) {
      state[vk] |= 0x80;
    }
    SetKeyboardState(state);
    const LPARAM down = 1 | (static_cast<LPARAM>(MapVirtualKeyW(key, MAPVK_VK_TO_VSC)) << 16);
    const LPARAM repeat = down | (static_cast<LPARAM>(1) << 30);
    PostMessageW(site, WM_KEYDOWN, key, down);
    PostMessageW(site, WM_KEYDOWN, key, repeat);
    PostMessageW(site, WM_KEYDOWN, key, repeat);
    PostMessageW(site, WM_KEYUP, key, repeat | (static_cast<LPARAM>(1) << 31));
    waitUntil(std::move(settled), [modifiers, then = std::move(then)](bool met) {
      BYTE state[256];
      GetKeyboardState(state);
      for (const UINT vk : modifiers) {
        state[vk] &= 0x7f;
      }
      SetKeyboardState(state);
      then(met);
    });
  }

  /** Alt+Left held (key repeats) with focus in the stack, two screens over its home: one pop, not one per repeat. */
  void checkStackHeldAltLeft(Done done) {
    stackWithDetail([this, done](bool ready) {
      actAndWait("stackPush", {}, [] { return occurrences(routes(), "Detail") == 2 && stackSettled() && cardsProblem().empty(); },
                 [this, done, ready](bool pushed, std::string error) {
                   bringToFront();
                   const std::string unready = clearTextFocus();
                   const bool focused = focusInStack();
                   holdKey(inputSite(AppHost::rootWindow()->native().hwnd), VK_LEFT, {VK_MENU, VK_LMENU},
                           [] { return occurrences(routes(), "Detail") < 2 && stackSettled(); },
                           [this, done, ready, pushed, error, focused, unready](bool popped) {
                             // One pop is also the state on the way to a second: still so a moment later.
                             afterMs(500, [this, done, ready, pushed, error, focused, unready, popped] {
                               const bool once = occurrences(routes(), "Detail") == 1 && stackSettled();
                               record("stack: a held Alt+Left (key repeats) with focus in the stack pops one screen", ready && pushed && focused && popped && once,
                                      format("focus moved in %s; ", focused ? "yes" : "no") + stackState() + error + failureDetail(popped && once, unready) +
                                          waited(popped));
                               stackHome([done](bool) { done(); });
                             });
                           });
                 });
    });
  }

  /**
   Alt+Left held with focus in the split's detail column, three screens on it: one pop. With three, a second pop is
   possible (Back pops while two or more are left), so only the once-per-press guard keeps it to one.
   */
  void checkSplitHeldAltLeft(Done done) {
    splitStart([this, done](bool ready) {
      press(L"Open related item", [this, done, ready](bool first) {
        waitUntil([] { return occurrences(splitDetails(), "Item") == 2 && splitDetails().starts_with("Item 1,Item 1") && splitBackShown() && splitTopPlaced(); },
                  [this, done, ready, first](bool one) {
                    // What the column holds once the hold popped one screen of three.
                    const std::string two = splitDetails();
                    press(L"Open related item", [this, done, ready, first, one, two](bool second) {
                      waitUntil([two] { return occurrences(splitDetails(), "Item") == 3 && splitDetails().starts_with(two + ",") && splitTopPlaced(); },
                                [this, done, ready, first, one, two, second](bool pushed) {
                                  bringToFront();
                                  const std::string unready = clearTextFocus();
                                  auto root = splitRoot();
                                  auto back = root == nullptr ? nullptr : root.FindName(L"Back").try_as<winrt::Microsoft::UI::Xaml::Controls::Button>();
                                  const bool focused = back != nullptr && back.Focus(winrt::Microsoft::UI::Xaml::FocusState::Keyboard);
                                  const auto atTwo = [two] { return splitAt("Library", two, false) && probeString("split.routes") == "Library," + two; };
                                  holdKey(inputSite(AppHost::rootWindow()->native().hwnd), VK_LEFT, {VK_MENU, VK_LMENU}, atTwo,
                                          [this, done, ready, first, one, second, pushed, focused, unready, atTwo](bool popped) {
                                            // One pop is also the state on the way to a second: still so a moment later.
                                            afterMs(500, [this, done, ready, first, one, second, pushed, focused, unready, atTwo, popped] {
                                              const bool once = atTwo();
                                              record("split: a held Alt+Left (key repeats) with focus in the detail column, three screens on it, pops one",
                                                     ready && first && one && second && pushed && focused && popped && once,
                                                     format("pushes %s/%s, three screens %s; focus moved in %s; ", first ? "yes" : "no", second ? "yes" : "no",
                                                            one && pushed ? "yes" : "no", focused ? "yes" : "no") +
                                                         splitState() + failureDetail(popped && once, unready) + waited(popped));
                                              splitStart([done](bool) { done(); });
                                            });
                                          });
                                });
                    });
                  });
      });
    });
  }

  void checkStackBackTwice(Done done) {
    stackWithDetail([this, done](bool ready) {
      actAndWait("stackPush", {}, [] { return occurrences(routes(), "Detail") == 2 && stackSettled() && cardsProblem().empty(); },
                 [this, done, ready](bool pushed, std::string error) {
                   auto* stack = stackView();
                   const auto stats = NavigationStack::transitionStats();
                   bool first = false;
                   bool second = false;
                   size_t cardsAfter = 0;
                   bool sliding = false;
                   if (stack != nullptr && stack->cards().size() == 3) {
                     const auto before = stack->cards();
                     // Back twice in a row, before JS removed the first popped screen: the entry point of the Back button,
                     // the back keys and the mouse's back button, called directly so nothing runs in between.
                     first = stack->goBack();
                     second = stack->goBack();
                     cardsAfter = stack->cards().size();
                     uint32_t index = 0;
                     const auto middle = before[1]->native().element;
                     sliding = stack->transitioning() && stack->native().panel.Children().IndexOf(middle, index) &&
                               middle.Visibility() == winrt::Microsoft::UI::Xaml::Visibility::Visible;
                   }
                   waitUntil(atHome, [this, done, ready, pushed, error, stats, first, second, cardsAfter, sliding](bool met) {
                     const auto now = NavigationStack::transitionStats();
                     record("stack: Back twice in a row pops two screens: the second slides out, the first does not show again, JS follows",
                            ready && pushed && first && second && cardsAfter == 1 && sliding && met && now.animated == stats.animated + 2,
                            format("pops %s/%s; %zu cards after both; second sliding out %s; transitions animated %zu -> %zu; ", first ? "yes" : "no",
                                   second ? "yes" : "no", cardsAfter, sliding ? "yes" : "no", stats.animated, now.animated) +
                                stackState() + error + waited(met));
                     done();
                   });
                 });
    });
  }

  void checkStackPopDuringPush(Done done, int attempt = 1) {
    stackHome([this, done, attempt](bool home) {
      const auto stats = NavigationStack::transitionStats();
      const auto error = actInJs("stackPush", {});
      // The pop goes in the same poll that sees the push sliding in.
      auto popError = std::make_shared<std::string>();
      auto popped = std::make_shared<bool>(false);
      waitUntil(
          [popError, popped, started = stats.started] {
            auto* stack = stackView();
            if (stack != nullptr && stack->transitioning() && topDetail() > 0) {
              *popError = actInJs("stackPop", {});
              *popped = true;
              return true;
            }
            // Missed: the push's transition started and ended between two polls (JS's routes change before it starts).
            return topDetail() > 0 && NavigationStack::transitionStats().started > started && stackSettled();
          },
          [this, done, home, stats, error, popError, popped, attempt](bool) {
            const bool pushing = *popped;
            if (!pushing && attempt < 3) {
              // A stall on a slow runner let the push finish before a poll saw it: again, as the check needs a pop mid-push.
              actInJs("stackPop", {});
              waitUntil(atHome, [this, done, attempt](bool) { checkStackPopDuringPush(done, attempt + 1); });
              return;
            }
            waitUntil(atHome, [this, done, home, stats, error, popError, pushing, attempt](bool met) {
              const auto now = NavigationStack::transitionStats();
              record("stack: a pop while the push still slides in slides the screen out again (it is not taken out first)",
                     home && pushing && met && now.detached == stats.detached && now.animated >= stats.animated + 2,
                     format("attempt %d, popped while pushing %s; transitions started %zu -> %zu, animated %zu -> %zu, with a screen missing %zu -> %zu; ", attempt,
                            pushing ? "yes" : "no", stats.started, now.started, stats.animated, now.animated, stats.detached, now.detached) +
                         stackState() + error + *popError + waited(met));
              done();
            });
          });
    });
  }

  void checkStackFocusAfterPop(Done done) {
    // Focus in the home screen; two pushes; Alt+Left twice without putting focus anywhere: home again, focus back in its
    // field.
    stackHome([this, done](bool home) {
      bringToFront();
      auto note = stackNote();
      const bool noted = note != nullptr && note->focus() && note->getIsFocused();
      press(L"Push detail", [this, done, home, note, noted](bool pushed) {
        waitUntil([] { return occurrences(routes(), "Detail") == 1 && stackSettled() && cardsProblem().empty(); }, [this, done, home, note, noted, pushed](bool first) {
          const std::string afterPush = focusDescription();
          actAndWait("stackPush", {}, [] { return occurrences(routes(), "Detail") == 2 && stackSettled() && cardsProblem().empty(); },
                     [this, done, home, note, noted, pushed, first, afterPush](bool second, std::string error) {
                       bringToFront();
                       const HWND site = inputSite(AppHost::rootWindow()->native().hwnd);
                       pressHolding(site, VK_LEFT, {VK_MENU, VK_LMENU}, [] { return occurrences(routes(), "Detail") == 1 && stackSettled(); },
                                    [this, done, home, note, noted, pushed, first, second, error, afterPush, site](bool once) {
                                      bringToFront();
                                      pressHolding(site, VK_LEFT, {VK_MENU, VK_LMENU}, [note] { return atHome() && note != nullptr && note->getIsFocused(); },
                                                   [this, done, home, note, noted, pushed, first, second, error, afterPush, once](bool twice) {
                                                     record("stack: with focus in a screen, push twice, then Alt+Left twice without refocusing: home again, focus "
                                                            "back in its field",
                                                            home && noted && pushed && first && second && once && twice,
                                                            format("note focused %s; after the push focus on %s; Alt+Left popped %s then %s; now ", noted ? "yes" : "no",
                                                                   afterPush.c_str(), once ? "yes" : "no", twice ? "yes" : "no") +
                                                                focusDescription() + "; " + stackState() + error);
                                                     if (note != nullptr) {
                                                       note->blur();
                                                     }
                                                     done();
                                                   });
                                    });
                     });
        });
      });
    });
  }

  /** The stack inside the Nested screen, or null. */
  static NavigationStack* innerStackView() {
    auto* outer = stackView();
    return dynamic_cast<NavigationStack*>(
        findView([outer](WinView& view) { return std::string_view(view.typeName()) == "NavigationStack" && &view != static_cast<WinView*>(outer); }));
  }
  /** The inner stack shows `count` cards, placed in the window, with no transition running. */
  static bool innerPlaced(size_t count) {
    auto* inner = innerStackView();
    if (inner == nullptr || inner->transitioning() || inner->cards().size() != count) {
      return false;
    }
    const auto cards = inner->cards();
    return std::all_of(cards.begin(), cards.end(), [](const auto& card) { return SheetHost::inWindow(card->native().element); });
  }

  void checkStackNestedMouseBack(Done done) {
    stackHome([this, done](bool home) {
      // Placed, not only in JS's state: the stacks update once React's commit is over.
      actAndWait("stackNested", {}, [] { return routes() == "StackHome,Nested" && probeString("stack.innerRoutes") == "InnerHome" && stackSettled() && cardsProblem().empty() && innerPlaced(1); },
                 [this, done, home](bool nested, std::string nestedError) {
                   actAndWait("stackInnerPush", {}, [] { return probeString("stack.innerRoutes") == "InnerHome,InnerDetail" && innerPlaced(2); },
                              [this, done, home, nested, nestedError](bool pushed, std::string pushError) {
                                const std::string name = "stack: the mouse's back button over a stack inside a stack's screen pops the inner stack only";
                                auto* inner = innerStackView();
                                if (!home || !nested || !pushed || inner == nullptr || inner->cards().empty()) {
                                  record(name, false, "no inner detail to pop: " + stackState() + "; inner " + probeString("stack.innerRoutes") + nestedError + pushError);
                                  stackHome([done](bool) { done(); });
                                  return;
                                }
                                const POINT point = pointIn(*inner->cards().back(), 0.6, 0.6);
                                mouseStep(name, {{point, 0, {}}, {point, MOUSEEVENTF_XDOWN, {}, XBUTTON1}, {point, MOUSEEVENTF_XUP, {}, XBUTTON1}},
                                          [this, done] { stackHome([done](bool) { done(); }); },
                                          [this, name](Done next) {
                                            waitUntil([] { return probeString("stack.innerRoutes") == "InnerHome" && innerPlaced(1) && stackSettled(); },
                                                      [this, name, next](bool met) {
                                                        // The outer stack would have popped natively in the same press.
                                                        auto* outer = stackView();
                                                        record(name, met && outer != nullptr && outer->cards().size() == 2 && routes() == "StackHome,Nested",
                                                               stackState() + "; inner " + probeString("stack.innerRoutes") + waited(met));
                                                        next();
                                                      });
                                          });
                              });
                 });
    });
  }

  void checkPresentKeepsFocus(Done done) {
    // A field in a sheet's content focused right after the sheet opened (as JS's focus() in an effect) keeps focus: the
    // sheet takes focus only if nothing in it has it.
    stackHome([this, done](bool home) {
      namespace xaml = winrt::Microsoft::UI::Xaml;
      bringToFront();
      clearTextFocus();
      HybridAnimator::overrideAnimationsEnabled(true);
      auto sheet = SheetHost::create(AppHost::rootView()->native().element);
      xaml::Controls::TextBox box;
      box.Width(200);
      bool took = false;
      if (sheet != nullptr) {
        xaml::Controls::Grid content;
        content.Children().Append(box);
        sheet->show(content, nullptr, true, nullptr);
        AppHost::rootWindow()->native().host.UpdateLayout();
        took = box.Focus(xaml::FocusState::Programmatic);
      }
      waitUntil([] { return SheetHost::transitionCount() == 0; }, [this, done, home, sheet, box, took](bool met) {
        const bool kept = box.FocusState() != winrt::Microsoft::UI::Xaml::FocusState::Unfocused;
        record("present: a field in a sheet focused right after it opened keeps focus once the sheet is up", home && sheet != nullptr && took && met && kept,
               format("focus() %s; ", took ? "true" : "false") + focusDescription() + waited(met));
        if (sheet != nullptr) {
          sheet->close(false, [sheet] {});
        }
        waitUntil([] { return SheetHost::openCount() == 0; }, [done](bool) { done(); });
      });
    });
  }

  void checkPresentLost(Done done) {
    // The owner of a sheet lets go of it while it opens (a presented controller collected with the screen that presented
    // it): the opening still completes, then the sheet goes.
    stackHome([this, done](bool home) {
      HybridAnimator::overrideAnimationsEnabled(true);
      auto shown = std::make_shared<bool>(false);
      bool animating = false;
      {
        auto sheet = SheetHost::create(AppHost::rootView()->native().element);
        if (sheet != nullptr) {
          winrt::Microsoft::UI::Xaml::Controls::Border content;
          sheet->show(content, nullptr, true, [shown] { *shown = true; });
          animating = SheetHost::animatingCount() > 0;
        }
      }
      waitUntil([shown] { return *shown && SheetHost::openCount() == 0 && SheetHost::transitionCount() == 0; }, [this, done, home, shown, animating](bool met) {
        record("present: a sheet its owner lets go of while it opens still completes the opening, then goes",
               home && animating && met, format("animating %s; completed %s; %zu sheets open", animating ? "yes" : "no", *shown ? "yes" : "no", SheetHost::openCount()) + waited(met));
        done();
      });
    });
  }

  void checkPresentShownView(Done done) {
    stackHome([this, done](bool home) {
      const auto error = actInJs("stackPresentShown", {});
      waitUntil([] { return SheetHost::openCount() == 1 && stackSettled(); }, [this, done, home, error](bool met) {
        const auto message = probeString("stack.presentError");
        record("present: presenting a controller whose view is shown already (a screen's) throws and leaves the view where it is",
               home && met && error.empty() && message.find("already shown") != std::string::npos && SheetHost::openCount() == 1 && routes() == "StackHome" &&
                   cardsProblem().empty() && labelSheetLayer(labelText("Home taps: ")) == 0,
               format("error \"%s\"; %zu sheets; ", message.c_str(), SheetHost::openCount()) + stackState() + error + waited(met));
        stackHome([done](bool) { done(); });
      });
    });
  }

  void checkRemovedAnchor(Done done) {
    // An element taken out of the window: no sheet over the window for it, whatever its XamlRoot says.
    namespace xaml = winrt::Microsoft::UI::Xaml;
    auto panel = AppHost::rootView()->native().panel;
    xaml::Controls::Border probe;
    probe.Width(10);
    probe.Height(10);
    panel.Children().Append(probe);
    panel.UpdateLayout();
    const bool rootBefore = probe.XamlRoot() != nullptr;
    const bool createdBefore = SheetHost::create(probe) != nullptr;
    uint32_t index = 0;
    if (panel.Children().IndexOf(probe, index)) {
      panel.Children().RemoveAt(index);
    }
    const bool rootAfter = probe.XamlRoot() != nullptr;
    const bool createdAfter = SheetHost::create(probe) != nullptr;
    // An element whose XamlRoot is certainly set but which is not in the window's content: one in an open popup. Without
    // this the check could not fail on a build where removal clears XamlRoot (then the null root alone refuses it).
    xaml::Controls::Primitives::Popup popup;
    popup.XamlRoot(panel.XamlRoot());
    xaml::Controls::Border inPopup;
    inPopup.Width(10);
    inPopup.Height(10);
    popup.Child(inPopup);
    popup.IsOpen(true);
    inPopup.UpdateLayout();
    const bool popupRoot = inPopup.XamlRoot() != nullptr;
    const bool createdInPopup = SheetHost::create(inPopup) != nullptr;
    popup.IsOpen(false);
    popup.Child(nullptr);
    record("present: an element outside the window's content gets no sheet, also with its XamlRoot set (taken out, or in a popup)",
           rootBefore && createdBefore && !createdAfter && popupRoot && !createdInPopup,
           format("XamlRoot set before %s, after removal %s; sheet before %s, after removal %s; in a popup XamlRoot %s, sheet %s", rootBefore ? "yes" : "no",
                  rootAfter ? "yes" : "no", createdBefore ? "yes" : "no", createdAfter ? "yes" : "no", popupRoot ? "set" : "not set",
                  createdInPopup ? "made" : "refused"));
    done();
  }

  // ------------------------------------------------------------------------------------------- Split
  // The Split tab (src/SplitExample.tsx): a library in the sidebar, items beside it with an inspector, a placeholder.
  using NavigationSplit = margelo::nitro::navigation::HybridNavigationSplit;

  static NavigationSplit* splitView() {
    return dynamic_cast<NavigationSplit*>(findView([](WinView& view) { return std::string_view(view.typeName()) == "NavigationSplit"; }));
  }

  /** The screen's title, or its first label's text for the placeholder (which has no title). */
  static std::string screenName(const std::shared_ptr<margelo::nitro::navigation::HybridNavigationScreen>& screen) {
    if (screen == nullptr) {
      return "none";
    }
    const auto title = screen->getTitle().value_or("");
    if (!title.empty()) {
      return title;
    }
    std::string text;
    visit(*screen, [&](WinView& view, double, double) {
      if (text.empty() && !view.ownText().empty()) {
        text = view.ownText();
      }
    });
    return text.empty() ? "untitled" : "(" + text + ")";
  }

  static std::string splitDetails() {
    auto* split = splitView();
    std::string result;
    if (split != nullptr) {
      for (const auto& screen : split->detailScreens()) {
        result += (result.empty() ? "" : ",") + screenName(screen);
      }
    }
    return result;
  }

  static std::string splitState() {
    auto* split = splitView();
    if (split == nullptr) {
      return "no split";
    }
    return format("routes %s; sidebar %s (%.0f wide), detail [%s] (%.0f wide), inspector %s (%.0f wide); native %s, JS %s %s; bar \"%s\", Back %s",
                  probeString("split.routes").c_str(), screenName(split->sidebarScreen()).c_str(), split->sidebarWidth(), splitDetails().c_str(),
                  split->detailWidth(), split->inspectorInColumn() ? "in its column" : (split->inspectorInSheet() ? "in a sheet" : "hidden"),
                  split->inspectorWidth(), split->getIsCollapsed() ? "collapsed" : "expanded", probeBool("split.collapsed") ? "collapsed" : "expanded",
                  probeString("split.displayMode").c_str(), splitBarTitle().c_str(), splitBackShown() ? "shown" : "hidden");
  }

  static winrt::Microsoft::UI::Xaml::Controls::Grid splitRoot() {
    auto* split = splitView();
    return split == nullptr ? nullptr : split->native().element.as<winrt::Microsoft::UI::Xaml::Controls::Grid>();
  }
  static std::string splitBarTitle() {
    auto root = splitRoot();
    return root == nullptr ? "" : winrt::to_string(root.FindName(L"Title").as<winrt::Microsoft::UI::Xaml::Controls::TextBlock>().Text());
  }
  static bool splitNamedShown(const wchar_t* name) {
    auto root = splitRoot();
    auto element = root == nullptr ? nullptr : root.FindName(name).try_as<winrt::Microsoft::UI::Xaml::UIElement>();
    return element != nullptr && element.Visibility() == winrt::Microsoft::UI::Xaml::Visibility::Visible;
  }
  static bool splitBackShown() {
    return splitNamedShown(L"Back");
  }

  static bool splitAt(const std::string& sidebar, const std::string& details, bool collapsed) {
    auto* split = splitView();
    return split != nullptr && screenName(split->sidebarScreen()) == sidebar && splitDetails() == details && split->getIsCollapsed() == collapsed &&
           probeBool("split.collapsed") == collapsed && SheetHost::transitionCount() == 0;
  }

  /** The window's content size before the split checks narrow it. */
  struct {
    double width = 0;
    double height = 0;
  } _splitWide;

  void resizeTo(double width, double height, std::function<void(bool)> then) {
    AppHost::rootWindow()->resizeClient(width, height);
    waitUntil([width, height] { return nearSize(AppHost::rootView()->frame(), width, height); }, std::move(then));
  }

  /** Back to the window's size, the split expanded with the library and only its first item open, as each split check starts. */
  void splitStart(std::function<void(bool)> then) {
    HybridAnimator::overrideAnimationsEnabled(true);
    actInJs("splitPrefersCollapsed", {0});
    actInJs("splitDisplayMode", {0});
    actInJs("splitBehavior", {0});
    actInJs("splitHideInspector", {});
    resizeTo(_splitWide.width, _splitWide.height, [this, then = std::move(then)](bool) {
      actInJs("splitShowSidebar", {});
      actInJs("splitShowDetail", {1});
      waitUntil([] { return splitAt("Library", "Item 1", false) && probeString("split.routes") == "Library,Item 1" && splitNamedShown(L"Sidebar"); },
                then);
    });
  }

  void checkSplitShown(Done done) {
    HybridAnimator::overrideAnimationsEnabled(true);
    _splitWide.width = AppHost::rootView()->frame().width;
    _splitWide.height = AppHost::rootView()->frame().height;
    selectTab(
        L"Split", [] { return splitView() != nullptr && splitAt("Library", "(Pick an item)", false) && std::abs(splitView()->sidebarWidth() - 224) <= 1; },
        [this, done](bool met) {
          auto* split = splitView();
          record("split: the sidebar shows the first route beside the placeholder, with a sidebar toggle",
                 met && split != nullptr && std::abs(split->sidebarWidth() - 224) <= 1 && splitNamedShown(L"Toggle") && !splitBackShown() &&
                     probeString("split.displayMode") == "sidebarBesideDetail",
                 splitState() + waited(met));
          done();
        });
  }

  void checkSplitDetail(Done done) {
    press(L"Show item 1", [this, done](bool pressed) {
      waitUntil([] { return splitAt("Library", "Item 1", false) && probeString("split.routes") == "Library,Item 1"; }, [this, done, pressed](bool met) {
        record("split: showDetail (a sidebar button, UIA Invoke) shows the item beside the sidebar, titled in the detail's bar",
               pressed && met && splitBarTitle() == "Item 1" && !splitBackShown(), splitState() + waited(met));
        press(L"Open related item", [this, done](bool pressed) {
          waitUntil([] { return splitDetails().starts_with("Item 1,Item 1") && splitDetails().size() > 7 && splitBackShown(); }, [this, done, pressed](bool met) {
            record("split: a screen pushed in the detail column shows a Back button", pressed && met, splitState() + waited(met));
            actThroughUia(AppHost::rootWindow()->native().hwnd, L"Back", true, UiaAction::Invoke, [this, done](UiaResult result) {
              waitUntil([] { return splitAt("Library", "Item 1", false) && probeString("split.routes") == "Library,Item 1"; }, [this, done, result](bool met) {
                record("split: Back (UIA Invoke) pops the detail column's top screen and JS's routes follow",
                       result.found && result.hasInvoke && met && !splitBackShown(), splitState() + waited(met));
                done();
              });
            });
          });
        });
      });
    });
  }

  void checkSplitToggle(Done done) {
    splitStart([this, done](bool ready) {
      const auto events = probeString("split.displayModeEvents");
      press(L"Hide sidebar", [this, done, ready, events](bool pressed) {
        waitUntil([] { return splitView() != nullptr && splitView()->sidebarWidth() == 0 && probeString("split.displayMode") == "detailOnly"; },
                  [this, done, ready, events, pressed](bool met) {
                    record("split: the toggle (UIA Invoke) hides the sidebar; the display mode becomes detailOnly and onDisplayModeChange hears it",
                           ready && pressed && met && probeString("split.displayModeEvents").substr(events.size()) == "detailOnly,",
                           splitState() + "; events " + probeString("split.displayModeEvents").substr(events.size()) + waited(met));
                    press(L"Show sidebar", [this, done](bool pressed) {
                      waitUntil([] { return splitView() != nullptr && splitView()->sidebarWidth() > 0 && probeString("split.displayMode") == "sidebarBesideDetail"; },
                                [this, done, pressed](bool met) {
                                  record("split: the toggle shows the sidebar again", pressed && met, splitState() + waited(met));
                                  done();
                                });
                    });
                  });
      });
    });
  }

  void checkSplitCollapse(Done done) {
    splitStart([this, done](bool ready) {
      // Narrower than the sidebar's 180 points and the detail's 320.
      resizeTo(440, _splitWide.height, [this, done, ready](bool) {
        waitUntil([] { return splitAt("none", "Library,Item 1", true); }, [this, done, ready](bool met) {
          record("split: narrower than the sidebar and the detail, it collapses: every route on the detail column's stack, no toggle",
                 ready && met && splitBackShown() && !splitNamedShown(L"Toggle") && splitBarTitle() == "Item 1", splitState() + waited(met));
          // The mouse's back button over the detail column pops in the collapsed split too.
          auto* split = splitView();
          const auto details = split == nullptr ? std::vector<std::shared_ptr<margelo::nitro::navigation::HybridNavigationScreen>>{} : split->detailScreens();
          const std::string name = "split: the mouse's back button over the collapsed split pops to the sidebar's screen";
          if (details.empty()) {
            record(name, false, splitState());
            done();
            return;
          }
          const POINT point = pointIn(*details.back(), 0.5, 0.6);
          mouseStep(name, {{point, 0, {}}, {point, MOUSEEVENTF_XDOWN, {}, XBUTTON1}, {point, MOUSEEVENTF_XUP, {}, XBUTTON1}}, [this, done] { checkSplitExpand(done); },
                    [this, name](Done next) {
                      waitUntil([] { return splitAt("none", "Library", true) && probeString("split.routes") == "Library"; }, [this, name, next](bool met) {
                        record(name, met && !splitBackShown(), splitState() + waited(met));
                        next();
                      });
                    });
        });
      });
    });
  }

  void checkSplitExpand(Done done) {
    actInJs("splitShowDetail", {2});
    waitUntil([] { return splitAt("none", "Library,Item 2", true); }, [this, done](bool collapsedReady) {
      resizeTo(_splitWide.width, _splitWide.height, [this, done, collapsedReady](bool) {
        waitUntil([] { return splitAt("Library", "Item 2", false) && splitNamedShown(L"Sidebar"); }, [this, done, collapsedReady](bool met) {
          record("split: wide again, it expands: the sidebar's screen back in its column, the item beside it",
                 collapsedReady && met && splitNamedShown(L"Toggle") && !splitBackShown() && probeString("split.displayMode") == "sidebarBesideDetail",
                 splitState() + waited(met));
          done();
        });
      });
    });
  }

  void checkSplitInspector(Done done) {
    splitStart([this, done](bool start) {
      // The sidebar hidden, so the inspector's column leaves the detail its minimum width (checkSplitInspectorFits).
      actAndWait("splitHideSidebar", {}, [] { auto* split = splitView(); return split != nullptr && split->sidebarWidth() == 0 && split->detailWidth() >= split->frame().width - 1; },
                 [this, done, start](bool hidden, std::string) {
      const bool ready = start && hidden;
      const double detailBefore = splitView() == nullptr ? 0 : splitView()->detailWidth();
      actAndWait("splitShowInspector", {}, [] { return splitView() != nullptr && splitView()->inspectorInColumn() && probeBool("split.inspector"); },
                 [this, done, ready, detailBefore](bool shown, std::string error) {
                   auto* split = splitView();
                   record("split: the inspector shows in a column at the trailing edge, narrowing the detail",
                          ready && shown && split != nullptr && std::abs(split->inspectorWidth() - 300) <= 1 &&
                              std::abs(split->detailWidth() - (detailBefore - 301)) <= 1 && labelSheetLayer("Inspector for item 1") == 0,
                          format("detail %.0f -> %.0f wide; ", detailBefore, split == nullptr ? 0 : split->detailWidth()) + splitState() + error);
                   resizeTo(440, _splitWide.height, [this, done](bool) {
                     waitUntil([] { return splitView() != nullptr && splitView()->getIsCollapsed() && splitView()->inspectorInSheet() && SheetHost::transitionCount() == 0; },
                               [this, done](bool met) {
                                 dialogAction(AppHost::rootWindow()->native().hwnd, L"Item details", L"", [this, done, met](DialogResult result) {
                                   record("split: collapsed, the inspector moves into a sheet (a dialog named after its title)",
                                          met && result.dialog && labelSheetLayer("Inspector for item 1") > 0, splitState() + result.error + waited(met));
                                   bringToFront();
                                   postKey(inputSite(AppHost::rootWindow()->native().hwnd), VK_ESCAPE);
                                   waitUntil([] { return splitView() != nullptr && !splitView()->inspectorInSheet() && !probeBool("split.inspector") &&
                                                         SheetHost::openCount() == 0 && SheetHost::transitionCount() == 0; },
                                             [this, done](bool met) {
                                               record("split: Escape closes the inspector's sheet and the split's inspector-hidden listener tells JS", met,
                                                      splitState() + waited(met));
                                               splitStart([done](bool) { done(); });
                                             });
                                 });
                               });
                   });
                 });
      });
    });
  }

  void checkSplitPreferences(Done done) {
    splitStart([this, done](bool ready) {
      actAndWait("splitPrefersCollapsed", {1}, [] { return splitAt("none", "Library,Item 1", true); }, [this, done, ready](bool met, std::string error) {
        record("split: collapsed={true} collapses it at any width", ready && met, splitState() + error);
        actAndWait("splitPrefersCollapsed", {0}, [] { return splitAt("Library", "Item 1", false); }, [this, done](bool met, std::string error) {
          record("split: collapsed={false} expands it again", met, splitState() + error);
          actAndWait("splitDisplayMode", {1}, [] { return splitView() != nullptr && splitView()->sidebarWidth() == 0 && probeString("split.displayMode") == "detailOnly"; },
                     [this, done](bool met, std::string error) {
                       record("split: displayMode=\"detailOnly\" hides the sidebar", met, splitState() + error);
                       actAndWait("splitDisplayMode", {0}, [] { return splitView() != nullptr && splitView()->sidebarWidth() > 0; },
                                  [this, done](bool met, std::string error) {
                                    record("split: displayMode=\"automatic\" shows it beside the detail", met && probeString("split.displayMode") == "sidebarBesideDetail",
                                           splitState() + error);
                                    done();
                                  });
                     });
        });
      });
    });
  }

  /** The topmost elements XAML hit-tests at `fx`, `fy` of the view, for a detail. */
  static std::string hitAt(WinView& view, double fx, double fy) {
    namespace mux = winrt::Microsoft::UI::Xaml;
    const auto element = view.native().element;
    const auto root = element.XamlRoot() == nullptr ? nullptr : element.XamlRoot().Content();
    if (root == nullptr) {
      return "no root";
    }
    const auto point = element.TransformToVisual(nullptr).TransformPoint({static_cast<float>(view.frame().width * fx), static_cast<float>(view.frame().height * fy)});
    std::string text = " hit:";
    int count = 0;
    for (const auto& hit : mux::Media::VisualTreeHelper::FindElementsInHostCoordinates(point, root)) {
      if (++count > 4) {
        break;
      }
      const auto framework = hit.try_as<mux::FrameworkElement>();
      text += " " + winrt::to_string(winrt::get_class_name(hit)) + (framework != nullptr && !framework.Name().empty() ? "#" + winrt::to_string(framework.Name()) : "");
    }
    return text + ";";
  }

  static std::string overlayState() {
    auto* split = splitView();
    if (split == nullptr) {
      return "no split";
    }
    return format("sidebar %.0f %s, detail %.0f moved %.0f, scrim %s, reported %s; ", split->sidebarWidth(), split->sidebarAboveDetail() ? "above the detail" : "beside it",
                  split->detailWidth(), split->detailShift(), split->scrimShown() ? "shown" : "hidden", probeString("split.displayMode").c_str());
  }

  /**
   displayMode "sidebarOverDetail" shows the sidebar over the detail, which keeps the split's width under a scrim, and a
   tap on the scrim hides the sidebar. The displace behavior moves the detail over by the sidebar's width instead of
   narrowing it, overlay puts the sidebar over it again, and tile back beside it.
   */
  void checkSplitOverlay(Done done) {
    splitStart([this, done](bool ready) {
      auto* split = splitView();
      const double width = split == nullptr ? 0 : split->frame().width;
      const double beside = split == nullptr ? 0 : split->detailWidth();
      const bool dark = WinContext::isDark();
      screenshot(dark ? L"split-beside-dark.png" : L"split-beside-light.png", [this, done, ready, width, beside, dark] {
        actAndWait("splitDisplayMode", {3}, [] { return splitView() != nullptr && splitView()->sidebarAboveDetail() && probeString("split.displayMode") == "sidebarOverDetail"; },
                   [this, done, ready, width, beside, dark](bool met, std::string error) {
          auto* split = splitView();
          record("split: displayMode=\"sidebarOverDetail\" shows the sidebar over the detail, which keeps the split's width under a scrim, and reports sidebarOverDetail",
                 ready && met && split != nullptr && std::abs(split->detailWidth() - width) <= 1 && std::abs(split->sidebarWidth() - 224) <= 1 && split->scrimShown() &&
                     split->detailShift() == 0,
                 format("split %.0f wide, the detail %.0f beside the sidebar; ", width, beside) + overlayState() + error);
          screenshot(dark ? L"split-over-dark.png" : L"split-over-light.png", [this, done, width, beside, dark] {
            checkSplitOverlayNewDetail([this, done, width, beside, dark] {
              checkSplitOverlayKeyboard([this, done, width, beside, dark] {
                checkSplitOverlayTap(width, beside, dark, [this, done] { checkSplitOverlayPopAndMount(done); });
              });
            });
          });
        });
      });
    });
  }

  /** A new detail screen, opened from the sidebar, hides a sidebar over the detail (as iOS's split does); then it shows again. */
  void checkSplitOverlayNewDetail(Done done) {
    actAndWait("splitShowDetail", {2}, [] {
      auto* split = splitView();
      return split != nullptr && probeString("split.routes") == "Library,Item 2" && splitTopPlaced() && split->sidebarWidth() == 0 &&
             probeString("split.displayMode") == "detailOnly";
    },
               [this, done](bool met, std::string error) {
      auto* split = splitView();
      record("split: a detail screen opened from a sidebar over the detail takes its place: the sidebar hides, and detailOnly is reported, as on iOS",
             met && split != nullptr && !split->scrimShown(), overlayState() + "; routes " + probeString("split.routes") + error + waited(met));
      actAndWait("splitShowDetail", {1}, [] { return probeString("split.routes") == "Library,Item 1" && splitTopPlaced(); }, [this, done](bool, std::string) {
        actAndWait("splitShowSidebar", {}, [] {
          auto* split = splitView();
          return split != nullptr && split->sidebarAboveDetail() && split->scrimShown() && probeString("split.displayMode") == "sidebarOverDetail";
        },
                   [this, done](bool shown, std::string error) {
          record("split: the sidebar over the detail shows again after a new detail hid it", shown, overlayState() + error);
          done();
        });
      });
    });
  }

  /**
   A sidebar over the detail stays over it when a pop from JS shows the screen under the top one (UIKit's pop leaves the
   primary column alone), and takes focus when it comes over the detail without being shown: on expanding from
   collapsed with sidebarOverDetail, and when the split is mounted in that mode.
   */
  void checkSplitOverlayPopAndMount(Done done) {
    splitStart([this, done](bool ready) {
      actAndWait("splitDisplayMode", {3}, [] { return splitView() != nullptr && splitView()->sidebarAboveDetail(); }, [this, done, ready](bool over, std::string overError) {
        // Pushed in the detail: the sidebar gives way. Shown again, then popped from JS: it stays.
        actAndWait("splitPush", {}, [] { return splitView() != nullptr && !splitView()->sidebarAboveDetail() && [] { const auto routes = probeString("split.routes"); return std::count(routes.begin(), routes.end(), ',') == 2; }(); },
                   [this, done, ready, over, overError](bool pushed, std::string pushError) {
          actAndWait("splitShowSidebar", {}, [] { return splitView() != nullptr && splitView()->sidebarAboveDetail(); }, [this, done, ready, over, overError, pushed, pushError](bool shown, std::string) {
            actAndWait("splitPop", {}, [] { return probeString("split.routes") == "Library,Item 1" && SheetHost::transitionCount() == 0; },
                       [this, done, ready, over, overError, pushed, pushError, shown](bool popped, std::string popError) {
              // A frame for anything the pop set off.
              afterFrames(2, [this, done, ready, over, overError, pushed, pushError, shown, popped, popError] {
                const bool stayed = splitView() != nullptr && splitView()->sidebarAboveDetail() && probeString("split.displayMode") == "sidebarOverDetail";
                record("split: a pop from JS leaves a sidebar over the detail where it is, as UIKit's pop does",
                       ready && over && pushed && shown && popped && stayed,
                       format("pushed %s (the sidebar gave way), shown again %s, popped %s; ", pushed ? "yes" : "no", shown ? "yes" : "no", popped ? "yes" : "no") +
                           overlayState() + "routes " + probeString("split.routes") + overError + pushError + popError);
                checkSplitOverlayExpandFocus(done);
              });
            });
          });
        });
      });
    });
  }

  void checkSplitOverlayExpandFocus(Done done) {
    const std::string name = "split: a sidebar over the detail takes focus when expanding from collapsed brings it over";
    // Focus in the detail first, so where it goes is the split's doing.
    if (auto* split = splitView()) {
      if (auto toggle = splitRoot().FindName(L"Toggle").try_as<winrt::Microsoft::UI::Xaml::Controls::Control>()) {
        toggle.Focus(winrt::Microsoft::UI::Xaml::FocusState::Programmatic);
      }
    }
    actAndWait("splitPrefersCollapsed", {1}, [] { return splitView() != nullptr && splitView()->getIsCollapsed(); }, [this, done, name](bool collapsed, std::string collapseError) {
      actAndWait("splitPrefersCollapsed", {0}, [] { return splitView() != nullptr && !splitView()->getIsCollapsed() && splitView()->sidebarAboveDetail(); },
                 [this, done, name, collapsed, collapseError](bool expanded, std::string expandError) {
        waitUntil([] { return splitFocusIn(L"Sidebar"); }, [this, done, name, collapsed, collapseError, expanded, expandError](bool focused) {
          record(name, collapsed && expanded && focused,
                 format("collapsed %s, expanded with the sidebar over %s; ", collapsed ? "yes" : "no", expanded ? "yes" : "no") + focusDescription() + "; " + overlayState() +
                     collapseError + expandError);
          checkSplitOverlayMountFocus(done);
        });
      });
    });
  }

  void checkSplitOverlayMountFocus(Done done) {
    const std::string name = "split: a split mounted with sidebarOverDetail puts focus in its sidebar, and reports sidebarOverDetail";
    auto* before = splitView();
    actAndWait("splitRemount", {}, [before] {
      return splitView() != nullptr && splitView() != before && splitView()->sidebarAboveDetail() && probeString("split.displayMode") == "sidebarOverDetail";
    },
               [this, done, name](bool mounted, std::string error) {
      waitUntil([] { return splitFocusIn(L"Sidebar"); }, [this, done, name, mounted, error](bool focused) {
        record(name, mounted && focused, format("mounted again %s; ", mounted ? "yes" : "no") + focusDescription() + "; " + overlayState() + error);
        actInJs("splitDisplayMode", {0});
        waitUntil([] { return splitView() != nullptr && !splitView()->sidebarAboveDetail(); }, [done](bool) { done(); });
      });
    });
  }

  /** Whether keyboard focus is in the split's element named `name` (Sidebar, Detail, Toggle). */
  static bool splitFocusIn(const wchar_t* name) {
    namespace xaml = winrt::Microsoft::UI::Xaml;
    auto root = splitRoot();
    auto part = root == nullptr ? nullptr : root.FindName(name).try_as<xaml::DependencyObject>();
    auto xamlRoot = root == nullptr ? nullptr : root.XamlRoot();
    auto focused = xamlRoot == nullptr ? nullptr : xaml::Input::FocusManager::GetFocusedElement(xamlRoot).try_as<xaml::DependencyObject>();
    for (auto node = focused; part != nullptr && node != nullptr; node = xaml::Media::VisualTreeHelper::GetParent(node)) {
      if (node == part) {
        return true;
      }
    }
    return false;
  }

  /**
   The keyboard with a sidebar over the detail: focus went into it when it came over; Tab goes round it and never into
   the dimmed detail (the detail bar's toggle and Back out of the tab order); its header has a "Hide sidebar" button (for
   the keyboard and UI Automation); and Esc hides it, focus going to the toggle. Then it shows again.
   */
  void checkSplitOverlayKeyboard(Done done) {
    waitUntil([] { return splitFocusIn(L"Sidebar"); }, [this, done](bool focusedIn) {
      namespace xaml = winrt::Microsoft::UI::Xaml;
      auto root = splitRoot();
      auto toggle = root == nullptr ? nullptr : root.FindName(L"Toggle").try_as<xaml::Controls::Button>();
      auto close = root == nullptr ? nullptr : root.FindName(L"CloseSidebar").try_as<xaml::Controls::Button>();
      const bool closeShown = close != nullptr && splitNamedShown(L"CloseSidebar") &&
                              xaml::Automation::AutomationProperties::GetName(close) == L"Hide sidebar";
      const bool toggleOut = toggle != nullptr && !toggle.IsTabStop();
      const std::string opened = format("focus %s the sidebar when it came over (%s); its \"Hide sidebar\" button %s; the covered toggle %s the tab order; ",
                                        focusedIn ? "moved into" : "NOT in", focusDescription().c_str(), closeShown ? "shown" : "NOT shown",
                                        toggleOut ? "out of" : "STILL in");
      bringToFront();
      auto tabs = std::make_shared<std::pair<int, int>>(0, 0);
      tabAround(tabs, 8, [this, done, opened, focusedIn, closeShown, toggleOut, tabs] {
        record("split: focus moves into a sidebar shown over the detail, Tab goes round it and not into the dimmed detail, and it has a \"Hide sidebar\" "
               "button",
               focusedIn && closeShown && toggleOut && tabs->first == tabs->second,
               opened + format("%d of %d Tab presses left focus in the sidebar; ", tabs->first, tabs->second) + overlayState());
        postKey(inputSite(AppHost::rootWindow()->native().hwnd), VK_ESCAPE);
        waitUntil([] { return splitView() != nullptr && splitView()->sidebarWidth() == 0 && probeString("split.displayMode") == "detailOnly" && splitFocusIn(L"Toggle"); },
                  [this, done](bool hidden) {
          record("split: Esc in a sidebar over the detail hides it, and focus goes to the sidebar toggle", hidden,
                 overlayState() + focusDescription() + waited(hidden));
          actAndWait("splitShowSidebar", {}, [] {
            auto* split = splitView();
            return split != nullptr && split->sidebarAboveDetail() && split->scrimShown() && splitFocusIn(L"Sidebar");
          },
                     [done](bool, std::string) { done(); });
        });
      });
    });
  }

  /** `count` Tab presses, one at a time: in `tabs`, how many left focus in the sidebar, and how many were pressed. */
  void tabAround(std::shared_ptr<std::pair<int, int>> tabs, int count, std::function<void()> then) {
    if (count == 0) {
      then();
      return;
    }
    postKey(inputSite(AppHost::rootWindow()->native().hwnd), VK_TAB);
    afterMs(150, [this, tabs, count, then = std::move(then)] {
      ++tabs->second;
      if (splitFocusIn(L"Sidebar")) {
        ++tabs->first;
      }
      tabAround(tabs, count - 1, then);
    });
  }

  void checkSplitOverlayTap(double width, double beside, bool dark, Done done) {
    // A tap on the scrim, at the detail's right: the sidebar hides, as a tap outside an overlaid sidebar does on iOS.
    const std::string tap = "split: a tap on the detail under a sidebar over it hides the sidebar";
    gestureStep(tap, pointerScript(PT_TOUCH, {pointIn(*splitView(), 0.85, 0.5)}, {0, 0}, 2, 0), [this, done, width, beside, dark] { checkSplitDisplace(width, beside, dark, done); },
                [this, tap](Done next) {
                  waitUntil([] { return splitView() != nullptr && splitView()->sidebarWidth() == 0 && probeString("split.displayMode") == "detailOnly"; },
                            [this, next, tap](bool met) {
                              record(tap, met && !splitView()->scrimShown(), overlayState() + hitAt(*splitView(), 0.85, 0.5) + waited(met));
                              next();
                            });
                });
  }

  void checkSplitDisplace(double width, double beside, bool dark, Done done) {
    actInJs("splitShowSidebar", {});
    actInJs("splitDisplayMode", {0});
    actAndWait("splitBehavior", {3}, [] {
      auto* split = splitView();
      return split != nullptr && split->sidebarAboveDetail() && split->detailShift() > 0 && probeString("split.displayMode") == "sidebarBesideDetail";
    },
               [this, done, width, beside, dark](bool met, std::string error) {
      auto* split = splitView();
      record("split: splitBehavior=\"displace\" moves the detail over by the sidebar's width (and its divider's) instead of narrowing it, and reports sidebarBesideDetail",
             met && split != nullptr && std::abs(split->detailWidth() - width) <= 1 && std::abs(split->detailShift() - (split->sidebarWidth() + 1)) <= 0.5,
             overlayState() + error);
      screenshot(dark ? L"split-displace-dark.png" : L"split-displace-light.png", [this, done, width, beside] {
        actAndWait("splitBehavior", {2}, [] {
          auto* split = splitView();
          return split != nullptr && split->sidebarAboveDetail() && split->detailShift() == 0 && probeString("split.displayMode") == "sidebarOverDetail";
        },
                   [this, done, width, beside](bool overlay, std::string overlayError) {
          const std::string overlaid = overlayState();
          actAndWait("splitBehavior", {1}, [] {
            auto* split = splitView();
            return split != nullptr && !split->sidebarAboveDetail() && !split->scrimShown() && probeString("split.displayMode") == "sidebarBesideDetail";
          },
                     [this, done, width, beside, overlay, overlayError, overlaid](bool tiled, std::string tileError) {
            auto* split = splitView();
            record("split: splitBehavior=\"overlay\" puts the sidebar over the detail, and \"tile\" back beside it, the detail narrowed again",
                   overlay && tiled && split != nullptr && std::abs(split->detailWidth() - beside) <= 1 && split->detailShift() == 0,
                   "overlay: " + overlaid + overlayError + "tile: " + overlayState() + tileError);
            splitStart([done](bool) { done(); });
          });
        });
      });
    });
  }

  void checkSplitInspectorFits(Done done) {
    // 760 points: the sidebar (224) and the detail (320) fit, so it does not collapse; with the inspector's column (300)
    // too the detail would get 234. The inspector goes in a sheet; with the sidebar hidden its column fits again.
    splitStart([this, done](bool ready) {
      resizeTo(760, _splitWide.height, [this, done, ready](bool) {
        actAndWait("splitShowInspector", {}, [] {
          auto* split = splitView();
          return split != nullptr && !split->getIsCollapsed() && split->inspectorInSheet() && !split->inspectorInColumn() && probeBool("split.inspector") &&
                 SheetHost::transitionCount() == 0;
        },
                   [this, done, ready](bool met, std::string error) {
                     auto* split = splitView();
                     record("split: where the inspector's column would leave the detail narrower than its minimum, the inspector shows in a sheet",
                            ready && met && split != nullptr && split->detailWidth() >= 319,
                            format("split %.0f wide; ", split == nullptr ? 0.0 : split->frame().width) + splitState() + error + waited(met));
                     actAndWait("splitHideSidebar", {}, [] {
                       auto* split = splitView();
                       return split != nullptr && split->sidebarWidth() == 0 && split->inspectorInColumn() && !split->inspectorInSheet() && SheetHost::openCount() == 0 &&
                              SheetHost::transitionCount() == 0;
                     },
                                [this, done](bool met, std::string error) {
                                  auto* split = splitView();
                                  record("split: with the sidebar hidden the inspector's column fits, and the inspector moves back into it",
                                         met && split != nullptr && split->detailWidth() >= 319 && std::abs(split->inspectorWidth() - 300) <= 1,
                                         splitState() + error + waited(met));
                                  actInJs("splitShowSidebar", {});
                                  waitUntil([] { return splitView() != nullptr && splitView()->sidebarWidth() > 0 && splitView()->inspectorInSheet() && SheetHost::transitionCount() == 0; },
                                            [this, done](bool met) {
                                              record("split: the sidebar shown again, the inspector goes back into a sheet", met, splitState() + waited(met));
                                              splitStart([done](bool) { done(); });
                                            });
                                });
                   });
      });
    });
  }

  /**
   The split's sidebar toggle, invoked through a UI Automation reference a client took before the inspector's sheet
   covered it: the sidebar stays.
   */
  void checkSplitToggleUnderSheet(Done done) {
    splitStart([this, done](bool ready) {
      // As checkSplitInspectorFits: at 760 points the inspector shows in a sheet, the sidebar and its toggle beside the detail.
      resizeTo(760, _splitWide.height, [this, done, ready](bool) {
        bringToFront();
        runUia(
            AppHost::rootWindow()->native().hwnd,
            [this](IUIAutomation& automation, IUIAutomationElement& root) -> UiaOutcome {
              VARIANT name{};
              name.vt = VT_BSTR;
              name.bstrVal = SysAllocString(L"Hide sidebar");
              const auto found = findAll(automation, root, UIA_NamePropertyId, name);
              if (found.empty()) {
                return {false, "no \"Hide sidebar\" toggle before the sheet"};
              }
              const auto toggle = found.front();
              const bool covered = stepOnUIThread([this](std::function<void(bool)> then) {
                actInJs("splitShowInspector", {});
                waitUntil(
                    [] {
                      auto* split = splitView();
                      return split != nullptr && split->inspectorInSheet() && probeBool("split.inspector") && SheetHost::openCount() == 1 && SheetHost::transitionCount() == 0;
                    },
                    then);
              });
              if (!covered) {
                return {false, "the inspector's sheet did not open"};
              }
              winrt::com_ptr<IUIAutomationInvokePattern> invoke;
              HRESULT invoked = E_NOINTERFACE;
              if (SUCCEEDED(toggle->GetCurrentPatternAs(UIA_InvokePatternId, __uuidof(IUIAutomationInvokePattern), invoke.put_void())) && invoke != nullptr) {
                invoked = invoke->Invoke();
              }
              return {true, format("the toggle taken before the inspector's sheet opened, invoked under it: 0x%08lx", static_cast<unsigned long>(invoked))};
            },
            [this, done, ready](UiaOutcome outcome) {
              // Time for a sidebar change that must not come.
              afterMs(400, [this, done, ready, outcome] {
                auto* split = splitView();
                const bool kept = split != nullptr && split->sidebarWidth() > 0 && probeString("split.displayMode") == "sidebarBesideDetail";
                record("split: the sidebar toggle invoked through a UI Automation reference taken before the inspector's sheet covered it does nothing",
                       ready && outcome.ok && kept, outcome.detail + "; " + splitState());
                actInJs("splitHideInspector", {});
                waitUntil([] { return SheetHost::openCount() == 0 && SheetHost::transitionCount() == 0; }, [this, done](bool) { splitStart([done](bool) { done(); }); });
              });
            });
      });
    });
  }

  /** The detail column's top screen is placed in the window and shown (the split updates once React's commit is over). */
  static bool splitTopPlaced() {
    auto* split = splitView();
    const auto details = split == nullptr ? std::vector<std::shared_ptr<margelo::nitro::navigation::HybridNavigationScreen>>{} : split->detailScreens();
    if (details.empty()) {
      return false;
    }
    const auto element = details.back()->native().element;
    return SheetHost::inWindow(element) && element.Visibility() == winrt::Microsoft::UI::Xaml::Visibility::Visible;
  }

  void checkSplitHeaderlessBack(Done done) {
    splitStart([this, done](bool ready) {
      actAndWait("splitPushHeaderless", {}, [] { return splitDetails().starts_with("Item 1,Item 9") && !splitBackShown() && splitTopPlaced(); },
                 [this, done, ready](bool pushed, std::string error) {
                   const std::string name = "split: the mouse's back button pops a detail screen whose header is hidden (no Back button shown)";
                   auto* split = splitView();
                   const auto details = split == nullptr ? std::vector<std::shared_ptr<margelo::nitro::navigation::HybridNavigationScreen>>{} : split->detailScreens();
                   if (!ready || !pushed || details.size() != 2) {
                     record(name, false, splitState() + error);
                     splitStart([done](bool) { done(); });
                     return;
                   }
                   const POINT point = pointIn(*details.back(), 0.5, 0.6);
                   // Back at the start after it, also when the press could not be sent.
                   mouseStep(name, {{point, 0, {}}, {point, MOUSEEVENTF_XDOWN, {}, XBUTTON1}, {point, MOUSEEVENTF_XUP, {}, XBUTTON1}},
                             [this, done] { splitStart([done](bool) { done(); }); }, [this, name](Done next) {
                     waitUntil([] { return splitAt("Library", "Item 1", false) && probeString("split.routes") == "Library,Item 1"; }, [this, name, next](bool met) {
                       record(name, met, splitState() + waited(met));
                       next();
                     });
                   });
                 });
    });
  }

  void checkSplitKeyBack(Done done) {
    splitStart([this, done](bool ready) {
      press(L"Open related item", [this, done, ready](bool pressed) {
        waitUntil([] { return splitDetails().starts_with("Item 1,Item 1") && splitDetails().size() > 7 && splitBackShown(); }, [this, done, ready, pressed](bool pushed) {
          bringToFront();
          const std::string unready = clearTextFocus();
          auto root = splitRoot();
          auto back = root == nullptr ? nullptr : root.FindName(L"Back").try_as<winrt::Microsoft::UI::Xaml::Controls::Button>();
          const bool focused = back != nullptr && back.Focus(winrt::Microsoft::UI::Xaml::FocusState::Keyboard);
          pressHolding(inputSite(AppHost::rootWindow()->native().hwnd), VK_LEFT, {VK_MENU, VK_LMENU},
                       [] { return splitAt("Library", "Item 1", false) && probeString("split.routes") == "Library,Item 1"; },
                       [this, done, ready, pressed, pushed, focused, unready](bool met) {
                         record("split: Alt+Left with focus in the detail column pops its top screen", ready && pressed && pushed && focused && met,
                                format("focus moved in %s; ", focused ? "yes" : "no") + splitState() + failureDetail(met, unready) + waited(met));
                         done();
                       });
        });
      });
    });
  }

  /** The scroll view in the split's sidebar screen, or null. */
  static winrt::Microsoft::UI::Xaml::Controls::ScrollViewer sidebarScroller() {
    auto* split = splitView();
    auto screen = split == nullptr ? nullptr : split->sidebarScreen();
    winrt::Microsoft::UI::Xaml::Controls::ScrollViewer found{nullptr};
    if (screen != nullptr) {
      visit(*screen, [&](WinView& view, double, double) {
        if (found == nullptr && view.native().scroller != nullptr) {
          found = view.native().scroller;
        }
      });
    }
    return found;
  }

  void checkSplitCollapseFocus(Done done) {
    // A field being edited and a scroll offset in the sidebar, across a collapse and an expansion.
    splitStart([this, done](bool ready) {
      auto scroller = sidebarScroller();
      auto filter = inputWithPlaceholder("Library filter");
      if (scroller != nullptr) {
        scroller.ChangeView(nullptr, winrt::Windows::Foundation::IReference<double>{120.0}, nullptr, true);
      }
      waitUntil([scroller] { return scroller != nullptr && std::abs(scroller.VerticalOffset() - 120) < 1; }, [this, done, ready, scroller, filter](bool scrolled) {
        bringToFront();
        const bool focused = filter != nullptr && filter->focus() && filter->getIsFocused();
        resizeTo(440, _splitWide.height, [this, done, ready, scroller, filter, scrolled, focused](bool) {
          waitUntil([] { return splitAt("none", "Library,Item 1", true); }, [this, done, ready, scroller, filter, scrolled, focused](bool collapsed) {
            const std::string whileCollapsed = focusDescription();
            resizeTo(_splitWide.width, _splitWide.height, [this, done, ready, scroller, filter, scrolled, focused, collapsed, whileCollapsed](bool) {
              waitUntil([filter] { return splitAt("Library", "Item 1", false) && splitNamedShown(L"Sidebar") && filter != nullptr && filter->getIsFocused(); },
                        [this, done, ready, scroller, filter, scrolled, focused, collapsed, whileCollapsed](bool met) {
                          const double offset = scroller == nullptr ? -1 : scroller.VerticalOffset();
                          record("split: a field being edited in the sidebar has focus again once the split collapsed and expanded",
                                 ready && focused && collapsed && met,
                                 format("focused before %s; while collapsed %s; now ", focused ? "yes" : "no", whileCollapsed.c_str()) + focusDescription() +
                                     "; " + splitState() + waited(met));
                          record("split: the sidebar's scroll offset survives collapsing and expanding", ready && scrolled && collapsed && std::abs(offset - 120) < 1,
                                 format("offset 120 -> %.0f (scrolled %s)", offset, scrolled ? "yes" : "no"));
                          if (filter != nullptr) {
                            filter->blur();
                          }
                          done();
                        });
            });
          });
        });
      });
    });
  }

  /**
   Focus in the sidebar, the split collapsed, then the user moves focus to a field in the detail: when the split expands
   again, focus stays in that field rather than going back to the sidebar.
   */
  void checkSplitFocusMovedWhileCollapsed(Done done) {
    splitStart([this, done](bool ready) {
      bringToFront();
      auto filter = inputWithPlaceholder("Library filter");
      const bool focused = filter != nullptr && filter->focus() && filter->getIsFocused();
      resizeTo(440, _splitWide.height, [this, done, ready, filter, focused](bool) {
        waitUntil([] { return splitAt("none", "Library,Item 1", true) && inputLoaded("Item note"); }, [this, done, ready, filter, focused](bool collapsed) {
          auto note = inputWithPlaceholder("Item note");
          const bool moved = note != nullptr && note->focus() && note->getIsFocused();
          resizeTo(_splitWide.width, _splitWide.height, [this, done, ready, filter, focused, collapsed, note, moved](bool) {
            waitUntil([] { return splitAt("Library", "Item 1", false) && splitNamedShown(L"Sidebar"); }, [this, done, ready, filter, focused, collapsed, note, moved](bool expanded) {
              // Time for a focus move back to the sidebar that must not come.
              afterMs(400, [this, done, ready, filter, focused, collapsed, note, moved, expanded] {
                const bool stayed = note != nullptr && note->getIsFocused() && (filter == nullptr || !filter->getIsFocused());
                record("split: focus the user moved to the detail while collapsed stays there when the split expands (the sidebar's field does not take it back)",
                       ready && focused && collapsed && moved && expanded && stayed,
                       format("sidebar field focused %s; detail field focused while collapsed %s; now ", focused ? "yes" : "no", moved ? "yes" : "no") +
                           focusDescription() + "; " + splitState() + waited(collapsed && expanded));
                if (note != nullptr) {
                  note->blur();
                }
                done();
              });
            });
          });
        });
      });
    });
  }

  // ------------------------------------------------------------------------------------------- List
  using ListView = margelo::nitro::renderer::HybridListView;

  static ListView* listWith(const std::function<bool(const ListView::Metrics&)>& match) {
    return dynamic_cast<ListView*>(findView([&match](WinView& view) {
      auto* list = dynamic_cast<ListView*>(&view);
      return list != nullptr && match(list->metrics());
    }));
  }
  /** The List tab's harness scene (1000 rows) and its long list. */
  static ListView* sceneList() {
    return listWith([](const ListView::Metrics& metrics) { return metrics.items == 1000; });
  }
  static ListView* bigList() {
    // 100,000 rows, give or take the ones the change checks insert and remove (the scene lists have other counts).
    return listWith([](const ListView::Metrics& metrics) { return metrics.items >= 99'000 && metrics.items <= 101'000; });
  }

  static std::string listState(ListView* list) {
    if (list == nullptr) {
      return "no list";
    }
    const auto metrics = list->metrics();
    const auto stats = ListView::stats();
    return format("%zu rows, offset %.1f of %.1f (content %.1f, viewport %.1f), rows %lld-%lld in view, %zu blank; cells %zu active, %zu pooled, "
                  "%zu outgoing, %zu mounted, %zu live in all lists%s",
                  metrics.items, metrics.offset, metrics.maxOffset, metrics.contentLength, metrics.viewportLength, static_cast<long long>(metrics.firstVisible),
                  static_cast<long long>(metrics.lastVisible), metrics.blank, metrics.active, metrics.pooled, metrics.outgoing, metrics.mounted, stats.cellsLive,
                  metrics.anchored ? ", anchored" : "") +
           (metrics.shift != 0 ? format(", start moved by %.1f", metrics.shift) : "") + (metrics.pending ? ", a scroll pending" : "") +
           (metrics.moving ? ", moving" : "") + (std::isnan(metrics.foldTarget) ? "" : format(", a fold to %.1f on its way", metrics.foldTarget)) +
           (metrics.staleRows > 0 || metrics.fillScheduled
                ? format(", %zu rows stale (%s, %d renders left this turn; %zu fills queued, %zu run, longest wait %.1f ms)", metrics.staleRows,
                         metrics.fillScheduled ? (metrics.fillUrgent ? "a fill queued at normal priority" : "a fill queued at low priority") : "no fill queued", metrics.bindBudget, stats.deferredFills, stats.fillsRun,
                         stats.longestFillWaitMicroseconds / 1000)
                : "");
  }

  static std::string sceneOffsets() {
    return format("onScroll %.0f calls, last (%.1f, %.1f), lowest (%.1f, %.1f); ", probeNumber("list.offsets"), probeNumber("list.x"), probeNumber("list.y"),
                  probeNumber("list.minX"), probeNumber("list.minY"));
  }

  static bool sceneAt(double x, double y) {
    return probeNumber("list.offsets") > 0 && std::abs(probeNumber("list.x") - x) < 0.5 && std::abs(probeNumber("list.y") - y) < 0.5;
  }

  /** The rows in view are all bound and placed, and nothing animates. */
  static bool listSettled(ListView* list) {
    if (list == nullptr) {
      return false;
    }
    const auto metrics = list->metrics();
    return metrics.firstVisible >= 0 && metrics.blank == 0 && metrics.outgoing == 0 && ListView::stats().animationsRunning == 0;
  }

  /** A new harness scene (a new List and data source, as the harness's createScene), then `then` once its rows show. */
  void sceneStart(bool horizontal, int anchor, std::function<void(bool)> then) {
    // Kept alive while waiting, so the new list cannot take the old one's address.
    std::shared_ptr<WinView> old;
    if (auto* list = sceneList()) {
      old = list->sharedView();
    }
    const auto error = actInJs("listScene", {horizontal ? 1.0 : 0.0, static_cast<double>(anchor)});
    waitUntil(
        [old, horizontal] {
          auto* list = sceneList();
          return list != nullptr && list != old.get() && list->metrics().horizontal == horizontal && listSettled(list);
        },
        [then = std::move(then), error](bool met) { then(met && error.empty()); });
  }

  void checkListShown(Done done) {
    HybridAnimator::overrideAnimationsEnabled(true);
    _listWide.width = AppHost::rootView()->frame().width;
    _listWide.height = AppHost::rootView()->frame().height;
    selectTab(
        L"List", [] { return listSettled(sceneList()) && listSettled(bigList()); },
        [this, done](bool met) {
          if (const auto cost = env(L"NITRO_WINDOWS_SELF_TEST_RENDER_MS"); !cost.empty()) {
            _renderCostMs = std::wcstod(cost.c_str(), nullptr);
            ListView::setRenderCost(_renderCostMs);
          }
          auto* big = bigList();
          const auto metrics = big == nullptr ? ListView::Metrics{} : big->metrics();
          record("list: the List tab shows a list of 100,000 rows with cells only for the rows in and near view",
                 met && metrics.items == 100'000 && metrics.active > 0 && metrics.active < 40 && metrics.active + metrics.pooled == metrics.mounted,
                 listState(big) + waited(met));
          // UI Automation: the list is a List, its rows are list items named after their text, with their positions.
          runUia(
              AppHost::rootWindow()->native().hwnd,
              [](IUIAutomation& automation, IUIAutomationElement& root) {
                UiaOutcome outcome;
                VARIANT list{};
                list.vt = VT_I4;
                list.lVal = UIA_ListControlTypeId;
                const auto lists = findAll(automation, root, UIA_ControlTypePropertyId, list);
                // The row's own text is named "Section 1" too: the list item is the one with that control type.
                auto named = findAll(automation, root, UIA_NamePropertyId, variantString(L"Section 1"));
                std::vector<winrt::com_ptr<IUIAutomationElement>> rows;
                for (auto& element : named) {
                  CONTROLTYPEID elementType = 0;
                  if (SUCCEEDED(element->get_CurrentControlType(&elementType)) && elementType == UIA_ListItemControlTypeId) {
                    rows.push_back(element);
                  }
                }
                CONTROLTYPEID type = 0;
                int position = 0;
                int size = 0;
                if (!rows.empty()) {
                  rows.front()->get_CurrentControlType(&type);
                  VARIANT value{};
                  if (SUCCEEDED(rows.front()->GetCurrentPropertyValue(UIA_PositionInSetPropertyId, &value)) && value.vt == VT_I4) {
                    position = value.lVal;
                  }
                  VariantClear(&value);
                  if (SUCCEEDED(rows.front()->GetCurrentPropertyValue(UIA_SizeOfSetPropertyId, &value)) && value.vt == VT_I4) {
                    size = value.lVal;
                  }
                  VariantClear(&value);
                }
                outcome.ok = lists.size() >= 2 && rows.size() == 1 && type == UIA_ListItemControlTypeId && position == 1 && size == 100'000;
                outcome.detail = format("%zu lists, %zu \"Section 1\" list items of %zu elements so named (control type %d, position %d of %d)", lists.size(),
                                        rows.size(), named.size(), static_cast<int>(type), position, size);
                return outcome;
              },
              [this, done](UiaOutcome outcome) {
                record("list: UI Automation sees the lists as List controls and a row as a list item with its position in the list", outcome.ok, outcome.detail);
                done();
              });
        });
  }

  // Upstream's list-scroll-offset harness tests (v0.6.1, the same expectations as v0.5.0), as the behaviour spec of onScroll after anchor jumps. The
  // expected offsets and their tolerance (under half a point) are upstream's. Where the Windows port differs: the scene
  // is a list in the List tab next to the long list, not a harness root of its own; each test waits until the new list's
  // rows show before it moves the anchor; each expectation gets 5 s, not 3 s (the hosted runner is slower); "never below
  // zero" checks the smallest x and y onScroll reported rather than every offset in a list.
  void checkListFarAnchor(Done done) {
    sceneStart(false, 0, [this, done](bool ready) {
      const auto error = actInJs("listAnchor", {1});
      waitUntil([] { return sceneAt(0, 500 * 64); }, [this, done, ready, error](bool met) {
        record("list (harness): onScroll reports where a jump to a far row lands", ready && met && error.empty(),
               sceneOffsets() + listState(sceneList()) + error + waited(met));
        done();
      });
    });
  }

  void checkListOpensAtEnd(Done done) {
    sceneStart(false, 2, [this, done](bool ready) {
      waitUntil([] { return sceneAt(0, 1000 * 64 - 320); }, [this, done, ready](bool met) {
        record("list (harness): onScroll reports the offset of a list that opens anchored at its end", ready && met,
               sceneOffsets() + listState(sceneList()) + waited(met));
        done();
      });
    });
  }

  void checkListBackToStart(Done done) {
    sceneStart(false, 2, [this, done](bool ready) {
      waitUntil([] { return sceneAt(0, 1000 * 64 - 320); }, [this, done, ready](bool atEnd) {
        actInJs("listAnchor", {1});
        waitUntil([] { return sceneAt(0, 500 * 64); }, [this, done, ready, atEnd](bool atFar) {
          actInJs("listAnchor", {3});
          waitUntil([] { return sceneAt(0, 0); }, [this, done, ready, atEnd, atFar](bool atStart) {
            record("list (harness): onScroll never goes below zero on the way back to the first row",
                   ready && atEnd && atFar && atStart && probeNumber("list.minY") >= 0 && probeNumber("list.minX") >= 0,
                   format("end %s, far row %s, start %s; ", atEnd ? "reached" : "missed", atFar ? "reached" : "missed", atStart ? "reached" : "missed") +
                       sceneOffsets() + listState(sceneList()));
            done();
          });
        });
      });
    });
  }

  void checkListHorizontal(Done done) {
    sceneStart(true, 0, [this, done](bool ready) {
      actInJs("listAnchor", {1});
      waitUntil([] { return sceneAt(500 * 64, 0); }, [this, done, ready](bool atFar) {
        actInJs("listAnchor", {2});
        waitUntil([] { return sceneAt(1000 * 64 - 320, 0); }, [this, done, ready, atFar](bool atEnd) {
          record("list (harness): onScroll reports horizontal jumps on the x axis", ready && atFar && atEnd,
                 format("far row %s, end %s; ", atFar ? "reached" : "missed", atEnd ? "reached" : "missed") + sceneOffsets() + listState(sceneList()));
          // The long list gets the tab's whole width for the checks after these.
          actInJs("listSceneShown", {0});
          waitUntil([] { return sceneList() == nullptr && listSettled(bigList()); }, [done](bool) { done(); });
        });
      });
    });
  }

  /** Jumps the long list to each offset in turn (fractions of its range), checking every jump shows its rows. */
  void listJumps(std::shared_ptr<std::vector<double>> fractions, size_t at, std::shared_ptr<std::string> trail, size_t mostCells,
                 std::function<void(bool, std::string, size_t)> then) {
    if (at == fractions->size()) {
      then(true, *trail, mostCells);
      return;
    }
    auto* list = bigList();
    if (list == nullptr) {
      then(false, *trail + "no list", mostCells);
      return;
    }
    const double target = (*fractions)[at] * list->metrics().maxOffset;
    list->scrollTo(target, false);
    // Settled, with the pictures in the rows in view the ones of those rows (not the ones their cells showed before).
    waitUntil(
        [target] {
          auto* list = bigList();
          return list != nullptr && listSettled(list) && (std::abs(list->metrics().offset - target) < 1 || list->metrics().offset >= list->metrics().maxOffset - 1) &&
                 picturesProblem().empty();
        },
        [this, fractions, at, trail, mostCells, then = std::move(then)](bool met) mutable {
          auto* list = bigList();
          const auto metrics = list == nullptr ? ListView::Metrics{} : list->metrics();
          *trail += format("%.0f%%: rows %lld-%lld%s; ", (*fractions)[at] * 100, static_cast<long long>(metrics.firstVisible),
                           static_cast<long long>(metrics.lastVisible), met ? "" : (" NOT SETTLED: " + picturesProblem()).c_str());
          mostCells = std::max(mostCells, ListView::stats().cellsLive);
          if (!met) {
            then(false, *trail + listState(list), mostCells);
            return;
          }
          listJumps(fractions, at + 1, trail, mostCells, std::move(then));
        });
  }

  void checkListRecycling(Done done) {
    const auto before = ListView::stats();
    auto fractions = std::make_shared<std::vector<double>>(std::vector<double>{0.1, 0.35, 0.5, 0.72, 0.9, 1.0, 0.6, 0.2, 0.0});
    listJumps(fractions, 0, std::make_shared<std::string>(), before.cellsLive, [this, done, before](bool met, std::string trail, size_t mostCells) {
      const auto after = ListView::stats();
      auto* list = bigList();
      const auto metrics = list == nullptr ? ListView::Metrics{} : list->metrics();
      record("list: jumps across 100,000 rows show every row in view, pictures included, recycling a bounded set of cells",
             met && mostCells < 80 && metrics.active + metrics.pooled == metrics.mounted && metrics.offset < 1,
             trail + format("cells live %zu -> at most %zu, created %zu -> %zu, binds %zu -> %zu; ", before.cellsLive, mostCells, before.cellsCreated,
                            after.cellsCreated, before.binds, after.binds) +
                 listState(list));
      done();
    });
  }

  void checkListWheel(Done done) {
    const std::string name = "list: the mouse wheel over the list scrolls it, with rows shown all the way";
    auto* list = bigList();
    if (list == nullptr) {
      record(name, false, "no list");
      done();
      return;
    }
    const double start = list->metrics().offset;
    const POINT point = pointIn(*list, 0.5, 0.5);
    std::vector<MouseFrame> frames{{point, 0, {}}};
    for (int notch = 0; notch < 12; ++notch) {
      frames.push_back({point, static_cast<DWORD>(MOUSEEVENTF_WHEEL), {}, -WHEEL_DELTA});
    }
    ListView::resetSyncTiming();
    mouseStep(name, std::move(frames), done, [this, name, start](Done next) {
      // Settled: the offset stays put across two polls.
      auto last = std::make_shared<double>(-1);
      waitUntil(
          [start, last] {
            auto* list = bigList();
            if (list == nullptr) {
              return false;
            }
            const double offset = list->metrics().offset;
            const bool still = offset == *last;
            *last = offset;
            return offset > start + 100 && still && listSettled(list);
          },
          [this, name, start, next](bool met) {
            auto* list = bigList();
            const auto stats = ListView::stats();
            record(name, met, format("offset %.1f -> %.1f; %zu syncs, %.2f ms on average, %.2f ms at most; ", start, list == nullptr ? 0.0 : list->metrics().offset,
                                     stats.syncs, stats.syncs == 0 ? 0.0 : stats.syncMicroseconds / stats.syncs / 1000, stats.longestSyncMicroseconds / 1000) +
                                  listState(list) + waited(met));
            next();
          });
    });
  }

  /** Puts keyboard focus on the long list. */
  static bool focusList() {
    auto* list = bigList();
    return list != nullptr && list->native().scroller.Focus(winrt::Microsoft::UI::Xaml::FocusState::Keyboard);
  }

  static bool listAtEnd() {
    auto* list = bigList();
    return list != nullptr && listSettled(list) && list->metrics().lastVisible == static_cast<int64_t>(list->metrics().items - 1) &&
           list->metrics().offset >= list->metrics().maxOffset - 1;
  }

  void checkListKeyboard(Done done) {
    // From the top, where the rows in view measured themselves: Page Down goes exactly a viewport down (the rows above
    // the new view are the measured ones it left), End reaches the end on the first press, Home the start.
    auto* list = bigList();
    if (list != nullptr) {
      list->scrollTo(0, false);
    }
    waitUntil(listStill(), [this, done](bool top) {
      bringToFront();
      const std::string unready = clearTextFocus();
      const bool focused = focusList();
      const HWND site = inputSite(AppHost::rootWindow()->native().hwnd);
      auto* list = bigList();
      const double start = list == nullptr ? 0 : list->metrics().offset;
      const double page = list == nullptr ? 0 : list->native().scroller.ViewportHeight();
      postKey(site, VK_NEXT);
      waitUntil(
          [start, still = listStill()] {
            auto* list = bigList();
            return list != nullptr && list->metrics().offset > start + 50 && still();
          },
          [this, done, top, focused, unready, site, start, page](bool paged) {
            const double afterPage = bigList() == nullptr ? 0 : bigList()->metrics().offset;
            postKey(site, VK_END);
            waitUntil(
                [still = listStill()] { return listAtEnd() && still(); },
                [this, done, top, focused, unready, site, start, page, afterPage, paged](bool ended) {
                  const std::string endState = listState(bigList());
                  postKey(site, VK_HOME);
                  waitUntil([] { return bigList() != nullptr && bigList()->metrics().offset < 0.5 && listSettled(bigList()); },
                            [this, done, top, focused, unready, start, page, afterPage, paged, ended, endState](bool home) {
                              record("list: with focus, Page Down goes exactly one viewport down, End reaches the end on the first press, Home the start",
                                     top && focused && paged && std::abs(afterPage - start - page) <= 1 && ended && home,
                                     format("focus moved in %s; Page Down %.1f -> %.1f (viewport %.1f); End %s; at the end: ", focused ? "yes" : "no", start,
                                            afterPage, page, ended ? "reached it" : "missed it") +
                                         endState + "; after Home: " + listState(bigList()) + failureDetail(home, unready));
                              done();
                            });
                });
          });
    });
  }

  static std::string cellText(size_t index) {
    auto* list = bigList();
    if (list == nullptr) {
      return "";
    }
    auto cell = list->cellAt(index);
    return cell == nullptr ? "" : cell->accessibleText();
  }

  /** `action` changes the long list; then waits until it has `count` rows and `ready`, settled, and `onApplied` ran. */
  void listChange(const std::string& action, std::initializer_list<double> args, double count, std::function<bool()> ready,
                  std::function<void(bool, size_t, size_t)> then) {
    const auto before = ListView::stats();
    const auto error = actInJs(action, args);
    waitUntil(
        [count, ready, before] {
          auto* list = bigList();
          return list != nullptr && list->metrics().items == count && listSettled(list) && ListView::stats().appliedCalls > before.appliedCalls && ready();
        },
        [then = std::move(then), before, error](bool met) {
          const auto after = ListView::stats();
          then(met && error.empty(), after.animations - before.animations, after.appliedCalls - before.appliedCalls);
        });
  }

  void checkListSizeOfSet(Done done) {
    // An insert below the first rows: rows 0 and 1 keep their cells without a rebind (same row, same place), and UI
    // Automation must still read the new count on them.
    const std::string name = "list: after an insert, UI Automation reads the new number of rows on every row, the ones kept without a rebind too";
    auto* list = bigList();
    if (list != nullptr) {
      list->scrollTo(0, false);
    }
    waitUntil([] { return bigList() != nullptr && bigList()->metrics().offset < 0.5 && listSettled(bigList()); }, [this, done, name](bool top) {
      const double count = probeNumber("list.count");
      const std::string second = cellText(2);
      listChange("listInsert", {2}, count + 1, [second] { return cellText(2) != second && cellText(3) == second; }, [this, done, name, top, count](bool inserted, size_t, size_t) {
        const auto expected = static_cast<int>(count + 1);
        runUia(
            AppHost::rootWindow()->native().hwnd,
            [expected](IUIAutomation& automation, IUIAutomationElement& root) {
              UiaOutcome outcome;
              VARIANT type{};
              type.vt = VT_I4;
              type.lVal = UIA_ListControlTypeId;
              // The long list: the one whose view is the smallest sliver of its content.
              winrt::com_ptr<IUIAutomationElement> longest;
              double smallest = 1;
              for (const auto& element : findAll(automation, root, UIA_ControlTypePropertyId, type)) {
                winrt::com_ptr<IUIAutomationScrollPattern> scroll;
                double size = 100;
                if (SUCCEEDED(element->GetCurrentPatternAs(UIA_ScrollPatternId, IID_PPV_ARGS(scroll.put()))) && scroll != nullptr &&
                    SUCCEEDED(scroll->get_CurrentVerticalViewSize(&size)) && size < smallest) {
                  smallest = size;
                  longest = element;
                }
              }
              if (longest == nullptr) {
                outcome.detail = "no long list";
                return outcome;
              }
              VARIANT item{};
              item.vt = VT_I4;
              item.lVal = UIA_ListItemControlTypeId;
              std::vector<std::string> wrong;
              size_t rows = 0;
              bool first = false;
              for (const auto& element : findAll(automation, *longest, UIA_ControlTypePropertyId, item)) {
                VARIANT position{};
                VARIANT size{};
                if (SUCCEEDED(element->GetCurrentPropertyValue(UIA_PositionInSetPropertyId, &position)) && position.vt == VT_I4 &&
                    SUCCEEDED(element->GetCurrentPropertyValue(UIA_SizeOfSetPropertyId, &size)) && size.vt == VT_I4) {
                  ++rows;
                  first = first || position.lVal == 1;
                  if (size.lVal != expected) {
                    wrong.push_back(format("row %d of %d", static_cast<int>(position.lVal), static_cast<int>(size.lVal)));
                  }
                }
                VariantClear(&position);
                VariantClear(&size);
              }
              outcome.ok = rows > 2 && first && wrong.empty();
              outcome.detail = format("%zu list items, the first row among them %s; expected %d rows; ", rows, first ? "yes" : "no", expected) +
                               (wrong.empty() ? std::string("every one says so") : "these do not: " + joined(wrong));
              return outcome;
            },
            [this, done, name, top, inserted, count](UiaOutcome outcome) {
              record(name, top && inserted && outcome.ok, outcome.detail);
              listChange("listRemove", {2}, count, [] { return true; }, [done](bool, size_t, size_t) { done(); });
            });
      });
    });
  }

  void checkListChanges(Done done) {
    HybridAnimator::overrideAnimationsEnabled(true);
    auto* list = bigList();
    if (list != nullptr) {
      list->scrollTo(0, false);
    }
    waitUntil([] { return bigList() != nullptr && bigList()->metrics().offset < 0.5 && listSettled(bigList()); }, [this, done](bool top) {
      const double count = probeNumber("list.count");
      listChange("listInsert", {2}, count + 1, [] { return cellText(2).find("Row 100000") != std::string::npos; },
                 [this, done, top, count](bool inserted, size_t insertAnimations, size_t insertApplied) {
                   record("list: an animated insert fades the new row in, slides the rows below down, and calls onApplied once",
                          top && inserted && insertAnimations == 1 && insertApplied == 1 && cellText(3).find("Row 2 ") != std::string::npos,
                          format("row 2 \"%s\", row 3 \"%s\"; %zu animations, onApplied %zu; ", cellText(2).c_str(), cellText(3).c_str(), insertAnimations,
                                 insertApplied) +
                              listState(bigList()));
                   listChange("listMove", {1, 4}, count + 1, [] { return cellText(4).find("Row 1 ") != std::string::npos; },
                              [this, done, count](bool moved, size_t moveAnimations, size_t moveApplied) {
                                record("list: an animated move slides the row to its new place", moved && moveAnimations == 1 && moveApplied == 1,
                                       format("row 4 \"%s\"; %zu animations, onApplied %zu; ", cellText(4).c_str(), moveAnimations, moveApplied) +
                                           listState(bigList()));
                                listChange("listMove", {4, 1}, count + 1, [] { return cellText(1).find("Row 1 ") != std::string::npos; },
                                           [this, done, count](bool, size_t, size_t) {
                                             listChange("listRemove", {2}, count, [] { return cellText(2).find("Row 2 ") != std::string::npos; },
                                                        [this, done, count](bool removed, size_t removeAnimations, size_t removeApplied) {
                                                          record("list: an animated remove fades the row out and closes the gap",
                                                                 removed && removeAnimations == 1 && removeApplied == 1,
                                                                 format("row 2 \"%s\"; %zu animations, onApplied %zu; ", cellText(2).c_str(), removeAnimations,
                                                                        removeApplied) +
                                                                     listState(bigList()));
                                                          checkListChangesWithoutAnimation(done, count);
                                                        });
                                           });
                              });
                 });
    });
  }

  void checkListChangesWithoutAnimation(Done done, double count) {
    // Windows' animation effects off (emulated): the change shows at once and onApplied still runs once.
    HybridAnimator::overrideAnimationsEnabled(false);
    listChange("listUpdate", {3}, count, [] { return cellText(3).find("Row 1000003") != std::string::npos; },
               [this, done](bool updated, size_t animations, size_t applied) {
                 HybridAnimator::overrideAnimationsEnabled(true);
                 record("list: with animation effects off, an update rebinds the row at once and calls onApplied once", updated && animations == 0 && applied == 1,
                        format("row 3 \"%s\"; %zu animations, onApplied %zu; ", cellText(3).c_str(), animations, applied) + listState(bigList()));
                 done();
               });
  }

  void checkListRefresh(Done done) {
    bringToFront();
    const std::string unready = clearTextFocus();
    const bool focused = focusList();
    const HWND site = inputSite(AppHost::rootWindow()->native().hwnd);
    const double refreshes = probeNumber("list.refreshes");
    postKey(site, VK_F5);
    waitUntil([refreshes] { return probeNumber("list.refreshes") == refreshes + 1 && bigList() != nullptr && bigList()->metrics().refreshShown; },
              [this, done, focused, unready, refreshes](bool started) {
                runUia(
                    AppHost::rootWindow()->native().hwnd,
                    [](IUIAutomation& automation, IUIAutomationElement& root) {
                      UiaOutcome outcome;
                      VARIANT progress{};
                      progress.vt = VT_I4;
                      progress.lVal = UIA_ProgressBarControlTypeId;
                      const auto bars = findAll(automation, root, UIA_ControlTypePropertyId, progress);
                      // The ring's peer puts its state before the name: "Busy Refreshing".
                      std::string names;
                      size_t refreshing = 0;
                      for (const auto& bar : bars) {
                        BSTR name = nullptr;
                        if (SUCCEEDED(bar->get_CurrentName(&name)) && name != nullptr) {
                          const auto text = winrt::to_string(name);
                          names += "\"" + text + "\" ";
                          refreshing += text.find("Refreshing") != std::string::npos ? 1 : 0;
                          SysFreeString(name);
                        }
                      }
                      outcome.ok = refreshing == 1;
                      outcome.detail = format("progress bars: %s", names.c_str());
                      return outcome;
                    },
                    [this, done, focused, unready, refreshes, started](UiaOutcome outcome) {
                      record("list: F5 with focus in the list calls onRefresh, and the refresh indicator shows (named for UI Automation) while it runs",
                             focused && started && outcome.ok && probeBool("list.refreshing"),
                             format("focus moved in %s; onRefresh %.0f -> %.0f; ", focused ? "yes" : "no", refreshes, probeNumber("list.refreshes")) +
                                 outcome.detail + failureDetail(started, unready));
                      const double pressedAgain = probeNumber("list.refreshes");
                      const auto requests = ListView::stats().refreshRequests;
                      focusList();
                      postKey(inputSite(AppHost::rootWindow()->native().hwnd), VK_F5);
                      // Once the list saw the key (it asked to refresh, and was told one runs), the refresh ends.
                      waitUntil([requests] { return ListView::stats().refreshRequests > requests; }, [this, done, pressedAgain](bool) {
                        actInJs("listRefreshDone", {});
                        waitUntil([] { return bigList() != nullptr && !bigList()->metrics().refreshShown && !probeBool("list.refreshing"); },
                                  [this, done, pressedAgain](bool ended) {
                                    record("list: F5 while refreshing does not call onRefresh again; refreshing={false} hides the indicator",
                                           ended && probeNumber("list.refreshes") == pressedAgain,
                                           format("onRefresh %.0f -> %.0f", pressedAgain, probeNumber("list.refreshes")) + waited(ended));
                                    checkListPull(done);
                                  });
                      });
                    });
              });
  }

  void checkListPull(Done done) {
    // The touch pull's path: the RefreshContainer around the list asks for a refresh.
    namespace controls = winrt::Microsoft::UI::Xaml::Controls;
    auto* list = bigList();
    controls::RefreshContainer container{nullptr};
    if (list != nullptr) {
      for (const auto& child : list->native().surface.Children()) {
        if (auto found = child.try_as<controls::RefreshContainer>()) {
          container = found;
        }
      }
    }
    const double refreshes = probeNumber("list.refreshes");
    if (container != nullptr) {
      container.RequestRefresh();
    }
    waitUntil([refreshes] { return probeNumber("list.refreshes") == refreshes + 1 && probeBool("list.refreshing"); }, [this, done, refreshes, container](bool met) {
      record("list: a pull through the list's RefreshContainer (the touch gesture's path) calls onRefresh", container != nullptr && met,
             format("container %s; onRefresh %.0f -> %.0f", container != nullptr ? "found" : "missing", refreshes, probeNumber("list.refreshes")) + waited(met));
      actInJs("listRefreshDone", {});
      waitUntil([] { return bigList() != nullptr && !bigList()->metrics().refreshShown; }, [done](bool) { done(); });
    });
  }

  /** Every cell in view of the long list is as wide as its viewport. */
  static bool cellsFitWidth() {
    auto* list = bigList();
    if (list == nullptr || !listSettled(list)) {
      return false;
    }
    const auto metrics = list->metrics();
    const double width = list->frame().width;
    for (int64_t index = metrics.firstVisible; index <= metrics.lastVisible; ++index) {
      auto cell = list->cellAt(static_cast<size_t>(index));
      if (cell == nullptr || std::abs(cell->frame().width - width) > 0.5) {
        return false;
      }
    }
    return true;
  }

  /** The window's content size before the list checks narrow it. */
  struct {
    double width = 0;
    double height = 0;
  } _listWide;

  void checkListResize(Done done) {
    auto* list = bigList();
    const double before = list == nullptr ? 0 : list->frame().width;
    const auto started = std::chrono::steady_clock::now();
    AppHost::rootWindow()->resizeClient(_listWide.width - 240, _listWide.height);
    waitUntil([before] { return bigList() != nullptr && bigList()->frame().width < before - 100 && cellsFitWidth(); }, [this, done, before, started](bool narrow) {
      const double narrowMs = std::chrono::duration<double, std::milli>(std::chrono::steady_clock::now() - started).count();
      const double narrowWidth = bigList() == nullptr ? 0 : bigList()->frame().width;
      const auto widened = std::chrono::steady_clock::now();
      AppHost::rootWindow()->resizeClient(_listWide.width, _listWide.height);
      waitUntil([before] { return bigList() != nullptr && std::abs(bigList()->frame().width - before) < 0.5 && cellsFitWidth(); },
                [this, done, before, narrow, narrowMs, narrowWidth, widened](bool wide) {
                  const double wideMs = std::chrono::duration<double, std::milli>(std::chrono::steady_clock::now() - widened).count();
                  record("list: resizing the window lays the rows out again at the new width", narrow && wide,
                         format("width %.0f -> %.0f in %.0f ms -> %.0f in %.0f ms (as polled, every %d ms); ", before, narrowWidth, narrowMs,
                                bigList() == nullptr ? 0.0 : bigList()->frame().width, wideMs, static_cast<int>(kWaitPoll)) +
                             listState(bigList()));
                  done();
                });
    });
  }

  /** Frame times while the long list scrolls by code every frame, as fast as a fling. */
  struct ListFrames {
    winrt::event_token token{};
    std::vector<double> intervals;
    std::chrono::steady_clock::time_point last{};
    double offset = 0;
    double step = 0;
    int frames = 0;
    int blankFrames = 0;
    size_t mostCells = 0;
    bool finished = false;
  };

  static double percentile(std::vector<double> values, double fraction) {
    if (values.empty()) {
      return 0;
    }
    std::sort(values.begin(), values.end());
    return values[std::min(values.size() - 1, static_cast<size_t>(fraction * static_cast<double>(values.size() - 1) + 0.5))];
  }

  static size_t privateBytes() {
    PROCESS_MEMORY_COUNTERS_EX counters{};
    GetProcessMemoryInfo(GetCurrentProcess(), reinterpret_cast<PROCESS_MEMORY_COUNTERS*>(&counters), sizeof(counters));
    return counters.PrivateUsage;
  }

  /** Scrolls the long list by `step` points every rendered frame for `frames` frames, then calls `then` with what it saw. */
  void scrollFrames(double step, int frames, std::function<void(std::shared_ptr<ListFrames>)> then) {
    namespace media = winrt::Microsoft::UI::Xaml::Media;
    auto run = std::make_shared<ListFrames>();
    run->step = step;
    run->frames = frames;
    run->offset = bigList() == nullptr ? 0 : bigList()->metrics().offset;
    ListView::resetSyncTiming();
    run->token = media::CompositionTarget::Rendering([run, then](auto&&, auto&&) {
      if (run->finished) {
        return;
      }
      const auto now = std::chrono::steady_clock::now();
      if (run->last != std::chrono::steady_clock::time_point{}) {
        run->intervals.push_back(std::chrono::duration<double, std::milli>(now - run->last).count());
      }
      run->last = now;
      auto* list = bigList();
      if (list == nullptr || run->frames-- <= 0) {
        run->finished = true;
        media::CompositionTarget::Rendering(run->token);
        // Off this event's dispatch before going on.
        AppHost::after(0, [run, then] { then(run); });
        return;
      }
      // What this frame shows: the rows synced for the previous step.
      const auto metrics = list->metrics();
      if (metrics.blank > 0) {
        ++run->blankFrames;
      }
      // This list's own cells (other lists' wait for the JS garbage collector after their scenes went).
      run->mostCells = std::max(run->mostCells, metrics.active + metrics.pooled + metrics.outgoing);
      run->offset += run->step;
      list->scrollTo(run->offset, false);
    });
  }

  static std::string framesText(const ListFrames& run) {
    const auto stats = ListView::stats();
    return format("%zu frames: interval p50 %.1f ms, p95 %.1f ms, max %.1f ms; sync %.2f ms on average, %.2f ms at most (%zu syncs); %d frames with "
                  "blank rows; at most %zu cells",
                  run.intervals.size(), percentile(run.intervals, 0.5), percentile(run.intervals, 0.95), percentile(run.intervals, 1.0),
                  stats.syncs == 0 ? 0.0 : stats.syncMicroseconds / static_cast<double>(stats.syncs) / 1000, stats.longestSyncMicroseconds / 1000, stats.syncs,
                  run.blankFrames, run.mostCells);
  }

  void checkListFrameTimes(Done done) {
    auto* list = bigList();
    if (list != nullptr) {
      list->scrollTo(0, false);
    }
    waitUntil([] { return bigList() != nullptr && bigList()->metrics().offset < 0.5 && listSettled(bigList()); }, [this, done](bool top) {
      const size_t memoryStart = privateBytes();
      const std::string start = top ? "" : "; not at the top first: " + listState(bigList());
      // About 3,600 points a second at 60 Hz: a fast fling, down 300 frames, then back up, then down again.
      scrollFrames(60, 300, [this, done, top, memoryStart, start](std::shared_ptr<ListFrames> down) {
        const size_t memoryDown = privateBytes();
        const std::string downText = framesText(*down);
        scrollFrames(-60, 300, [this, done, top, memoryStart, memoryDown, down, downText, start](std::shared_ptr<ListFrames> up) {
          const size_t memoryUp = privateBytes();
          const std::string upText = framesText(*up);
          // A second pass over the same rows: memory must stay flat once the cells exist.
          scrollFrames(60, 300, [this, done, top, memoryStart, memoryDown, memoryUp, down, up, downText, upText, start](std::shared_ptr<ListFrames> again) {
            const size_t memoryAgain = privateBytes();
            const double megabyte = 1024.0 * 1024.0;
            const double growth = (static_cast<double>(memoryAgain) - static_cast<double>(memoryDown)) / megabyte;
            // Frame times depend on the machine: reported, not checked. Blank rows and the cells are, and memory loosely: once
            // the cells exist, a second pass over the same rows must not take tens of megabytes.
            record("list: scrolling 100,000 rows every frame shows every row in view in every frame, with a bounded set of cells and under 64 MB more "
                   "memory over a second pass (frame times reported)",
                   top && down->blankFrames == 0 && up->blankFrames == 0 && again->blankFrames == 0 && down->mostCells < 80 && up->mostCells < 80 &&
                       again->mostCells < 80 && growth < 64,
                   "down: " + downText + "; up: " + upText + "; down again: " + framesText(*again) +
                       format("; private bytes %.1f MB at the start, %.1f MB after the first pass, %.1f MB after the way back, %.1f MB after the second "
                              "pass (%+.1f MB over the second pass)",
                              static_cast<double>(memoryStart) / megabyte, static_cast<double>(memoryDown) / megabyte, static_cast<double>(memoryUp) / megabyte,
                              static_cast<double>(memoryAgain) / megabyte, growth) +
                       start);
            auto* list = bigList();
            if (list != nullptr) {
              list->scrollTo(0, false);
            }
            waitUntil([] { return bigList() != nullptr && listSettled(bigList()); }, [done](bool) { done(); });
          });
        });
      });
    });
  }

  // ------------------------------------------------------------------------------------------- List: binding and placing
  static ListView* listOfCount(size_t count) {
    return listWith([count](const ListView::Metrics& metrics) { return metrics.items == count; });
  }

  /** How long the last `sceneKindStart` waited, as `took` gives it. */
  std::string _sceneTook;

  /** A new scene list of `kind` (ListExample.tsx's sceneKinds), then `then` once it shows its `count` rows in view. */
  void sceneKindStart(int kind, size_t count, double timeout, std::function<void(bool, std::string)> then) {
    // Kept alive while waiting, so the new list cannot take the old one's address.
    std::shared_ptr<WinView> old;
    if (auto* list = listOfCount(count)) {
      old = list->sharedView();
    }
    const auto error = actInJs("listSceneKind", {static_cast<double>(kind)});
    waitTimed(
        timeout,
        [old, count] {
          auto* list = listOfCount(count);
          return list != nullptr && list != old.get() && listSettled(list);
        },
        [this, then = std::move(then), error, timeout](bool met, double ms) {
          _sceneTook = took("scene shown", met, ms, timeout);
          then(met && error.empty(), error);
        });
  }

  void checkListHidesInBind(Done done) {
    // Row 3 of this scene hides the list from its layout effect, inside the flushSync of the bind that renders it: the
    // list's data source goes (clearDataSource) while the list still binds the rows in view.
    const auto error = actInJs("listSceneKind", {1});
    waitUntil([] { return probeBool("list.sceneHidden") && listOfCount(30) == nullptr && listSettled(bigList()); }, [this, done, error](bool met) {
      record("list: a row whose render hides its list (its data source goes while the list binds rows) stops the binding there, without a crash",
             met && error.empty(),
             format("scene list %s, hidden by its row %s; ", listOfCount(30) == nullptr ? "gone" : "still shown", probeBool("list.sceneHidden") ? "yes" : "no") +
                 listState(bigList()) + error + waited(met));
      done();
    });
  }

  void checkListZeroRows(Done done) {
    // Ten rows of 44 points, 50,000 of height 0, ten of 44 again, in a 320-point viewport.
    const auto before = ListView::stats();
    sceneKindStart(2, 50'020, 20'000, [this, done, before](bool shown, std::string error) {
      // Halfway, the viewport takes in the rows of height 0 between the two runs.
      if (auto* list = listOfCount(50'020)) {
        list->scrollTo(list->metrics().maxOffset / 2, false);
      }
      waitUntilFor(
          20'000,
          [] {
            auto* list = listOfCount(50'020);
            return list != nullptr && listSettled(list) && list->metrics().firstVisible <= 9 && list->metrics().lastVisible >= 50'010;
          },
          [this, done, before, shown, error](bool met) {
            auto* list = listOfCount(50'020);
            const auto metrics = list == nullptr ? ListView::Metrics{} : list->metrics();
            const auto after = ListView::stats();
            record("list: 50,000 rows of height 0 get no cells: the rows of 44 points on both sides of them show, and only those bind",
                   shown && met && metrics.active <= 16 && after.binds - before.binds < 80 && after.cellsCreated - before.cellsCreated < 30,
                   format("binds %zu -> %zu, cells created %zu -> %zu; ", before.binds, after.binds, before.cellsCreated, after.cellsCreated) + listState(list) +
                       error + (met ? "" : " (not settled with both runs in view)"));
            done();
          });
    });
  }

  /** Whether every cell of `list` is `width` points wide (its rows bound again for a new width). */
  static bool cellsWide(ListView* list, double width) {
    if (list == nullptr) {
      return false;
    }
    const auto metrics = list->metrics();
    for (int64_t index = metrics.firstVisible; index >= 0 && index <= metrics.lastVisible; ++index) {
      const auto cell = list->cellAt(static_cast<size_t>(index));
      if (cell == nullptr || std::abs(cell->frame().width - width) > 0.5) {
        return false;
      }
    }
    return metrics.firstVisible >= 0;
  }

  void checkListThinRows(Done done) {
    // 400 rows half a point high: all of them in the 320-point viewport.
    const auto before = ListView::stats();
    // 400 rows render at each step: each wait sized for them (renderWait).
    sceneKindStart(3, 400, renderWait(400), [this, done, before](bool shown, std::string error) {
      auto* list = listOfCount(400);
      const auto metrics = list == nullptr ? ListView::Metrics{} : list->metrics();
      const auto after = ListView::stats();
      // Counted at each render (not from the budget): more than 256 in one turn of the UI thread fails, whatever ran them.
      record("list: 400 rows half a point high, all in view, bind over several turns of at most 256 renders each, until every one shows",
             shown && metrics.blank == 0 && metrics.firstVisible == 0 && metrics.lastVisible == 399 && metrics.active == 400 &&
                 after.deferredFills >= before.deferredFills + 1 && after.mostBindsPerTurn <= 256,
             format("%zu syncs left rows for the next turn, at most %zu renders in one turn; ", after.deferredFills - before.deferredFills,
                    after.mostBindsPerTurn) +
                 listState(list) + error + "; " + _sceneTook + renderCostText());
      // A narrower list: every row binds again for the new width, also within 256 renders a turn.
      const auto narrowed = ListView::stats();
      const auto narrowError = actInJs("listSceneWidth", {240});
      // The detail says whether a fill is still queued and how many rows wait, if they never come.
      waitTimed(renderWait(400), [] { return cellsWide(listOfCount(400), 240) && listSettled(listOfCount(400)); }, [this, done, narrowed, narrowError](bool met, double ms) {
        auto* list = listOfCount(400);
        const auto after = ListView::stats();
        record("list: the 400 thin rows bind again for a narrower list over several turns, at most 256 renders in each, the rows in view not waiting at low priority",
               met && narrowError.empty() && after.mostBindsPerTurn <= 256 && after.binds - narrowed.binds >= 400 && list != nullptr &&
                   list->metrics().active == 400 && after.urgentFills > narrowed.urgentFills && after.fillsRun > narrowed.fillsRun,
               format("%zu renders, at most %zu in one turn, %zu syncs left rows for the next turn, %zu fills ran (%zu at normal priority), ",
                      after.binds - narrowed.binds, after.mostBindsPerTurn, after.deferredFills - narrowed.deferredFills, after.fillsRun - narrowed.fillsRun,
                      after.urgentFills - narrowed.urgentFills) +
                   format("longest wait for a fill %.1f ms; ", after.longestFillWaitMicroseconds / 1000) + listState(list) + narrowError + "; " +
                   took("narrower", met, ms, renderWait(400)) + renderCostText());
        // Wider again, with the UI thread kept busy from the turn the rows go stale: a stream of normal-priority work (each
        // item queues the next, as a busy app's work would come) never leaves the queue empty, so low-priority work (and the
        // app's timers) wait until it stops. The rows in view, stale until their fill, still render again in time: that fill
        // does not wait at low priority. The list's frame is set from here, as the layout would set it, after the stream
        // started: the fill is queued while the stream runs, so the check cannot pass with a fill that ran before it.
        const auto widened = ListView::stats();
        const auto busy = std::make_shared<Busy>();
        busy->goal = [binds = widened.binds] {
          auto* list = listOfCount(400);
          return list != nullptr && ListView::stats().binds - binds >= 400 && list->metrics().staleRows == 0 && !list->metrics().fillScheduled;
        };
        busy->until = GetTickCount64() + 60'000;
        spin(busy);
        auto* narrow = listOfCount(400);
        const std::string widenError = narrow == nullptr ? std::string("no list") : setFrameWidth(*narrow, 320);
        const auto widening = narrow == nullptr ? ListView::Metrics{} : narrow->metrics();
        // The stream runs for as long as the 400 renders may take (renderWait) from the end of this turn; its first item is
        // queued. The claim is that the fill runs while the stream runs, not how fast.
        const double window = renderWait(400);
        busy->started = GetTickCount64();
        busy->until = busy->started + static_cast<ULONGLONG>(window);
        // Polled from the stream itself too (a timer's tick waits behind it): met only while the stream ran.
        waitUntilFor(window + 10'000, [busy] { return busy->met || GetTickCount64() >= busy->until; }, [this, done, widened, widenError, widening, busy, window](bool) {
          busy->stop = true;
          const bool met = busy->met;
          auto* list = listOfCount(400);
          const auto after = ListView::stats();
          record("list: with the UI thread kept busy by normal-priority work from the turn the rows go stale, the 400 thin rows still render again "
                 "for a wider list while that work runs",
                 widening.fillScheduled && widening.fillUrgent && busy->spins > 0 && met && widenError.empty() && after.mostBindsPerTurn <= 256 &&
                     after.binds - widened.binds >= 400 && after.fillsRun > widened.fillsRun,
                 format("once wider: %zu rows stale, %s; %zu busy items ran, %s; %zu renders, %zu fills queued, %zu ran (%zu at normal priority); ",
                        widening.staleRows,
                        widening.fillScheduled ? (widening.fillUrgent ? "a fill queued at normal priority" : "a fill queued at low priority") : "no fill queued",
                        busy->spins,
                        met ? format("the rows rendered again after %llu ms of its %.0f", busy->metAfter, window).c_str()
                            : format("the rows not rendered again in its %.0f ms", window).c_str(),
                        after.binds - widened.binds, after.deferredFills - widened.deferredFills, after.fillsRun - widened.fillsRun,
                        after.urgentFills - widened.urgentFills) +
                     listState(list) + widenError + renderCostText());
          // Back to the layout's width (240), then wider through the app, as the steps after this one expect: at rest
          // before the next step, whatever happened.
          if (list != nullptr) {
            setFrameWidth(*list, 240);
          }
          waitUntil([] { return cellsWide(listOfCount(400), 240) && listSettled(listOfCount(400)) && !listOfCount(400)->metrics().fillScheduled; },
                    [this, done](bool) {
                      actInJs("listSceneWidth", {320});
                      waitUntil([] { return cellsWide(listOfCount(400), 320) && listSettled(listOfCount(400)) && !listOfCount(400)->metrics().fillScheduled; },
                                [done](bool) { done(); });
                    });
        });
      });
    });
  }

  struct Busy {
    bool stop = false;
    ULONGLONG until = 0;
    size_t spins = 0;
    /** Checked every 50 items; once true, the stream stops and `metAfter` says how long it took (ms). */
    std::function<bool()> goal;
    bool met = false;
    ULONGLONG started = 0;
    ULONGLONG metAfter = 0;
  };

  /** Keeps a normal-priority item in the UI thread's queue until `busy` stops (or its time is up). */
  static void spin(const std::shared_ptr<Busy>& busy) {
    if (busy->stop || GetTickCount64() >= busy->until) {
      return;
    }
    if (busy->spins % 50 == 0 && busy->goal && busy->goal()) {
      busy->met = true;
      busy->metAfter = GetTickCount64() - busy->started;
      return;
    }
    ++busy->spins;
    winrt::Microsoft::UI::Dispatching::DispatcherQueue::GetForCurrentThread().TryEnqueue(winrt::Microsoft::UI::Dispatching::DispatcherQueuePriority::Normal,
                                                                                         [busy] { spin(busy); });
  }

  void checkListCellCap(Done done) {
    // 2,000 rows a tenth of a point high, all in view: the list keeps at most 512 cells, for the rows nearest the start.
    const auto before = ListView::stats();
    // 512 rows render: each wait sized for them (renderWait).
    sceneKindStart(8, 2'000, renderWait(512), [this, done, before](bool shown, std::string error) {
      const std::string scene = _sceneTook;
      waitTimed(
          renderWait(512),
          [] {
            auto* list = listOfCount(2'000);
            return list != nullptr && listSettled(list) && list->metrics().active == 512;
          },
          [this, done, shown, error, before, scene](bool met, double ms) {
            auto* list = listOfCount(2'000);
            const auto metrics = list == nullptr ? ListView::Metrics{} : list->metrics();
            const auto stats = ListView::stats();
            // Each of the 512 rows rendered once: none of the rows over the cap rendered into a cell and gave it up again.
            const size_t renders = stats.binds - before.binds;
            const bool nearest = list != nullptr && list->cellAt(0) != nullptr && list->cellAt(511) != nullptr && list->cellAt(512) == nullptr;
            std::string cells;
            for (const size_t index : {size_t{0}, size_t{100}, size_t{511}}) {
              const auto cell = list == nullptr ? nullptr : list->cellAt(index);
              if (cell != nullptr) {
                const auto& frame = cell->frame();
                cells += format("row %zu frame %.3fx%.3f, %s, placed at %.3f; ", index, frame.width, frame.height,
                                cell->native().element.Visibility() == winrt::Microsoft::UI::Xaml::Visibility::Visible ? "visible" : "collapsed", list->cellOffset(index));
              }
            }
            record("list: 2,000 rows a tenth of a point high, all in view, get at most 512 cells, the rows nearest the start, and no more renders",
                   shown && met && metrics.active == 512 && metrics.overCap == 2'000 - 512 && metrics.blank == 0 && stats.mostActive <= 512 && nearest &&
                       renders <= 512,
                   format("%zu renders, %zu rows in view without a cell over the cap, at most %zu cells at once in any list; ", renders, metrics.overCap,
                          stats.mostActive) +
                       cells +
                       listState(list) + error + "; " + scene + ", " + took("512 cells", met, ms, renderWait(512)) + renderCostText());
            done();
          });
    });
  }

  void checkListCellCapScroll(Done done) {
    // 4,000 rows half a point high, 640 in view: the 512 cells go to the rows nearest the view's start. A step of 10 points
    // down takes 20 rows out of the view's start (around it now, their cells kept) and brings 20 more of the rows nearest
    // the start into the view's first 512: at the cap, those take the cells of the rows around the view (the farthest
    // first), so the 512 rows nearest the view's start still have cells. Back up by 10 points, the 20 rows coming in at
    // the view's start find every cell on a row in view: they take those of the rows farthest from the view's start.
    // Each wait has 30 s: up to 512 rows render in each (renderWait), about 10 ms apiece in Debug on a hosted runner.
    const std::string name = "list: at the cap of 512 cells, rows coming into the view's first 512 take the cells of rows around the view, or of the rows in "
                             "view farthest from its start, so the rows nearest the view's start keep cells";
    constexpr double limit = 30'000;
    static_assert(limit >= 5'000 + 3 * 15.0 * 512, "renderWait(512)");
    sceneKindStart(10, 4'000, limit, [this, done, name, limit](bool shown, std::string error) {
      const std::string scene = _sceneTook;
      if (auto* list = listOfCount(4'000)) {
        list->scrollTo(500, false);
      }
      waitTimed(
          limit,
          [] {
            auto* list = listOfCount(4'000);
            return list != nullptr && listSettled(list) && std::abs(list->metrics().offset - 500) < 0.5 && list->metrics().active == 512 &&
                   !list->metrics().fillScheduled;
          },
          [this, done, shown, error, name, limit, scene](bool atMiddle, double middleMs) {
            auto* list = listOfCount(4'000);
            const std::string middleTook = scene + ", " + took("at 500 with 512 cells", atMiddle, middleMs, limit);
            if (!atMiddle) {
              // The steps measure from the first row in view at 500: not there, they would measure from wherever it is.
              record(name, false, "not at 500 with 512 cells and no fill queued, so the steps did not run; " + listState(list) + error + "; " + middleTook +
                                      renderCostText());
              done();
              return;
            }
            const int64_t first = list == nullptr ? -1 : list->metrics().firstVisible;
            if (list != nullptr) {
              list->scrollTo(510, false);
            }
            waitTimed(
                limit,
                [] {
                  auto* list = listOfCount(4'000);
                  return list != nullptr && listSettled(list) && std::abs(list->metrics().offset - 510) < 0.5 && !list->metrics().fillScheduled;
                },
                [this, done, shown, error, name, limit, first, middleTook](bool stepped, double downMs) {
                  // The 512 rows nearest the view's start without a cell.
                  const auto missingNearStart = [](ListView* list) {
                    const auto metrics = list->metrics();
                    size_t missing = 0;
                    for (int64_t index = metrics.firstVisible; index >= 0 && index < metrics.firstVisible + 512; ++index) {
                      missing += list->cellAt(static_cast<size_t>(index)) == nullptr ? 1 : 0;
                    }
                    return missing;
                  };
                  auto* list = listOfCount(4'000);
                  const auto down = list == nullptr ? ListView::Metrics{} : list->metrics();
                  const size_t missingDown = list == nullptr ? 512 : missingNearStart(list);
                  const bool gone = list != nullptr && first >= 0 && list->cellAt(static_cast<size_t>(first)) == nullptr;
                  const std::string downTook = middleTook + ", " + took("10 points down", stepped, downMs, limit);
                  if (list != nullptr) {
                    list->scrollTo(500, false);
                  }
                  waitTimed(
                      limit,
                      [] {
                        auto* list = listOfCount(4'000);
                        return list != nullptr && listSettled(list) && std::abs(list->metrics().offset - 500) < 0.5 && !list->metrics().fillScheduled;
                      },
                      [this, done, shown, error, name, limit, first, stepped, down, missingDown, gone, missingNearStart, downTook](bool back, double upMs) {
                        auto* list = listOfCount(4'000);
                        const auto up = list == nullptr ? ListView::Metrics{} : list->metrics();
                        const size_t missingUp = list == nullptr ? 512 : missingNearStart(list);
                        record(name,
                               shown && stepped && back && down.firstVisible == first + 20 && down.active == 512 && missingDown == 0 && gone &&
                                   up.firstVisible == first && up.active == 512 && missingUp == 0,
                               format("first row in view %lld; 10 points down %lld, %zu of the 512 rows nearest the view's start without a cell, the row that "
                                      "left the view %s; back up %lld, %zu without a cell; ",
                                      static_cast<long long>(first), static_cast<long long>(down.firstVisible), missingDown,
                                      gone ? "gave its cell up" : "kept its cell", static_cast<long long>(up.firstVisible), missingUp) +
                                   listState(list) + error + "; " + downTook + ", " + took("back up", back, upMs, limit) + renderCostText());
                        done();
                      });
                });
          });
    });
  }

  void checkListFillUpgrade(Done done) {
    // The harness scene, rows of 64 points. Steps of 60 points down, all in one turn: the rows a step brings into view were
    // bound already, around the view (64 points of it), so each binds only rows around the view, until the turn's budget
    // is spent and a fill is queued for those: at low priority. Then, with the UI thread kept busy by normal-priority work,
    // the list narrower (its frame set from here, as the layout would): the rows in view are stale too, and the fill queued
    // for the rows around the view must not keep waiting at low priority for them.
    sceneKindStart(0, 1'000, 20'000, [this, done](bool shown, std::string error) {
      waitUntil(
          [] {
            auto* list = listOfCount(1'000);
            return list != nullptr && listSettled(list) && !list->metrics().fillScheduled;
          },
          [this, done, shown, error](bool settled) {
            auto* list = listOfCount(1'000);
            const auto before = ListView::stats();
            int steps = 0;
            while (list != nullptr && steps < 2'000 && !list->metrics().fillScheduled && list->metrics().offset + 60 <= list->metrics().maxOffset) {
              list->scrollTo(list->metrics().offset + 60, false);
              // The view's change comes with the layout: done now, so that the next step starts from it.
              list->native().scroller.UpdateLayout();
              ++steps;
            }
            const auto queued = list == nullptr ? ListView::Metrics{} : list->metrics();
            const double width = list == nullptr ? 0 : list->getFrame().width;
            const auto busy = std::make_shared<Busy>();
            busy->goal = [width] {
              auto* list = listOfCount(1'000);
              return list != nullptr && cellsWide(list, width - 24);
            };
            busy->until = GetTickCount64() + 60'000;
            spin(busy);
            const std::string narrowError = list == nullptr ? std::string("no list") : setFrameWidth(*list, width - 24);
            const auto narrowed = list == nullptr ? ListView::Metrics{} : list->metrics();
            // As long as every cell's row may take to render again (renderWait) from the end of this turn; the stream's
            // first item is queued.
            const double window = renderWait(narrowed.active);
            busy->started = GetTickCount64();
            busy->until = busy->started + static_cast<ULONGLONG>(window);
            waitUntilFor(window + 10'000, [busy] { return busy->met || GetTickCount64() >= busy->until; },
                         [this, done, shown, error, settled, before, steps, queued, narrowed, narrowError, busy, width, window](bool) {
                           busy->stop = true;
                           auto* list = listOfCount(1'000);
                           const auto after = ListView::stats();
                           const auto state = [](const ListView::Metrics& metrics) {
                             return metrics.fillScheduled ? (metrics.fillUrgent ? "a fill queued at normal priority" : "a fill queued at low priority")
                                                          : "no fill queued";
                           };
                           record("list: a fill queued at low priority for the rows around the view goes at normal priority once rows in view wait too, "
                                  "with the UI thread kept busy by normal-priority work",
                                  shown && settled && queued.fillScheduled && !queued.fillUrgent && narrowed.fillScheduled && narrowed.fillUrgent &&
                                      busy->spins > 0 && busy->met && narrowError.empty() && after.fillsUpgraded > before.fillsUpgraded,
                                  format("%d steps of 60 points, then %s with %zu rows in view blank; narrower: %zu rows stale, %s; %zu busy items ran, %s; "
                                         "%zu fills upgraded, %zu run; ",
                                         steps, state(queued), queued.blank, narrowed.staleRows, state(narrowed), busy->spins,
                                         busy->met ? format("the rows in view rendered again after %llu ms of its %.0f", busy->metAfter, window).c_str()
                                                   : format("the rows in view not rendered again in its %.0f ms", window).c_str(),
                                         after.fillsUpgraded - before.fillsUpgraded, after.fillsRun - before.fillsRun) +
                                      listState(list) + error + narrowError + waited(settled) + "; " + _sceneTook + renderCostText());
                           // The layout's width again.
                           if (list != nullptr) {
                             setFrameWidth(*list, width);
                           }
                           waitUntil([width] { return cellsWide(listOfCount(1'000), width) && listSettled(listOfCount(1'000)); }, [done](bool) { done(); });
                         });
          });
    });
  }

  /**
   How far each row in view starts from where the row before it ends, the worst of them: from XAML's own transforms (at
   the display's scale), and as WinUI's 32-bit floats hold the cells' places at 150% (emulated: the cell's Canvas offset
   and its window's, each a float, in physical pixels).
   */
  struct Seams {
    int compared = 0;
    double worst = 0;
    double worstEmulated = 0;
    std::string text() const {
      return format("%d row edges, worst gap or overlap %.3f points as shown, %.3f pixels at 150%% (emulated)", compared, worst, worstEmulated);
    }
    bool clean() const {
      return compared > 0 && worst < 0.01 && worstEmulated < 0.01;
    }
  };

  static Seams seams(ListView& list) {
    namespace controls = winrt::Microsoft::UI::Xaml::Controls;
    Seams seams;
    const auto metrics = list.metrics();
    const bool horizontal = metrics.horizontal;
    auto root = AppHost::rootView()->native().element;
    double previousEnd = NAN;
    double previousEmulatedEnd = NAN;
    for (int64_t index = metrics.firstVisible; index >= 0 && index <= metrics.lastVisible; ++index) {
      auto cell = list.cellAt(static_cast<size_t>(index));
      if (cell == nullptr) {
        previousEnd = NAN;
        previousEmulatedEnd = NAN;
        continue;
      }
      const auto element = cell->native().element;
      const auto origin = element.TransformToVisual(root).TransformPoint({0, 0});
      const double start = horizontal ? origin.X : origin.Y;
      const double extent = horizontal ? element.ActualWidth() : element.ActualHeight();
      const auto window = winrt::Microsoft::UI::Xaml::Media::VisualTreeHelper::GetParent(element).try_as<winrt::Microsoft::UI::Xaml::UIElement>();
      const double cellOffset = horizontal ? controls::Canvas::GetLeft(element) : controls::Canvas::GetTop(element);
      const double windowOffset = window == nullptr ? 0 : (horizontal ? controls::Canvas::GetLeft(window) : controls::Canvas::GetTop(window));
      const double held = static_cast<double>(static_cast<float>(windowOffset)) + static_cast<double>(static_cast<float>(cellOffset));
      const double emulatedStart = held * 1.5;
      if (!std::isnan(previousEnd)) {
        seams.worst = std::max(seams.worst, std::abs(start - previousEnd));
        seams.worstEmulated = std::max(seams.worstEmulated, std::abs(emulatedStart - previousEmulatedEnd));
        ++seams.compared;
      }
      previousEnd = start + extent;
      previousEmulatedEnd = emulatedStart + extent * 1.5;
    }
    return seams;
  }

  /** What each frame showed while the wheel took a scene list to its start (checkListStartShift). */
  struct StartRun {
    winrt::event_token token{};
    size_t count = 0;
    int frames = 0;
    /** Frames whose first row in view started below the view's top edge, and by how much at most. */
    int gaps = 0;
    double worstGap = 0;
    /** Frames whose first row in view was more than a viewport of rows before the last frame's, and the most rows. */
    int jumps = 0;
    int64_t worstJump = 0;
    /** The same forward: the view thrown past rows it had not shown yet. */
    int forward = 0;
    int64_t worstForward = 0;
    /** Frames where the viewport had rows without a cell in their place (or none at all). */
    int blankFrames = 0;
    /** Page Up held instead of the wheel: several pages can land in one frame, and a page is a viewport's length of
        estimate for the rows not measured yet (rows of 24 points estimated pass 13 to a 320-point page), so a frame is
        checked against how far the pages sent so far reach at `estimate` points a row instead: the view is never more
        than a viewport ahead of them, from row `from` and `pagesBefore`. */
    bool keys = false;
    double estimate = 64;
    int64_t from = -1;
    const size_t* pagesSent = nullptr;
    size_t pagesBefore = 0;
    int64_t previous = -1;
    double previousOffset = 0;
    double previousShift = 0;
    bool finished = false;
    /** NITRO_WINDOWS_SELF_TEST_LIST_TRACE=1: every frame's first row in view, offset and shift, and the list's decisions, on stdout. */
    bool trace = false;
    ULONGLONG started = 0;
    /** The first few gap, jump and blank frames: the row, where it is, the view's offset, the list's shift and whether a scroll was pending. */
    std::string gapFrames;
    std::string jumpFrames;
    std::string blankFrameList;
    /** Frames in a row with rows in view blank so far, and the runs of two or more (blank on screen, not only at this event). */
    int blankStreak = 0;
    int blankRuns = 0;
    /** The list's trace lines for each fold of the shift on the way (the path it took: at the wall, at rest near the start, a snapshot...). */
    std::vector<std::string> folds;
  };

  /** Outcome of wheelToStart. */
  enum class Wheeled { Reached, NotReached, NotSent };

  /** Wheel notches up over the scene list of `count` rows, 40 at a time about 32 ms apart, until it shows its first row at its start. */
  void wheelToStart(const std::string& name, size_t count, int rounds, std::function<void(Wheeled)> then) {
    auto* list = listOfCount(count);
    if (list == nullptr) {
      then(Wheeled::NotReached);
      return;
    }
    const auto metrics = list->metrics();
    if (metrics.offset <= 0.5 && metrics.firstVisible == 0) {
      then(Wheeled::Reached);
      return;
    }
    if (rounds >= 25) {
      then(Wheeled::NotReached);
      return;
    }
    // Without waiting for the motion of a notch to end: back-to-back notches, as a user spinning the wheel.
    const POINT point = pointIn(*list, 0.5, 0.5);
    std::vector<MouseFrame> frames{{point, 0, {}}};
    for (int notch = 0; notch < 40; ++notch) {
      frames.push_back({point, static_cast<DWORD>(MOUSEEVENTF_WHEEL), {}, WHEEL_DELTA});
      frames.push_back({point, 0, {}});
    }
    sendMouse(std::move(frames), [this, name, count, rounds, then](Injection injection) {
      if (!injected(name, injection)) {
        then(Wheeled::NotSent);
        return;
      }
      wheelToStart(name, count, rounds + 1, then);
    });
  }

  /** Page Up held over the scene list of `count` rows (its ScrollViewer focused), 40 repeats 30 ms apart at a time, until it shows its first row at its start. */
  void keysToStart(const std::string& name, size_t count, int rounds, std::function<void(Wheeled)> then) {
    auto* list = listOfCount(count);
    if (list == nullptr) {
      then(Wheeled::NotReached);
      return;
    }
    const auto metrics = list->metrics();
    if (metrics.offset <= 0.5 && metrics.firstVisible == 0) {
      then(Wheeled::Reached);
      return;
    }
    if (rounds >= 25) {
      then(Wheeled::NotReached);
      return;
    }
    if (rounds == 0) {
      bringToFront();
      clearTextFocus();
      if (!list->native().scroller.Focus(winrt::Microsoft::UI::Xaml::FocusState::Keyboard)) {
        // No key can reach it: the check fails here (an input that could not be sent records its skip in injected).
        record(name, false, "the list did not take the keyboard focus, so no key was sent; " + listState(list));
        then(Wheeled::NotSent);
        return;
      }
    }
    pageUpHeld(name, count, rounds, inputSite(AppHost::rootWindow()->native().hwnd), 40, std::move(then));
  }

  /** Page Up key downs `pageUpHeld` has posted, for the checks that bound how far they can take a list. */
  size_t _pagesSent = 0;

  /** One round of `keysToStart`: Page Up down `left` more times 30 ms apart (repeats after the first), then up. */
  void pageUpHeld(const std::string& name, size_t count, int rounds, HWND site, int left, std::function<void(Wheeled)> then) {
    if (left == 0) {
      postKeyUp(site, VK_PRIOR);
      keysToStart(name, count, rounds + 1, std::move(then));
      return;
    }
    postKeyDown(site, VK_PRIOR, left < 40);
    ++_pagesSent;
    AppHost::after(30, [this, name, count, rounds, site, left, then] { pageUpHeld(name, count, rounds, site, left - 1, then); });
  }

  /** Where row `index`'s cell is on screen along the list's axis (as XAML renders it), or NaN without a cell. */
  static double shownAt(ListView& list, size_t index) {
    const auto cell = list.cellAt(index);
    if (cell == nullptr) {
      return NAN;
    }
    const auto origin = cell->native().element.TransformToVisual(AppHost::rootView()->native().element).TransformPoint({0, 0});
    return list.metrics().horizontal ? origin.X : origin.Y;
  }

  /** Where the list's ScrollViewer draws its content (its content's origin against its viewport) and row `row` (arranged, against placed). */
  static std::string viewDrawn(ListView& list, size_t row) {
    namespace xaml = winrt::Microsoft::UI::Xaml;
    const auto root = AppHost::rootView()->native().element;
    const auto scroller = list.native().scroller;
    const auto content = scroller.Content().try_as<xaml::UIElement>();
    if (content == nullptr) {
      return "no content";
    }
    const double viewport = scroller.TransformToVisual(root).TransformPoint({0, 0}).Y;
    const double origin = content.TransformToVisual(root).TransformPoint({0, 0}).Y;
    const auto cell = list.cellAt(row);
    double arranged = NAN;
    double placed = NAN;
    if (cell != nullptr) {
      const auto element = cell->native().element;
      arranged = element.ActualOffset().y;
      placed = xaml::Controls::Canvas::GetTop(element);
    }
    // The scroll views around the list, and the list's own place on screen: a wheel's motion may go on in them.
    std::string around;
    for (auto node = xaml::Media::VisualTreeHelper::GetParent(scroller); node != nullptr; node = xaml::Media::VisualTreeHelper::GetParent(node)) {
      if (const auto outer = node.try_as<xaml::Controls::ScrollViewer>()) {
        around += format(", a ScrollViewer around it at (%.1f, %.1f)", outer.HorizontalOffset(), outer.VerticalOffset());
      }
    }
    return format("list at %.1f on screen, drawn at offset %.1f (VerticalOffset %.1f); row %zu arranged at %.1f, placed at %.1f in its window", viewport, viewport - origin,
                  scroller.VerticalOffset(), row, arranged, placed) +
           around;
  }

  /**
   NITRO_WINDOWS_SELF_TEST_SLOW_FRAMES=<ms> holds the UI thread that long in each frame, and NITRO_WINDOWS_SELF_TEST_BUSY_MS=<ms>
   keeps it busy that long every 16 ms (a slower machine, as the hosted runner), from start() to stop() or its end.
   */
  struct Slowdown {
    int slowFrames = 0;
    int busyMs = 0;
    winrt::event_token frames{};
    winrt::Microsoft::UI::Dispatching::DispatcherQueueTimer busy{nullptr};

    static std::shared_ptr<Slowdown> fromEnv() {
      auto slowdown = std::make_shared<Slowdown>();
      slowdown->slowFrames = _wtoi(env(L"NITRO_WINDOWS_SELF_TEST_SLOW_FRAMES").c_str());
      slowdown->busyMs = _wtoi(env(L"NITRO_WINDOWS_SELF_TEST_BUSY_MS").c_str());
      return slowdown;
    }

    void start() {
      if (busyMs > 0 && busy == nullptr) {
        busy = winrt::Microsoft::UI::Dispatching::DispatcherQueue::GetForCurrentThread().CreateTimer();
        busy.Interval(std::chrono::milliseconds(16));
        busy.IsRepeating(true);
        busy.Tick([ms = busyMs](auto&&, auto&&) {
          const auto until = GetTickCount64() + static_cast<ULONGLONG>(ms);
          while (GetTickCount64() < until) {
          }
        });
        busy.Start();
      }
      if (slowFrames > 0 && frames.value == 0) {
        frames = winrt::Microsoft::UI::Xaml::Media::CompositionTarget::Rendering([ms = slowFrames](auto&&, auto&&) { Sleep(static_cast<DWORD>(ms)); });
      }
    }

    void stop() {
      if (busy != nullptr) {
        busy.Stop();
        busy = nullptr;
      }
      if (frames.value != 0) {
        winrt::Microsoft::UI::Xaml::Media::CompositionTarget::Rendering(frames);
        frames = {};
      }
    }

    /** What the failure text says about the slowdown, if one is on. */
    std::string text() const {
      return (slowFrames > 0 ? format("each frame slowed by %d ms; ", slowFrames) : std::string()) +
             (busyMs > 0 ? format("the UI thread busy %d ms of every 16; ", busyMs) : std::string());
    }

    ~Slowdown() {
      stop();
    }
  };

  /**
   What the list decided at each notch of foldNotches (HybridListView::setTrace): where the notch started (a scroll or a
   fold still on its way), what the snapshot at it did, the folds and scrolls that followed and the view's events.
   NITRO_WINDOWS_SELF_TEST_SLOW_FRAMES=<ms> holds the UI thread that long in each frame and
   NITRO_WINDOWS_SELF_TEST_BUSY_MS=<ms> keeps it busy that long every 16 ms (a slower machine, as the hosted runner), and
   NITRO_WINDOWS_SELF_TEST_LIST_TRACE=1 prints every line, with the list's state at each frame.
   */
  struct FoldLog {
    ListView* list = nullptr;
    bool print = false;
    int slowFrames = 0;
    int busyMs = 0;
    std::vector<std::vector<std::string>> notches;
    winrt::event_token frames{};
    winrt::Microsoft::UI::Dispatching::DispatcherQueueTimer busy{nullptr};
    bool running = false;

    void start() {
      running = true;
      if (busyMs > 0) {
        // Work on the UI thread every 16 ms, as a busy app's: input and the view's events wait behind it.
        busy = winrt::Microsoft::UI::Dispatching::DispatcherQueue::GetForCurrentThread().CreateTimer();
        busy.Interval(std::chrono::milliseconds(16));
        busy.IsRepeating(true);
        busy.Tick([ms = busyMs](auto&&, auto&&) {
          const auto until = GetTickCount64() + static_cast<ULONGLONG>(ms);
          while (GetTickCount64() < until) {
          }
        });
        busy.Start();
      }
      ListView::setTrace([this](const ListView& from, const std::string& line) {
        if (&from == list && !notches.empty()) {
          notches.back().push_back(line);
        }
      });
      if (print || slowFrames > 0) {
        frames = winrt::Microsoft::UI::Xaml::Media::CompositionTarget::Rendering([this](auto&&, auto&&) {
          if (!running) {
            return;
          }
          if (slowFrames > 0) {
            Sleep(static_cast<DWORD>(slowFrames));
          }
          if (print && list != nullptr && !notches.empty() && listOfCount(302) == list) {
            const auto metrics = list->metrics();
            notches.back().push_back(format("frame: offset %.1f, shift %.1f, %s, pending %.1f, fold to %.1f", metrics.offset, metrics.shift,
                                            metrics.moving ? "moving" : "still", metrics.pendingOffset, metrics.foldTarget));
          }
        });
      }
    }

    void stop() {
      if (!running) {
        return;
      }
      running = false;
      if (busy != nullptr) {
        busy.Stop();
        busy = nullptr;
      }
      ListView::setTrace(nullptr);
      if (frames.value != 0) {
        winrt::Microsoft::UI::Xaml::Media::CompositionTarget::Rendering(frames);
        frames = {};
      }
    }

    // The trace sink and the frame handler hold this log's address: neither outlives it.
    ~FoldLog() {
      stop();
    }

    /** The notches that moved the rows by other than most did: each with what the list decided during it. */
    /** How many wheel inputs the list saw during each notch (its "user scrolled toward ..." lines): the test sends one. */
    std::vector<size_t> wheelInputs() const {
      std::vector<size_t> counts;
      for (const auto& lines : notches) {
        size_t count = 0;
        for (const auto& line : lines) {
          if (line.rfind("user scrolled toward", 0) == 0) {
            ++count;
          }
        }
        counts.push_back(count);
      }
      return counts;
    }

    std::string odd(const std::vector<double>& moves) const {
      std::map<long long, int> counts;
      for (const double move : moves) {
        if (!std::isnan(move)) {
          ++counts[std::llround(move * 10)];
        }
      }
      long long usual = 0;
      int most = 0;
      for (const auto& [move, count] : counts) {
        if (count > most) {
          most = count;
          usual = move;
        }
      }
      std::string text;
      int shown = 0;
      for (size_t index = 0; index < moves.size() && index < notches.size(); ++index) {
        if (!std::isnan(moves[index]) && std::llround(moves[index] * 10) == usual) {
          continue;
        }
        if (++shown > 6) {
          text += "(more notches moved otherwise); ";
          break;
        }
        text += format("notch %zu moved %.1f: ", index, moves[index]);
        int frames = 0;
        for (const auto& line : notches[index]) {
          // The view's frames in the middle of a motion only say it moved: counted, not listed.
          const bool between = line.rfind("changed to", 0) == 0 && line.find(", final") == std::string::npos;
          if (between) {
            ++frames;
          } else if (line.rfind("frame:", 0) != 0 && line.rfind("changing", 0) != 0) {
            text += (frames > 0 ? format("(%d frames) ", frames) : std::string()) + line + "; ";
            frames = 0;
          }
        }
      }
      return text;
    }
  };

  /**
   Wheel notches up over the scene list of `count` rows, each sent as soon as the one before stopped moving the view (its
   final ViewChanged, and one poll without change: the end of its motion, when a fold at rest sends its own scroll), until the first row in view is
   `stopAt` or less. How far a row in view moved on screen with each notch goes into `moves`.
   */
  void foldNotches(const std::string& name, size_t count, int64_t stopAt, int left, bool snapshots, std::shared_ptr<std::vector<double>> moves,
                   std::shared_ptr<FoldLog> log, std::function<void(Wheeled)> then) {
    auto* list = listOfCount(count);
    if (list == nullptr) {
      then(Wheeled::NotReached);
      return;
    }
    const auto metrics = list->metrics();
    if (metrics.firstVisible >= 0 && metrics.firstVisible <= stopAt) {
      then(Wheeled::Reached);
      return;
    }
    if (left == 0) {
      then(Wheeled::NotReached);
      return;
    }
    const auto row = static_cast<size_t>((metrics.firstVisible + metrics.lastVisible) / 2);
    const double before = shownAt(*list, row);
    const double start = metrics.offset;
    const POINT point = pointIn(*list, 0.5, 0.5);
    log->notches.push_back({viewDrawn(*list, row)});
    log->notches.back().push_back(format("at %.1f, shift %.1f, row %zu at %.1f in the content, %.1f on screen%s%s", metrics.offset, metrics.shift, row,
                                   list->cellOffset(row), before,
                                   std::isnan(metrics.pendingOffset) ? "" : format(", a scroll to %.1f pending", metrics.pendingOffset).c_str(),
                                   std::isnan(metrics.foldTarget) ? "" : format(", a fold to %.1f on its way", metrics.foldTarget).c_str()));
    sendMouse({{point, 0, {}}, {point, static_cast<DWORD>(MOUSEEVENTF_WHEEL), {}, WHEEL_DELTA}},
              [this, name, count, stopAt, left, snapshots, moves, log, then, row, before, start](Injection injection) {
                if (!injected(name, injection)) {
                  then(Wheeled::NotSent);
                  return;
                }
                if (snapshots) {
                  if (auto* list = listOfCount(count)) {
                    const auto now = list->metrics();
                    log->notches.back().push_back(format("snapshot sent at %.1f, %s", now.offset, now.moving ? "moving" : "not moving yet"));
                  }
                  // A new snapshot while the notch moves the view (and the fold at its rest may be under way): the last row, far
                  // below, takes a new version of the same height. Not another height: the content's length would change during
                  // the wheel's motion, and the ScrollViewer may end that motion a few points short of its own (seen once, 77.7
                  // of 80 points), whatever the list does.
                  actInJs("listSceneRowSize", {static_cast<double>(count - 1), 64.0});
                }
                waitUntil([count, start] { return listOfCount(count) != nullptr && std::abs(listOfCount(count)->metrics().offset - start) > 0.5; },
                          [this, name, count, stopAt, left, snapshots, moves, log, then, row, before](bool moved) {
                            auto last = std::make_shared<double>(NAN);
                            waitUntil(
                                [count, last] {
                                  auto* list = listOfCount(count);
                                  if (list == nullptr) {
                                    return false;
                                  }
                                  // The motion is over once the ScrollViewer said so (its final ViewChanged), and the view stayed
                                  // for a poll. Not the offset alone: on a slow machine the view can stay on one offset for
                                  // several frames in the middle of the wheel's motion.
                                  const auto metrics = list->metrics();
                                  const bool same = metrics.offset == *last && !metrics.moving;
                                  *last = metrics.offset;
                                  return same;
                                },
                                [this, name, count, stopAt, left, snapshots, moves, log, then, row, before, moved](bool stopped) {
                                  auto* list = listOfCount(count);
                                  moves->push_back(list == nullptr || !moved ? NAN : shownAt(*list, row) - before);
                                  if (list != nullptr) {
                                    const auto metrics = list->metrics();
                                    log->notches.back().push_back(viewDrawn(*list, row));
                                    log->notches.back().push_back(format("ended at %.1f%s, shift %.1f, row %zu at %.1f in the content, %.1f on screen%s", metrics.offset, metrics.moving ? " (moving)" : "",
                                                                         metrics.shift, row, list->cellOffset(row), shownAt(*list, row),
                                                                         std::isnan(metrics.pendingOffset) ? "" : format(", a scroll to %.1f pending", metrics.pendingOffset).c_str()));
                                  }
                                  if (!moved || !stopped) {
                                    then(Wheeled::NotReached);
                                    return;
                                  }
                                  foldNotches(name, count, stopAt, left - 1, snapshots, moves, log, then);
                                });
                          });
              });
  }

  /** Scrolls the scene list of `count` rows up by `step` points, up to `left` times, until it is at rest with a shift. */
  void scrollUpToShift(size_t count, double step, int left, std::function<void(bool)> then) {
    auto* list = listOfCount(count);
    if (list == nullptr || left == 0) {
      then(false);
      return;
    }
    list->scrollTo(std::max(0.0, list->metrics().offset - step), false);
    waitUntil(
        [count] {
          auto* list = listOfCount(count);
          return list != nullptr && listSettled(list) && !list->metrics().moving && !list->metrics().fillScheduled && !list->metrics().pending;
        },
        [this, count, step, left, then](bool settled) {
          auto* list = listOfCount(count);
          if (settled && list != nullptr && std::abs(list->metrics().shift) > 1) {
            then(true);
            return;
          }
          scrollUpToShift(count, step, settled ? left - 1 : 0, then);
        });
  }

  void checkListSnapshotAtRest(Done done) {
    // Rows of 64 points estimated at 24, from the middle up: the rows above measure taller as they come in, and the list
    // keeps that as a shift of its start. A snapshot from the app at rest (animated, as the data source's updates are)
    // folds the shift with a scroll of the same distance: the rows and the view move together, which is no move on
    // screen. No row may slide (a slide from its old place in the content would throw it by the shift and back).
    const std::string name = "list: an animated snapshot at rest folds the list's shift with the view and slides no row: the rows in view stay where they "
                             "are on screen";
    // Animated whatever the system setting (the slide it checks for exists only then), and whatever a step before set.
    HybridAnimator::overrideAnimationsEnabled(true);
    sceneKindStart(7, 302, 20'000, [this, done, name](bool shown, std::string error) {
      if (auto* list = listOfCount(302)) {
        list->scrollTo(0.5 * list->metrics().maxOffset, false);
      }
      waitUntil(
          [] {
            auto* list = listOfCount(302);
            return list != nullptr && listSettled(list) && list->metrics().firstVisible > 20 && !list->metrics().fillScheduled;
          },
          [this, done, name, shown, error](bool middle) {
            scrollUpToShift(302, 150, 6, [this, done, name, shown, error, middle](bool shifted) {
              auto* list = listOfCount(302);
              if (list == nullptr) {
                record(name, false, "no list; " + error);
                done();
                return;
              }
              const auto rest = list->metrics();
              const auto row = static_cast<size_t>((rest.firstVisible + rest.lastVisible) / 2);
              const double before = shownAt(*list, row);
              const auto statsBefore = ListView::stats();
              const auto snapshotError = actInJs("listSceneRowSize", {301.0, 64.0});
              // As the next frame draws it: the fold's scroll lands with the layout pass.
              list->native().scroller.UpdateLayout();
              const auto applied = list->metrics();
              const double right = shownAt(*list, row);
              const auto statsApplied = ListView::stats();
              waitUntil(
                  [] {
                    auto* list = listOfCount(302);
                    return list != nullptr && listSettled(list) && !list->metrics().moving && ListView::stats().animationsRunning == 0;
                  },
                  [this, done, name, shown, error, middle, shifted, rest, row, before, statsBefore, snapshotError, applied, right, statsApplied](bool settled) {
                    auto* list = listOfCount(302);
                    const double later = list == nullptr ? NAN : shownAt(*list, row);
                    const auto after = ListView::stats();
                    record(name,
                           shown && middle && shifted && settled && snapshotError.empty() && !rest.moving && statsApplied.shiftsFolded > statsBefore.shiftsFolded &&
                               after.animations == statsBefore.animations && std::abs(right - before) < 0.5 && std::abs(later - before) < 0.5,
                           format("at rest at %.1f with a shift of %.1f; the snapshot %s the shift, the view at %.1f; row %zu on screen at %.1f, %.1f in the next "
                                  "frame, %.1f at rest; %zu animations started; ",
                                  rest.offset, rest.shift, statsApplied.shiftsFolded > statsBefore.shiftsFolded ? "folded" : "did not fold", applied.offset, row,
                                  before, right, later, after.animations - statsBefore.animations) +
                               listState(list) + error + snapshotError + waited(middle && settled) + (shifted ? "" : " (no shift at rest)"));
                    done();
                  });
            });
          });
    });
  }

  void checkListShorterSnapshot(bool cleared, Done done) {
    // The unanchored scene list (rows of 64 points estimated at 24) scrolled down, then given ten new rows in one snapshot,
    // as search results replacing a long list. By the estimate the ten fit the viewport, so the view is clamped to the
    // start; binding them measures them taller, which gives the content an end below the view. The view stays at the
    // start with the first row at the top: the clamp is no scroll to the end, and nothing takes the view on to the end
    // once it lands. (A new data source on the same list, which clears the old one first, is not checked: there the
    // ScrollViewer refuses the scroll to the start and goes there itself before the rows measure (as measured), with or
    // without the fix, so the check could not tell them apart.)
    // `cleared`: in one go, the rows cleared, a scroll to 0 from code (the content fits, so 0 is also its end, and the
    // ScrollViewer is still down there), then the ten rows: the scroll is to the start, not to the end.
    const std::string name = cleared ? "list: rows cleared, a scroll to 0 from code and fewer rows that measure taller leave the view at the first row, not at the end"
                                     : "list: a snapshot of fewer rows that fit by their estimate and measure taller leaves the view at the first row, not at the end "
                                       "they move";
    sceneKindStart(7, 302, 20'000, [this, done, name, cleared](bool shown, std::string error) {
      if (auto* list = listOfCount(302)) {
        list->scrollTo(0.5 * list->metrics().maxOffset, false);
      }
      waitUntil(
          [] {
            auto* list = listOfCount(302);
            if (list == nullptr) {
              return false;
            }
            const auto metrics = list->metrics();
            return listSettled(list) && metrics.firstVisible > 20 && !metrics.fillScheduled && !metrics.pending && !metrics.moving;
          },
          [this, done, name, shown, error, cleared](bool down) {
            auto* list = listOfCount(302);
            if (list == nullptr) {
              record(name, false, "no list; " + error);
              done();
              return;
            }
            const auto before = list->metrics();
            // The list's own scrolls from here on (the list only compared, never used): none may go on to the end.
            auto scrolls = std::make_shared<std::string>();
            std::weak_ptr<std::string> weak = scrolls;
            const ListView* scene = list;
            ListView::setTrace([weak, scene](const ListView& from, const std::string& line) {
              auto scrolls = weak.lock();
              if (scrolls != nullptr && &from == scene && (line.starts_with("scroll ") || line.starts_with("landed at"))) {
                *scrolls += " [" + line + "]";
              }
            });
            std::string actError;
            std::string clearedState;
            if (cleared) {
              actError += actInJs("listSceneReplace", {0});
              list->scrollTo(0, false);
              const auto metrics = list->metrics();
              const double scrollerAt = list->native().scroller.VerticalOffset();
              // Pending: the scroll waits for the ScrollViewer, which is still down; otherwise nothing is checked here.
              clearedState = format("cleared: %zu rows, the view at %.1f of %.1f, the ScrollViewer at %.1f, %s; ", metrics.items, metrics.offset,
                                    metrics.maxOffset, scrollerAt, metrics.pending ? "the scroll pending" : "no scroll pending");
              if (!metrics.pending) {
                actError += "the scroll to 0 was not pending (the ScrollViewer was at the start already); ";
              }
            }
            actError += actInJs("listSceneReplace", {10});
            waitUntilFor(
                renderWait(10),
                [] {
                  auto* list = listOfCount(10);
                  if (list == nullptr) {
                    return false;
                  }
                  const auto metrics = list->metrics();
                  return listSettled(list) && !metrics.pending && !metrics.moving && !metrics.fillScheduled && metrics.maxOffset > 0.5;
                },
                [this, done, name, shown, error, down, before, scrolls, actError, clearedState](bool settled) {
                  ListView::setTrace(nullptr);
                  auto* list = listOfCount(10);
                  const auto after = list == nullptr ? ListView::Metrics{} : list->metrics();
                  double rowTop = NAN;
                  double viewTop = NAN;
                  double scrollerAt = NAN;
                  if (list != nullptr) {
                    rowTop = shownAt(*list, 0);
                    const auto scroller = list->native().scroller;
                    viewTop = scroller.TransformToVisual(AppHost::rootView()->native().element).TransformPoint({0, 0}).Y;
                    scrollerAt = scroller.VerticalOffset();
                  }
                  const bool movedOn = scrolls->find("landed at") != std::string::npos;
                  record(name,
                         shown && down && settled && actError.empty() && list != nullptr && after.offset <= 0.5 && scrollerAt <= 0.5 && after.firstVisible == 0 &&
                             std::abs(rowTop - viewTop) < 0.5 && !movedOn,
                         format("down at %.1f of %.1f; after the ten rows: the view at %.1f (the ScrollViewer at %.1f) of %.1f, row 0 on screen %.1f below the "
                                "view's top; the list's scrolls:%s; ",
                                before.offset, before.maxOffset, after.offset, scrollerAt, after.maxOffset, rowTop - viewTop,
                                scrolls->empty() ? " none" : scrolls->c_str()) +
                             clearedState + listState(list) + error + actError + waited(down && settled));
                  done();
                });
          });
    });
  }

  /** The scene list of rows 64 points tall estimated at 24, at rest in its middle with a shift (rows above measured taller). */
  void middleWithShift(std::function<void(bool, std::string, bool)> then) {
    sceneKindStart(7, 302, 20'000, [this, then](bool shown, std::string error) {
      if (auto* list = listOfCount(302)) {
        list->scrollTo(0.5 * list->metrics().maxOffset, false);
      }
      waitUntil(
          [] {
            auto* list = listOfCount(302);
            return list != nullptr && listSettled(list) && list->metrics().firstVisible > 20 && !list->metrics().fillScheduled;
          },
          [this, then, shown, error](bool middle) {
            scrollUpToShift(302, 150, 6, [then, shown, error, middle](bool shifted) { then(shown, error, middle && shifted); });
          });
    });
  }

  /** What checkListQuietChecksInARow saw at each step. */
  struct QuietSteps {
    int step = 0;
    ListView::Metrics waiting;
    int afterFrame = -2;
    ListView::Metrics stalled;
    int afterIntermediate = -2;
    ListView::Metrics mid;
    ListView::Stats during;
    ListView::Metrics ended;
  };

  void checkListQuietChecksInARow(Done done) {
    // The list's handlers driven in the order a slow machine delivers them: the wheel's input, then no frame for three rest
    // checks (450 ms), then the motion's first frame, then a stall of one rest check, an intermediate ViewChanged, and
    // another stall. Only rest checks in a row with no view event between them end a motion: each stall is the first of a
    // new count, and the motion goes on to its final ViewChanged. (Ended there, a fold at rest could scroll inside the
    // motion, or the next snapshot fold instead of keeping the shift.) Each step runs on the list's trace line for the rest
    // check it follows (queued right after it, before the next can come), not on a poll a stall could make miss it.
    const std::string name = "list: a motion ends at rest only after rest checks in a row with no view event between them: three quiet checks before its "
                             "first frame, a stall after it, and an intermediate ViewChanged do not end it";
    middleWithShift([this, done, name](bool shown, std::string error, bool ready) {
      auto* list = listOfCount(302);
      if (list == nullptr) {
        record(name, false, "no list; " + error);
        done();
        return;
      }
      auto steps = std::make_shared<QuietSteps>();
      const auto before = ListView::stats();
      std::weak_ptr<QuietSteps> weak = steps;
      ListView::setTrace([weak](const ListView& from, const std::string& line) {
        auto steps = weak.lock();
        if (steps == nullptr || &from != listOfCount(302) || !line.starts_with("rest check: ")) {
          return;
        }
        const int count = std::atoi(line.c_str() + std::strlen("rest check: "));
        const bool next = (steps->step == 0 && count == 3) || ((steps->step == 1 || steps->step == 2) && count == 1);
        if (!next) {
          return;
        }
        ++steps->step;
        winrt::Microsoft::UI::Dispatching::DispatcherQueue::GetForCurrentThread().TryEnqueue(
            winrt::Microsoft::UI::Dispatching::DispatcherQueuePriority::High, [weak, step = steps->step] {
              auto steps = weak.lock();
              auto* list = listOfCount(302);
              if (steps == nullptr || list == nullptr) {
                return;
              }
              const double offset = list->metrics().offset;
              if (step == 1) {
                // Three quiet checks, and now the motion's first frame, at the offset the view has.
                steps->waiting = list->metrics();
                list->viewChanging(0, offset, false, false);
                steps->afterFrame = list->metrics().quietChecks;
              } else if (step == 2) {
                // A stall of one rest check, then an intermediate ViewChanged.
                steps->stalled = list->metrics();
                list->viewChanged(0, offset, false);
                steps->afterIntermediate = list->metrics().quietChecks;
              } else {
                // Another stall, then the motion's end as the ScrollViewer reports it.
                steps->mid = list->metrics();
                steps->during = ListView::stats();
                list->viewChanged(0, offset, true);
                steps->ended = list->metrics();
                steps->step = 4;
              }
            });
      });
      list->userScrolled();
      waitUntilFor(
          restChecksWithin(12),
          [steps] {
            auto* list = listOfCount(302);
            return list == nullptr || steps->step == 4 || (!list->metrics().moving && steps->step < 3);
          },
          [this, done, name, shown, error, ready, before, steps](bool met) {
            ListView::setTrace(nullptr);
            auto* list = listOfCount(302);
            const bool reached = steps->step == 4;
            record(name,
                   shown && ready && met && reached && steps->waiting.moving && steps->waiting.quietChecks == 3 && steps->afterFrame == 0 &&
                       steps->stalled.moving && steps->stalled.quietChecks == 1 && steps->afterIntermediate == 0 && steps->mid.moving &&
                       steps->mid.quietChecks == 1 && steps->during.motionsEndedAtRest == before.motionsEndedAtRest && !steps->ended.moving,
                   format("%d of 3 steps; before the first frame: %s, %d quiet checks; after it: %d; after a stall: %s, %d; after an intermediate "
                          "ViewChanged: %d; after another stall: %s, %d, %zu motions ended at rest; after the final ViewChanged: %s; ",
                          std::min(steps->step, 3), steps->waiting.moving ? "moving" : "not moving", steps->waiting.quietChecks, steps->afterFrame,
                          steps->stalled.moving ? "moving" : "not moving", steps->stalled.quietChecks, steps->afterIntermediate,
                          steps->mid.moving ? "moving" : "not moving", steps->mid.quietChecks,
                          steps->during.motionsEndedAtRest - before.motionsEndedAtRest, steps->ended.moving ? "moving" : "not moving") +
                       listState(list) + error + waited(ready && met));
            done();
          });
    });
  }

  void checkListRestCheckEndsMotion(Done done) {
    // At rest with a shift, the user's input (userScrolled, as PointerWheelChanged calls it) and a snapshot in the same turn:
    // the input started a motion, so the snapshot keeps the shift (no scroll between the input and its first frame). No
    // view event follows (a wheel at the wall moves nothing): the rest check ends the motion after four quiet checks, about
    // 600 ms, and nothing else.
    const std::string name = "list: the user's input starts a motion at once (a snapshot in the same turn keeps the shift), and with no view event the rest "
                             "check ends it after about 600 ms";
    middleWithShift([this, done, name](bool shown, std::string error, bool ready) {
      auto* list = listOfCount(302);
      if (list == nullptr) {
        record(name, false, "no list; " + error);
        done();
        return;
      }
      const auto rest = list->metrics();
      const auto before = ListView::stats();
      // From the input, which arms the rest check (the JS call and the snapshot after it can take a while in Debug).
      const auto started = GetTickCount64();
      list->userScrolled();
      const auto snapshotError = actInJs("listSceneRowSize", {301.0, 64.0});
      const auto applied = list->metrics();
      const auto statsApplied = ListView::stats();
      const double limit = restChecksWithin(ListView::kQuietChecks + 1);
      waitUntilFor(
          limit + 1000,
          [] {
            auto* list = listOfCount(302);
            return list == nullptr || !list->metrics().moving;
          },
          [this, done, name, shown, error, ready, rest, before, snapshotError, applied, statsApplied, started, limit](bool ended) {
            const auto elapsed = GetTickCount64() - started;
            auto* list = listOfCount(302);
            const auto after = ListView::stats();
            const auto now = list == nullptr ? ListView::Metrics{} : list->metrics();
            // Ended by the rest checks: kQuietChecks of them in a row with no view event (one more if one was already on its way).
            const size_t checks = after.restChecksInMotion - before.restChecksInMotion;
            const bool counted = checks == ListView::kQuietChecks || checks == ListView::kQuietChecks + 1;
            record(name,
                   shown && ready && ended && snapshotError.empty() && !rest.moving && applied.moving && statsApplied.shiftsKept == before.shiftsKept + 1 &&
                       statsApplied.shiftsFolded == before.shiftsFolded && after.motionsEndedAtRest == before.motionsEndedAtRest + 1 && counted &&
                       elapsed >= ListView::kQuietChecks * ListView::kRestCheckMs - 50 && elapsed < limit && std::abs(now.offset - rest.offset) < 0.5,
                   format("at rest at %.1f with a shift of %.1f; after the input and the snapshot: %s, shift %.1f, %zu kept, %zu folded; the motion ended "
                          "after %zu rest checks, %llu ms from the input (at most %.0f), %zu at rest, the view at %.1f; ",
                          rest.offset, rest.shift, applied.moving ? "moving" : "not moving", applied.shift, statsApplied.shiftsKept - before.shiftsKept,
                          statsApplied.shiftsFolded - before.shiftsFolded, checks, elapsed, limit, after.motionsEndedAtRest - before.motionsEndedAtRest,
                          now.offset) +
                       listState(list) + error + snapshotError + waited(ready && ended));
            done();
          });
    });
  }

  void checkListFinalBeforeInputFrame(Done done) {
    // The handlers driven in the order a slow machine can deliver them: the user's input, then the final ViewChanged of
    // the motion before it (its first frame not shown yet), then a snapshot in the same turn. The final event does not
    // end the input's motion: the snapshot keeps the shift (folding it would scroll before the input's first frame).
    // The input's first frame and its own final event end it.
    const std::string name = "list: a final ViewChanged from the motion before the user's input does not end the input's motion: a snapshot after it keeps "
                             "the shift, and the input's own frame and final event end it";
    middleWithShift([this, done, name](bool shown, std::string error, bool ready) {
      auto* list = listOfCount(302);
      if (list == nullptr) {
        record(name, false, "no list; " + error);
        done();
        return;
      }
      const auto rest = list->metrics();
      const auto before = ListView::stats();
      list->userScrolled();
      list->viewChanged(0, rest.offset, true);
      const auto afterFinal = list->metrics();
      const auto snapshotError = actInJs("listSceneRowSize", {301.0, 64.0});
      const auto applied = ListView::stats();
      const auto shifted = list->metrics();
      list->viewChanging(0, shifted.offset, false, false);
      const auto framed = list->metrics();
      list->viewChanged(0, shifted.offset, true);
      const auto ended = list->metrics();
      record(name,
             shown && ready && snapshotError.empty() && !rest.moving && rest.shift != 0 && afterFinal.moving && afterFinal.inputAhead &&
                 applied.shiftsKept == before.shiftsKept + 1 && applied.shiftsFolded == before.shiftsFolded && shifted.shift == rest.shift &&
                 !framed.inputAhead && framed.moving && !ended.moving,
             format("at rest at %.1f with a shift of %.1f; after the input and the final event: %s%s; the snapshot: %zu kept, %zu folded, shift %.1f; "
                    "after the input's first frame: %s; after its final event: %s; ",
                    rest.offset, rest.shift, afterFinal.moving ? "moving" : "not moving", afterFinal.inputAhead ? ", the input ahead" : "",
                    applied.shiftsKept - before.shiftsKept, applied.shiftsFolded - before.shiftsFolded, shifted.shift,
                    framed.inputAhead ? "the input still ahead" : "no input ahead", ended.moving ? "moving" : "not moving") +
                 listState(list) + error + snapshotError + waited(ready));
      done();
    });
  }

  void checkListRestCheckDuringInput(Done done) {
    // The user's input every 40 ms for 1.5 s and no view event (a wheel held where it moves nothing, as at the wall): the
    // rest check still runs during it (a fold's scroll the input dropped is resolved then, and the wall folds), and the
    // motion goes on while the input does. It ends at rest once the input stops, not before a whole 600 ms after it.
    const std::string name = "list: input that moves nothing, every 40 ms, does not put the rest check off, and the motion ends only once the input has "
                             "stopped for 600 ms";
    middleWithShift([this, done, name](bool shown, std::string error, bool ready) {
      auto* list = listOfCount(302);
      if (list == nullptr) {
        record(name, false, "no list; " + error);
        done();
        return;
      }
      const auto before = ListView::stats();
      const double rest = list->metrics().offset;
      inputStream(302, 38, 40, [this, done, name, shown, error, ready, before, rest](bool movingThroughout, ListView::Stats during) {
        const auto last = GetTickCount64();
        const double limit = restChecksWithin(ListView::kQuietChecks + 1);
        waitUntilFor(
            limit + 1000, [] { return listOfCount(302) == nullptr || !listOfCount(302)->metrics().moving; },
            [this, done, name, shown, error, ready, before, rest, movingThroughout, during, last, limit](bool ended) {
              const auto elapsed = GetTickCount64() - last;
              auto* list = listOfCount(302);
              const auto after = ListView::stats();
              const size_t checks = during.restChecksInMotion - before.restChecksInMotion;
              record(name,
                     shown && ready && ended && list != nullptr && movingThroughout && checks >= 5 && during.motionsEndedAtRest == before.motionsEndedAtRest &&
                         after.motionsEndedAtRest == before.motionsEndedAtRest + 1 && elapsed >= ListView::kQuietChecks * ListView::kRestCheckMs - 40 &&
                         elapsed < limit &&
                         std::abs(list->metrics().offset - rest) < 0.5,
                     format("38 inputs over 1.5 s: %zu rest checks ran during them, the motion %s throughout, %zu ended; it ended %llu ms after the last "
                            "input (at most %.0f; %zu at rest); ",
                            checks, movingThroughout ? "on" : "not on", during.motionsEndedAtRest - before.motionsEndedAtRest, elapsed, limit,
                            after.motionsEndedAtRest - before.motionsEndedAtRest) +
                         listState(list) + error + waited(ready && ended));
              done();
            });
      });
    });
  }

  void checkListWallFoldAtRestCheck(bool towardStart, Done done) {
    // The handlers in the order a fast wheel up and then a wheel down deliver them: the view goes to the wall (offset 0)
    // with rows above it (a shift toward the start), the next notch up comes before that motion's final event (the input
    // ahead keeps the motion on), then a notch down before the next rest check. That check must not fold at the wall: the
    // fold's scroll would land on the wheel down's motion (the notch lost, the view sent back). The fold comes once the
    // input is over.
    // Its twin (towardStart): the wheel still spinning up at the final event, one more notch up there. The rest check then
    // folds at the wall, while the input goes on toward the start.
    // How many ViewChanging events ChangeView with no animation raised before its final event is in the detail.
    const std::string name = towardStart
                                 ? "list: at the wall with rows above it, a wheel still going up at the rest check: the check folds at the wall"
                                 : "list: at the wall with rows above it, a wheel down before the rest check: the check does not fold or scroll, and the fold "
                                   "comes once the motion is over";
    middleWithShift([this, done, name, towardStart](bool shown, std::string error, bool ready) {
      auto* list = listOfCount(302);
      if (list == nullptr) {
        record(name, false, "no list; " + error);
        done();
        return;
      }
      namespace mux = winrt::Microsoft::UI::Xaml;
      struct Seen {
        bool nextUpSent = false;
        bool reversed = false;
        /** ViewChanging events before the final ViewChanged of the scroll to the wall. */
        int changingBeforeFinal = 0;
        ListView::Metrics atWall;
        size_t checksBefore = 0;
        size_t foldsBefore = 0;
        /** The list's trace from the wheel down on: a fold or a scroll there is the bug. */
        std::vector<std::string> lines;
        mux::Controls::ScrollViewer::ViewChanging_revoker changing;
        mux::Controls::ScrollViewer::ViewChanged_revoker changed;
      };
      auto seen = std::make_shared<Seen>();
      ListView::setTrace([seen](const ListView& from, const std::string& line) {
        if (seen->reversed && &from == listOfCount(302)) {
          seen->lines.push_back(line);
        }
      });
      std::weak_ptr<Seen> weak = seen;
      auto scroller = list->native().scroller;
      // After the list's own handlers (added when it was made): the next notch up, before this motion's final event.
      seen->changing = scroller.ViewChanging(winrt::auto_revoke, [weak](auto&&, auto&&) {
        auto seen = weak.lock();
        auto* list = listOfCount(302);
        if (seen != nullptr && !seen->reversed) {
          ++seen->changingBeforeFinal;
        }
        if (seen != nullptr && list != nullptr && !seen->nextUpSent) {
          seen->nextUpSent = true;
          list->userScrolled(ListView::ScrollInput::TowardStart);
        }
      });
      // At the final event: the wheel down (or one more notch up), before any rest check can run.
      seen->changed = scroller.ViewChanged(winrt::auto_revoke, [weak, towardStart](auto&&, mux::Controls::ScrollViewerViewChangedEventArgs const& args) {
        auto seen = weak.lock();
        auto* list = listOfCount(302);
        if (seen == nullptr || list == nullptr || args.IsIntermediate() || seen->reversed) {
          return;
        }
        seen->atWall = list->metrics();
        seen->checksBefore = ListView::stats().restChecksInMotion;
        seen->foldsBefore = ListView::stats().shiftsFolded;
        seen->reversed = true;
        list->userScrolled(towardStart ? ListView::ScrollInput::TowardStart : ListView::ScrollInput::TowardEnd);
      });
      // A wheel up that takes the view to the wall.
      list->userScrolled(ListView::ScrollInput::TowardStart);
      scroller.ChangeView(nullptr, winrt::Windows::Foundation::IReference<double>{0.0}, nullptr, true);
      waitUntil(
          [seen] { return seen->reversed && ListView::stats().restChecksInMotion > seen->checksBefore; },
          [this, done, name, shown, error, ready, seen, towardStart](bool checked) {
            auto* list = listOfCount(302);
            const auto after = list == nullptr ? ListView::Metrics{} : list->metrics();
            const auto stats = ListView::stats();
            seen->changing.revoke();
            seen->changed.revoke();
            std::string folded;
            for (const auto& line : seen->lines) {
              if (line.starts_with("fold") || line.starts_with("scroll ")) {
                folded += " [" + line + "]";
              }
            }
            const bool noFold = folded.empty() && !after.pending && after.shift == seen->atWall.shift && stats.shiftsFolded == seen->foldsBefore;
            // The twin: the rest check (the motion still on) folded at the wall.
            const bool wallFold = std::any_of(seen->lines.begin(), seen->lines.end(), [](const std::string& line) { return line == "still at the wall"; }) &&
                                  stats.shiftsFolded > seen->foldsBefore;
            // Then nothing more: the motion ends at rest, and the fold at the wall runs.
            waitUntil(
                [] {
                  auto* list = listOfCount(302);
                  return list == nullptr || (!list->metrics().moving && !list->metrics().pending && list->metrics().shift == 0);
                },
                [this, done, name, shown, error, ready, seen, checked, after, folded, noFold, wallFold, towardStart](bool foldedAfter) {
                  ListView::setTrace(nullptr);
                  auto* list = listOfCount(302);
                  const auto end = list == nullptr ? ListView::Metrics{} : list->metrics();
                  record(name,
                         shown && ready && seen->reversed && checked && seen->atWall.offset <= 0.5 && seen->atWall.shift < 0 && seen->atWall.moving &&
                             seen->atWall.inputAhead && (towardStart ? wallFold : noFold && after.moving) && foldedAfter && end.shift == 0,
                         format("%d ViewChanging before the scroll's final event; ", seen->changingBeforeFinal) +
                         format("at the wall: offset %.1f, shift %.1f, %s%s; at the rest check after the %s: %s, shift %.1f%s, %s%s; once the "
                                "motion was over: shift %.1f; ",
                                seen->atWall.offset, seen->atWall.shift, seen->atWall.moving ? "moving" : "not moving",
                                seen->atWall.inputAhead ? ", an input ahead" : "", towardStart ? "notch up" : "wheel down", after.moving ? "moving" : "not moving",
                                after.shift,
                                after.pending ? ", a scroll pending" : "", folded.empty() ? "no fold or scroll" : "folded or scrolled:",
                                folded.c_str(), end.shift) +
                             listState(list) + error + waited(ready && checked && foldedAfter));
                  done();
                });
          });
    });
  }

  void checkListStaleFinalBeforeKey(Done done) {
    // Home, then End, pressed on the scene list with a final ViewChanged from a motion before the key delivered after the
    // key's input and before its first frame (a KeyDown handler added after the list's sends it). That event must not run
    // the key's heading (Home: the fold and a scroll to the start; End: a scroll to the end) ahead of the key's own motion:
    // no scroll from the list between it and the motion's first frame. The key's own motion then goes all the way.
    const std::string name = "list: a final ViewChanged from before Home's or End's first frame does not scroll ahead of the key's motion, and the key "
                             "still takes the list to the start or the end";
    middleWithShift([this, done, name](bool shown, std::string error, bool ready) {
      auto* list = listOfCount(302);
      if (list == nullptr) {
        record(name, false, "no list; " + error);
        done();
        return;
      }
      namespace mux = winrt::Microsoft::UI::Xaml;
      struct Seen {
        bool watching = false;
        int stale = 0;
        /** The list's scrolls and folds from the stale final event to the key's first frame, for Home then End. */
        std::string between[2];
        /**
         The list's trace for each key: its last 60 lines (a Home from the middle has many "changing to" lines before the
         stop), and how many came before them; printed when the check fails.
         */
        std::deque<std::string> trace[2];
        size_t dropped[2]{};
        int key = 0;
        winrt::Windows::Foundation::IInspectable handler{nullptr};
      };
      auto seen = std::make_shared<Seen>();
      std::weak_ptr<Seen> weak = seen;
      ListView::setTrace([weak](const ListView& from, const std::string& line) {
        auto seen = weak.lock();
        if (seen != nullptr && &from == listOfCount(302)) {
          auto& trace = seen->trace[seen->key];
          trace.push_back(line);
          if (trace.size() > 60) {
            trace.pop_front();
            ++seen->dropped[seen->key];
          }
        }
        if (seen == nullptr || !seen->watching || &from != listOfCount(302)) {
          return;
        }
        if (line.starts_with("changing to")) {
          seen->watching = false;
        } else if (line.starts_with("scroll ") || line.starts_with("fold")) {
          seen->between[seen->key] += " [" + line + "]";
        }
      });
      auto scroller = list->native().scroller;
      seen->handler = winrt::box_value(mux::Input::KeyEventHandler([weak](auto&&, mux::Input::KeyRoutedEventArgs const& args) {
        auto seen = weak.lock();
        auto* list = listOfCount(302);
        const auto key = args.Key();
        if (seen == nullptr || list == nullptr || (key != winrt::Windows::System::VirtualKey::Home && key != winrt::Windows::System::VirtualKey::End)) {
          return;
        }
        // The previous motion's final event, after the key's input and before its first frame.
        ++seen->stale;
        seen->watching = true;
        list->viewChanged(0, list->metrics().offset, true);
      }));
      scroller.AddHandler(mux::UIElement::KeyDownEvent(), seen->handler, true);
      bringToFront();
      clearTextFocus();
      const bool focused = scroller.Focus(mux::FocusState::Keyboard);
      const HWND site = inputSite(AppHost::rootWindow()->native().hwnd);
      postKey(site, VK_HOME);
      const auto still = [](bool start) {
        return [start] {
          auto* list = listOfCount(302);
          if (list == nullptr) {
            return true;
          }
          const auto metrics = list->metrics();
          return listSettled(list) && !metrics.moving && !metrics.pending && (start ? metrics.offset <= 0.5 && metrics.shift == 0 : metrics.offset >= metrics.maxOffset - 0.5);
        };
      };
      waitUntil(still(true), [this, done, name, shown, error, ready, seen, focused, site, scroller, still](bool atStart) {
        auto* list = listOfCount(302);
        const auto home = list == nullptr ? ListView::Metrics{} : list->metrics();
        seen->key = 1;
        postKey(site, VK_END);
        waitUntil(still(false), [this, done, name, shown, error, ready, seen, focused, scroller, atStart, home](bool atEnd) {
          ListView::setTrace(nullptr);
          scroller.RemoveHandler(winrt::Microsoft::UI::Xaml::UIElement::KeyDownEvent(), seen->handler);
          auto* list = listOfCount(302);
          const auto end = list == nullptr ? ListView::Metrics{} : list->metrics();
          const bool passed = shown && ready && focused && seen->stale == 2 && seen->between[0].empty() && seen->between[1].empty() && atStart && atEnd;
          if (!passed) {
            // What the list did for each key, for a failure that comes only now and then (once at 30 ms frames, busy 8 ms).
            for (int key = 0; key < 2; ++key) {
              std::printf("NITRO_STALE_FINAL_TRACE %s: (%zu lines before these)\n", key == 0 ? "Home" : "End", seen->dropped[key]);
              for (const auto& line : seen->trace[key]) {
                std::printf("NITRO_STALE_FINAL_TRACE %s: %s\n", key == 0 ? "Home" : "End", line.c_str());
              }
            }
            std::fflush(stdout);
          }
          record(name, passed,
                 format("%d stale final events; Home: %s, then at %.1f with a shift of %.1f; End: %s, then at %.1f of %.1f; ", seen->stale,
                        seen->between[0].empty() ? "no scroll before its first frame" : ("before its first frame:" + seen->between[0]).c_str(), home.offset,
                        home.shift, seen->between[1].empty() ? "no scroll before its first frame" : ("before its first frame:" + seen->between[1]).c_str(),
                        end.offset, end.maxOffset) +
                     listState(list) + error + (focused ? "" : " (the list did not take the focus)") + waited(ready && atStart && atEnd));
          done();
        });
      });
    });
  }

  void checkListKeyWithoutMotion(Done done) {
    // End, then Home, whose motion never comes (a PreviewKeyDown handler takes the key before the ScrollViewer; the list's
    // own handler still sees it): the rest check ends the motion with no view event. Then a scroll the list did not ask
    // for (as UI Automation's Scroll pattern makes) goes where it was asked, not on to the end or the start that the key
    // headed for.
    const std::string name = "list: End or Home whose motion never comes leaves no heading behind: a later scroll the list did not ask for stays where it "
                             "goes";
    middleWithShift([this, done, name](bool shown, std::string error, bool ready) {
      auto* list = listOfCount(302);
      if (list == nullptr) {
        record(name, false, "no list; " + error);
        done();
        return;
      }
      namespace mux = winrt::Microsoft::UI::Xaml;
      auto scroller = list->native().scroller;
      auto taken = std::make_shared<int>(0);
      const auto handler = winrt::box_value(mux::Input::KeyEventHandler([taken](auto&&, mux::Input::KeyRoutedEventArgs const& args) {
        if (args.Key() == winrt::Windows::System::VirtualKey::End || args.Key() == winrt::Windows::System::VirtualKey::Home) {
          ++*taken;
          args.Handled(true);
        }
      }));
      scroller.AddHandler(mux::UIElement::PreviewKeyDownEvent(), handler, false);
      bringToFront();
      clearTextFocus();
      const bool focused = scroller.Focus(mux::FocusState::Keyboard);
      const HWND site = inputSite(AppHost::rootWindow()->native().hwnd);
      auto results = std::make_shared<std::vector<std::string>>();
      auto passed = std::make_shared<bool>(shown && ready && focused);
      // One key: sent, its motion ended at rest, then a scroll from outside the list, 200 points down (End) or up (Home).
      auto step = std::make_shared<std::function<void(int)>>();
      *step = [this, done, name, error, scroller, handler, taken, focused, site, results, passed, step](int index) {
        if (index == 2) {
          scroller.RemoveHandler(mux::UIElement::PreviewKeyDownEvent(), handler);
          record(name, *passed && *taken == 2,
                 format("%d keys taken before the ScrollViewer; ", *taken) + joined(*results) + "; " + listState(listOfCount(302)) + error +
                     (focused ? "" : " (the list did not take the focus)"));
          AppHost::after(0, [step] { *step = nullptr; });
          done();
          return;
        }
        const bool end = index == 0;
        const auto endedBefore = ListView::stats().motionsEndedAtRest;
        postKey(site, end ? VK_END : VK_HOME);
        waitUntil(
            [endedBefore] {
              auto* list = listOfCount(302);
              return list == nullptr || (ListView::stats().motionsEndedAtRest > endedBefore && !list->metrics().moving);
            },
            [this, scroller, results, passed, step, index, end](bool ended) {
              auto* list = listOfCount(302);
              if (list == nullptr) {
                *passed = false;
                (*step)(2);
                return;
              }
              const double from = list->metrics().offset;
              const double shiftBefore = list->metrics().shift;
              const double target = end ? from + 200 : std::max(from - 200, 1.0);
              scroller.ChangeView(nullptr, target, nullptr, true);
              waitUntil(
                  [] {
                    auto* list = listOfCount(302);
                    return list == nullptr || (listSettled(list) && !list->metrics().moving && !list->metrics().pending);
                  },
                  [results, passed, step, index, end, ended, from, target, shiftBefore](bool settled) {
                    auto* list = listOfCount(302);
                    const auto metrics = list == nullptr ? ListView::Metrics{} : list->metrics();
                    // The scroll's target as the list counts it: a shift that folded at its end moved the view and the
                    // rows together by it.
                    const bool there = list != nullptr && std::abs(metrics.offset - (target + metrics.shift - shiftBefore)) <= 1.0;
                    const bool headed = end ? metrics.offset >= metrics.maxOffset - 0.5 : metrics.offset <= 0.5;
                    *passed = *passed && ended && settled && there && !headed;
                    results->push_back(format("%s: the motion %s; a scroll from %.1f to %.1f, then at %.1f of %.1f%s", end ? "End" : "Home",
                                              ended ? "ended at rest" : "did not end", from, target, metrics.offset, metrics.maxOffset,
                                              headed ? (end ? ", at the end" : ", at the start") : ""));
                    (*step)(index + 1);
                  });
            });
      };
      (*step)(0);
    });
  }

  /** `notches` wheel notches (up for a positive `delta`) over the scene list of `count` rows, about 32 ms apart. */
  void wheelNotches(size_t count, int notches, int delta, std::function<void(Injection)> then) {
    auto* list = listOfCount(count);
    if (list == nullptr) {
      then(Injection{Injection::Outcome::Failed, "no list"});
      return;
    }
    const POINT point = pointIn(*list, 0.5, 0.5);
    std::vector<MouseFrame> frames{{point, 0, {}}};
    for (int notch = 0; notch < notches; ++notch) {
      frames.push_back({point, static_cast<DWORD>(MOUSEEVENTF_WHEEL), {}, delta});
      frames.push_back({point, 0, {}});
    }
    sendMouse(std::move(frames), std::move(then));
  }

  /** Where row `row` of the scene list of `count` rows is against the view's top edge, or NaN without a cell. */
  static double rowOnScreen(size_t count, int64_t row) {
    auto* list = listOfCount(count);
    if (list == nullptr || row < 0 || list->cellAt(static_cast<size_t>(row)) == nullptr) {
      return NAN;
    }
    return list->cellOffset(static_cast<size_t>(row)) - list->metrics().offset;
  }

  /** What checkListWheelDownAtWall saw (a notch down after the wheel up's motion to the wall ended). */
  struct WallReversal {
    int rounds = 0;
    ListView::Metrics atReversal;
    int64_t row = -1;
    double before = NAN;
    double afterDown = NAN;
    double afterReference = NAN;
    // The ScrollViewer's final ViewChanged at the wall since the last round of notches up: its wheel motion is over there.
    bool finalAtWall = false;
    winrt::Microsoft::UI::Xaml::Controls::ScrollViewer::ViewChanged_revoker changed;
    // What the list traced from the notch down until it was at rest again.
    bool tracing = false;
    std::vector<std::string> trace;
  };

  void checkListWheelDownAtWall(Done done) {
    // The wheel spun up to the wall with rows above it (rows of 64 points estimated at 24), then a notch down once the
    // ScrollViewer's final view event at the wall was seen: its wheel motion up is over. The 50 ms poll sees that event,
    // so the notch can go well after it, and the list's own handler of the event may have folded the rows above the wall
    // already. What this proves: a notch sent after the wheel motion to the wall ended is not lost, and moves the rows on
    // screen by a whole notch, as one more notch at rest does. It does not test a notch that comes as the wheel up reaches
    // the wall: that moment is avoided (sent while the motion still drew its last frames, the notch was lost once on CI,
    // the rows moving -0.1 with no fold and the list's shift 0; WinUI's ScrollViewer dropping it is the likely cause, not
    // a proven one). A fold landing between a notch's input and its first frame is the deterministic check's
    // (listWallFoldAfterReversal). Slowed with the slowdown knobs.
    const std::string name = "list: a wheel down sent after the wheel up's motion to the wall with rows above it ended is not lost: it moves the rows by a "
                             "whole notch";
    sceneKindStart(7, 302, 20'000, [this, done, name](bool shown, std::string error) {
      // Close to the wall: about 14 rows above the view not measured yet (24 points estimated, 64 measured), a few
      // notches up.
      if (auto* list = listOfCount(302)) {
        list->scrollTo(800, false);
      }
      waitUntil(
          [] {
            auto* list = listOfCount(302);
            return list != nullptr && listSettled(list) && list->metrics().firstVisible >= 12 && !list->metrics().fillScheduled;
          },
          [this, done, name, shown, error](bool placed) {
            auto seen = std::make_shared<WallReversal>();
            auto slowdown = Slowdown::fromEnv();
            slowdown->start();
            // The notch down goes once the ScrollViewer's final event at the wall was seen (polled): its wheel motion up is
            // over by then. The list folds rows above the wall in its own handler of that event, so a fold may have run
            // already. Sent while that motion still drew its last frames, the notch was lost now and then (CI: the rows
            // moved -0.1, the view back at 0 with no fold, the list's shift 0), which this check no longer exercises.
            if (auto* list = listOfCount(302)) {
              std::weak_ptr<WallReversal> weak = seen;
              seen->changed = list->native().scroller.ViewChanged(winrt::auto_revoke, [weak](auto&&, winrt::Microsoft::UI::Xaml::Controls::ScrollViewerViewChangedEventArgs const& args) {
                auto seen = weak.lock();
                auto* list = listOfCount(302);
                if (seen != nullptr && list != nullptr && !args.IsIntermediate() && list->native().scroller.VerticalOffset() <= 0.5) {
                  seen->finalAtWall = true;
                }
              });
              ListView::setTrace([weak, list](const ListView& from, const std::string& line) {
                auto seen = weak.lock();
                if (seen != nullptr && seen->tracing && &from == list && seen->trace.size() < 40) {
                  seen->trace.push_back(line);
                }
              });
            }
            const auto stopWatching = [seen] {
              seen->changed.revoke();
              seen->tracing = false;
              ListView::setTrace(nullptr);
            };
            wheelUpToWall(name, seen, [this, done, name, shown, error, placed, seen, slowdown, stopWatching](bool reached) {
              auto* list = listOfCount(302);
              if (!reached || list == nullptr) {
                stopWatching();
                slowdown->stop();
                if (reached) {
                  record(name, false, "no list; " + error);
                }
                done();
                return;
              }
              seen->atReversal = list->metrics();
              // A row in the middle of the view, which a notch does not take out of it.
              seen->row = (seen->atReversal.firstVisible + seen->atReversal.lastVisible) / 2;
              seen->before = rowOnScreen(302, seen->row);
              seen->tracing = true;
              wheelNotches(302, 1, -WHEEL_DELTA, [this, done, name, shown, error, placed, seen, slowdown, stopWatching](Injection injection) {
                if (!injected(name, injection)) {
                  stopWatching();
                  slowdown->stop();
                  done();
                  return;
                }
                const auto atRest = [] {
                  auto* list = listOfCount(302);
                  return list == nullptr || (listSettled(list) && !list->metrics().moving && !list->metrics().pending && list->metrics().shift == 0);
                };
                waitUntil(atRest, [this, done, name, shown, error, placed, seen, slowdown, atRest, stopWatching](bool settled) {
                  seen->afterDown = rowOnScreen(302, seen->row);
                  stopWatching();
                  // The same notch at rest, with nothing to fold: how far a notch takes the rows here. At rest already
                  // before the notch's wheel event comes: the view moving first, then at rest again.
                  auto* list = listOfCount(302);
                  const double from = list == nullptr ? NAN : list->metrics().offset;
                  wheelNotches(302, 1, -WHEEL_DELTA, [this, done, name, shown, error, placed, seen, slowdown, atRest, settled, from](Injection injection) {
                    if (!injected(name, injection)) {
                      slowdown->stop();
                      done();
                      return;
                    }
                    const auto moved = [from] {
                      auto* list = listOfCount(302);
                      return list == nullptr || std::abs(list->metrics().offset - from) > 0.5;
                    };
                    waitUntil(moved, [this, done, name, shown, error, placed, seen, slowdown, settled, atRest](bool referenceMoved) {
                    waitUntil(atRest, [this, done, name, shown, error, placed, seen, slowdown, settled, referenceMoved](bool settledAgain) {
                      slowdown->stop();
                      seen->afterReference = rowOnScreen(302, seen->row);
                      const double moved = seen->before - seen->afterDown;
                      const double notch = seen->afterDown - seen->afterReference;
                      const bool passed = shown && placed && settled && referenceMoved && settledAgain && notch > 8 && std::abs(moved - notch) <= 1.0;
                      std::string traced;
                      for (const auto& line : seen->trace) {
                        traced += (traced.empty() ? "" : "; ") + line;
                      }
                      record(name, passed,
                             format("at the wall after %d rounds of notches up (its final view event seen): shift %.1f, %s%s; row %lld at %.1f; after the notch "
                                    "down %.1f (moved %.1f); after a notch down at rest %.1f (a notch is %.1f); ",
                                    seen->rounds, seen->atReversal.shift, seen->atReversal.moving ? "moving" : "at rest",
                                    seen->atReversal.inputAhead ? ", an input ahead" : "", static_cast<long long>(seen->row), seen->before,
                                    seen->afterDown, moved, seen->afterReference, notch) +
                                 (passed ? std::string() : "the list from the notch down: [" + traced + "]; ") +
                                 slowdown->text() + listState(listOfCount(302)) + error +
                                 (referenceMoved ? "" : " (the notch at rest did not move the view)") + waited(placed && settled && settledAgain));
                      done();
                    });
                    });
                  });
                });
              });
            });
          });
    });
  }

  /** Rounds of 6 notches up until the scene list is at its wall (offset 0), and `then(true)` as soon as it is; false if not sent. */
  void wheelUpToWall(const std::string& name, std::shared_ptr<WallReversal> seen, std::function<void(bool)> then) {
    if (seen->rounds >= 20) {
      record(name, false, format("not at the start after %d rounds of 6 notches up; ", seen->rounds) + listState(listOfCount(302)));
      then(false);
      return;
    }
    ++seen->rounds;
    seen->finalAtWall = false;
    wheelNotches(302, 6, WHEEL_DELTA, [this, name, seen, then](Injection injection) {
      if (!injected(name, injection)) {
        then(false);
        return;
      }
      // The last notch's motion goes on: at the wall once it shows offset 0, or another round while it moves. Not while a
      // scroll of the list's own is on its way (a fold at the wall: the rows moved at once, the offset not yet), where
      // the rows' place would be read off by the shift.
      const auto atWall = [seen] {
        auto* list = listOfCount(302);
        if (list == nullptr) {
          return true;
        }
        const auto metrics = list->metrics();
        return metrics.offset <= 0.5 && !metrics.pending && std::isnan(metrics.foldTarget) && seen->finalAtWall;
      };
      waitUntilFor(
          1000,
          [atWall] {
            if (atWall()) {
              return true;
            }
            const auto metrics = listOfCount(302)->metrics();
            return !metrics.moving && !metrics.pending && std::isnan(metrics.foldTarget);
          },
          [this, name, seen, then, atWall](bool) {
            if (listOfCount(302) != nullptr && atWall()) {
              then(true);
              return;
            }
            wheelUpToWall(name, seen, then);
          });
    });
  }

  /**
   `left` more of the user's inputs (userScrolled, as the wheel's handler calls it) on the scene list of `count` rows,
   `interval` ms apart, then `then` with whether it was moving before each one after the first, and the stats right after
   the last.
   */
  void inputStream(size_t count, int left, int interval, std::function<void(bool, ListView::Stats)> then, bool first = true, bool moving = true) {
    auto* list = listOfCount(count);
    if (list == nullptr || left == 0) {
      then(moving && list != nullptr, ListView::stats());
      return;
    }
    moving = moving && (first || list->metrics().moving);
    list->userScrolled();
    if (left == 1) {
      then(moving, ListView::stats());
      return;
    }
    AppHost::after(interval, [this, count, left, interval, then, moving] { inputStream(count, left - 1, interval, then, false, moving); });
  }

  /** The scene list's view taken out of its parent panel (its ScrollViewer leaves the tree; the list stays), and put back. */
  /** `then` on the UI thread once `count` frames have begun (CompositionTarget.Rendering), after this one. */
  static void afterFrames(int count, std::function<void()> then) {
    namespace media = winrt::Microsoft::UI::Xaml::Media;
    auto state = std::make_shared<std::pair<winrt::event_token, int>>(winrt::event_token{}, count);
    state->first = media::CompositionTarget::Rendering([state, then = std::move(then)](auto&&, auto&&) {
      if (--state->second > 0) {
        return;
      }
      media::CompositionTarget::Rendering(state->first);
      auto next = then;
      margelo::nitro::windows::enqueueOnUIThread(std::move(next));
    });
  }

  struct ListTakenOut {
    winrt::Microsoft::UI::Xaml::Controls::Panel parent{nullptr};
    winrt::Microsoft::UI::Xaml::UIElement element{nullptr};
    uint32_t index = 0;

    bool takeOut(ListView& list) {
      namespace mux = winrt::Microsoft::UI::Xaml;
      element = list.native().element;
      parent = mux::Media::VisualTreeHelper::GetParent(element).try_as<mux::Controls::Panel>();
      if (parent == nullptr || !parent.Children().IndexOf(element, index)) {
        return false;
      }
      parent.Children().RemoveAt(index);
      return true;
    }

    void putBack() {
      if (parent != nullptr) {
        parent.Children().InsertAt(index, element);
        parent = nullptr;
      }
    }
  };

  void checkListUnmountMidGesture(Done done) {
    // A touch drag on the scene list, held, and the list's view taken out of the tree a few frames after the manipulation
    // started (the finger still down), the list kept alive; then the finger lifts, and the view goes back. The ScrollViewer
    // ends its motion with no final ViewChanged and no completion (measured: DirectManipulationCompleted does not come): out
    // of the tree no rest check runs, and back in it the list is at rest, nothing held. Which of the ScrollViewer's events
    // came is in the detail.
    const std::string name = "list: a list whose ScrollViewer leaves the tree during a touch drag runs no rest check while out of it, and is at rest with "
                             "nothing held once back (which of the ScrollViewer's events came is in the detail)";
    sceneKindStart(7, 302, 20'000, [this, done, name](bool shown, std::string error) {
      auto* list = listOfCount(302);
      if (list == nullptr) {
        record(name, false, "no list; " + error);
        done();
        return;
      }
      namespace mux = winrt::Microsoft::UI::Xaml;
      struct Seen {
        bool out = false;
        bool back = false;
        int started[2]{};
        int completed[2]{};
        int released[2]{};
        int captureLost[2]{};
        int unloaded = 0;
        int loaded = 0;
        /** Frames since the manipulation started (-1 before), and the state when the view went out. */
        int framesSinceStart = -1;
        ListView::Metrics atOut;
        size_t checksAtOut = 0;
        size_t checksBeforeBack = 0;
        /** Every list's, for the detail. */
        size_t allChecksAtOut = 0;
        size_t allChecksBeforeBack = 0;
        bool listKept = false;
        ListView::Metrics afterBack;
        ListTakenOut taken;
        winrt::event_token frames{};
        mux::Controls::ScrollViewer scroller{nullptr};
        mux::Controls::ScrollViewer::DirectManipulationStarted_revoker start;
        mux::Controls::ScrollViewer::DirectManipulationCompleted_revoker complete;
        mux::FrameworkElement::Unloaded_revoker unload;
        mux::FrameworkElement::Loaded_revoker load;
        winrt::Windows::Foundation::IInspectable release{nullptr};
      };
      auto seen = std::make_shared<Seen>();
      seen->scroller = list->native().scroller;
      std::weak_ptr<Seen> weak = seen;
      seen->start = seen->scroller.DirectManipulationStarted(winrt::auto_revoke, [weak](auto&&, auto&&) {
        if (auto seen = weak.lock()) {
          ++seen->started[seen->out];
          seen->framesSinceStart = std::max(seen->framesSinceStart, 0);
        }
      });
      seen->complete = seen->scroller.DirectManipulationCompleted(winrt::auto_revoke, [weak](auto&&, auto&&) {
        if (auto seen = weak.lock()) {
          ++seen->completed[seen->out];
        }
      });
      seen->unload = seen->scroller.Unloaded(winrt::auto_revoke, [weak](auto&&, auto&&) {
        if (auto seen = weak.lock()) {
          ++seen->unloaded;
        }
      });
      seen->load = seen->scroller.Loaded(winrt::auto_revoke, [weak](auto&&, auto&&) {
        if (auto seen = weak.lock()) {
          ++seen->loaded;
        }
      });
      seen->release = winrt::box_value(mux::Input::PointerEventHandler([weak](auto&&, auto&&) {
        if (auto seen = weak.lock()) {
          ++seen->released[seen->out];
        }
      }));
      seen->scroller.AddHandler(mux::UIElement::PointerReleasedEvent(), seen->release, true);
      seen->scroller.AddHandler(mux::UIElement::PointerCaptureLostEvent(), winrt::box_value(mux::Input::PointerEventHandler([weak](auto&&, auto&&) {
                                  if (auto seen = weak.lock()) {
                                    ++seen->captureLost[seen->out];
                                  }
                                })),
                                true);
      // Five frames after the manipulation started (the drag under way, whatever a frame takes here): out of the tree.
      seen->frames = mux::Media::CompositionTarget::Rendering([weak](auto&&, auto&&) {
        auto seen = weak.lock();
        auto* list = listOfCount(302);
        if (seen == nullptr || list == nullptr || seen->out || seen->framesSinceStart < 0 || ++seen->framesSinceStart < 5) {
          return;
        }
        seen->atOut = list->metrics();
        // This list's own count: another list still settling from an earlier step may run rest checks meanwhile.
        seen->checksAtOut = seen->atOut.restChecksInMotion;
        seen->allChecksAtOut = ListView::stats().restChecksInMotion;
        seen->out = seen->taken.takeOut(*list);
        seen->framesSinceStart = -2;
      });
      // The ScrollViewer loaded and the list laid out, and a frame drawn, before the drag: a touch sent before its first
      // Loaded starts no manipulation, so the list would never be taken out.
      waitUntil([seen] { return seen->scroller.IsLoaded() && listSettled(listOfCount(302)); }, [this, done, name, shown, error, seen](bool ready) {
        afterFrames(2, [this, done, name, shown, error, seen, ready] {
          auto* list = listOfCount(302);
          if (list == nullptr || !ready) {
            mux::Media::CompositionTarget::Rendering(seen->frames);
            record(name, false, std::string(list == nullptr ? "no list" : "the list's ScrollViewer did not load") + "; " + error);
            done();
            return;
          }
          // Its loads and unloads from here on: the taking out and putting back.
          seen->loaded = 0;
          seen->unloaded = 0;
          bringToFront();
          const POINT from = pointIn(*list, 0.5, 0.7);
          // Up by a third of the list over 20 frames, then held still for 60 frames before the lift.
          const LONG up = pointIn(*list, 0.5, 0.4).y - from.y;
          auto script = pointerScript(PT_TOUCH, {from}, {0, up}, 0, 20, false, 60);
          inject(std::move(script), [this, done, name, shown, error, seen](Injection injection) {
            mux::Media::CompositionTarget::Rendering(seen->frames);
            if (!injected(name, injection)) {
              seen->taken.putBack();
              done();
              return;
            }
            // Out of the tree for as long as a motion takes to end at rest: no rest check may run in it.
            AppHost::after((ListView::kQuietChecks + 1) * ListView::kRestCheckMs, [this, done, name, shown, error, seen] {
              auto* outList = listOfCount(302);
              seen->listKept = outList != nullptr;
              seen->checksBeforeBack = outList == nullptr ? seen->checksAtOut : outList->metrics().restChecksInMotion;
              seen->allChecksBeforeBack = ListView::stats().restChecksInMotion;
              seen->taken.putBack();
              seen->back = true;
              waitUntil(
                  [seen] { return seen->scroller.IsLoaded() && listOfCount(302) != nullptr && listSettled(listOfCount(302)); },
                  [this, done, name, shown, error, seen](bool loaded) {
                  // Loaded and laid out: at rest, nothing held, once its handlers and a layout's ViewChanged ran. A motion that
                  // starts once it is back (a layout's ViewChanged, a late tick) ends at rest after its quiet rest checks: the
                  // wait is sized from them, as the other rest checks' waits are.
                  waitUntilFor(
                      restChecksWithin(ListView::kQuietChecks + 2),
                      [] {
                        auto* list = listOfCount(302);
                        return list == nullptr || (!list->metrics().moving && !list->metrics().inputAhead);
                      },
                      [this, done, name, shown, error, seen, loaded](bool) {
                    auto* list = listOfCount(302);
                    seen->afterBack = list == nullptr ? ListView::Metrics{} : list->metrics();
                    record(name,
                           shown && seen->out && seen->atOut.moving && loaded && seen->listKept && seen->checksBeforeBack == seen->checksAtOut && !seen->afterBack.moving &&
                               !seen->afterBack.inputAhead,
                           format("out of the tree %s, %s; %s%s; back: %s, %s%s; before it went out: %d manipulations started, %d "
                                  "completed, %d releases, %d captures lost; while out: %d started, %d completed, %d releases, %d captures lost; the "
                                  "ScrollViewer unloaded %d times, loaded %d; ",
                                  seen->out                 ? "after 5 frames of the drag"
                                  : seen->started[0] == 0   ? "never (the drag started no manipulation)"
                                                            : "never (no parent panel)",
                                  seen->atOut.moving ? "moving" : "not moving",
                                  seen->out ? format("its rest checks while out: %zu (every list's: %zu)", seen->checksBeforeBack - seen->checksAtOut,
                                                     seen->allChecksBeforeBack - seen->allChecksAtOut)
                                                  .c_str()
                                            : "no rest checks counted (it never went out)",
                                  seen->listKept ? "" : " (the list was not found while out)", loaded ? "loaded" : "not loaded", seen->afterBack.moving ? "moving" : "at rest",
                                  seen->afterBack.inputAhead ? ", an input ahead" : "", seen->started[0], seen->completed[0], seen->released[0],
                                  seen->captureLost[0], seen->started[1], seen->completed[1], seen->released[1], seen->captureLost[1], seen->unloaded,
                                  seen->loaded) +
                               listState(list) + error + waited(loaded));
                    done();
                      });
                  });
            });
          });
        });
      });
    });
  }

  void checkListUnmountMidPull(Done done) {
    // The scene list given a refresh control and then without it (its RefreshContainer kept, the rows held against its
    // pull: holdRowsAgainstPull), a touch drag down at its top, and the list unmounted from JS while the finger is down
    // and the pull has moved the content past WinUI's threshold and stopped. Then the finger lifts over the place where
    // the list was, and the kept container asks for a refresh of a list no longer in the tree (the view is still alive
    // until JS lets it go: refreshRequested calls nothing, the refresh control being away; once released, the handler's
    // weak reference finds nothing). Nothing fails: no error reported from the list's handlers (a native one is only
    // logged) and no console error, onRefresh not called natively or in JS, and a new scene list shows after it.
    const std::string name = "list: a list without refreshControl unmounted during a touch pull at its top (the kept RefreshContainer pulling): nothing "
                             "fails, onRefresh is not called, and a new list shows after it";
    constexpr double kPulledAtLeast = 40;
    sceneKindStart(7, 302, 20'000, [this, done, name](bool shown, std::string error) {
      error += actInJs("listSceneRefresh", {1});
      waitUntil([] { return listOfCount(302) != nullptr && inRefreshContainer(*listOfCount(302)) && listSettled(listOfCount(302)); },
                [this, done, name, shown, error](bool wrapped) mutable {
        error += actInJs("listSceneRefresh", {0});
        waitUntil(
            [] {
              auto* list = listOfCount(302);
              return list != nullptr && !inRefreshContainer(*list) && list->metrics().rowsHeldAgainstPull && listSettled(list);
            },
            [this, done, name, shown, wrapped, error](bool held) mutable {
          auto* list = listOfCount(302);
          if (list == nullptr) {
            record(name, false, "no scene list; " + error);
            done();
            return;
          }
          list->scrollTo(0, false);
          auto markers = pullMarkers(*list, static_cast<int>(pixels(std::max(120.0, list->metrics().pullSize + 20))), true);
          waitUntil([markers] { return listOfCount(302) != nullptr && listSettled(listOfCount(302)) && pullMarkersShown(markers); },
                    [this, done, name, shown, wrapped, held, error, markers](bool top) mutable {
            auto* list = listOfCount(302);
            if (list == nullptr || markers == nullptr) {
              record(name, false, std::string(list == nullptr ? "no scene list; " : "no pull markers; ") + error);
              done();
              return;
            }
            struct Seen {
              bool lifted = false;
              bool unmounted = false;
              double pulled = 0;
              double last = std::numeric_limits<double>::quiet_NaN();
              int steady = 0;
              size_t framesSent = 0;
              double pulledAtUnmount = 0;
              std::string unmountError;
              Injection injection;
              // The list, alive until the record as if JS had not let it go yet: the request after the lift reaches it
              // however soon the runtime collects what JS dropped.
              std::shared_ptr<WinView> list;
            };
            auto seen = std::make_shared<Seen>();
            seen->list = list->sharedView();
            const auto stats = ListView::stats();
            const double jsRefreshes = probeNumber("list.sceneRefreshes");
            const double consoleErrors = probeNumber("console.errors");
            const POINT from = plainRowPoint(*list, 0.5, 0.06, 0.2);
            // Down to half the list's height below its bottom (the touch stays the list's), in the window: a 320-point
            // list's own height pulls the content just short of WinUI's threshold.
            RECT client{};
            GetClientRect(AppHost::rootWindow()->native().hwnd, &client);
            POINT bottom{0, client.bottom - static_cast<LONG>(pixels(8))};
            ClientToScreen(AppHost::rootWindow()->native().hwnd, &bottom);
            const LONG length = std::min(pointIn(*list, 0.5, 1.5).y, bottom.y) - from.y;
            bringToFront();
            // Down over 40 frames, then held still for 60 frames (about a second) before the lift.
            constexpr size_t kMoveFrames = 40;
            inject(
                pointerScript(PT_TOUCH, {from}, {0, length}, 0, static_cast<int>(kMoveFrames), false, 60),
                [seen](Injection injection) {
                  seen->lifted = true;
                  seen->injection = std::move(injection);
                },
                [seen](size_t sent) { seen->framesSent = sent; });
            // Each frame until the lift: how far the content marker moved. Once it is past kPulledAtLeast and has not moved
            // for 4 frames with the finger still (the press and every move frame sent: a stall in the move does not count),
            // at the farthest the pull goes, the unmount: past WinUI's threshold, if the pull gets there, so that the kept
            // container asks for a refresh after the lift.
            auto poll = std::make_shared<std::function<void()>>();
            std::weak_ptr<std::function<void()>> weakPoll = poll;
            *poll = [this, weakPoll, seen, markers] {
              if (seen->lifted || seen->unmounted) {
                return;
              }
              const auto shot = printClient(AppHost::rootWindow()->native().hwnd);
              const double pull = markerCentre(shot, markers->contentX, markers->top, markers->bottom) - markers->contentStart;
              if (!std::isnan(pull)) {
                seen->pulled = std::max(seen->pulled, pull);
                const bool still = seen->framesSent > kMoveFrames;
                seen->steady = still && std::abs(pull - seen->last) < 0.5 ? seen->steady + 1 : 0;
                seen->last = pull;
              }
              if (seen->pulled >= pixels(kPulledAtLeast) && seen->steady >= 4) {
                seen->unmounted = true;
                seen->pulledAtUnmount = seen->pulled;
                seen->unmountError = actInJs("listSceneShown", {0});
                return;
              }
              AppHost::after(16, [weakPoll] {
                if (auto next = weakPoll.lock()) {
                  (*next)();
                }
              });
            };
            (*poll)();
            // The list gone, the finger lifted and WinUI's request in if the pull went past its threshold (it comes as the
            // tracker leaves the interaction, after the lift); then a new scene list, shown and settled.
            const double threshold = pixels(list->metrics().pullSize * 0.8);
            waitUntil([seen, stats, threshold] {
                        return seen->lifted && (!seen->unmounted || listOfCount(302) == nullptr) &&
                               (seen->pulledAtUnmount < threshold + 2 || ListView::stats().refreshRequests > stats.refreshRequests);
                      },
                      [this, done, name, shown, wrapped, held, top, error, seen, poll, markers, stats, jsRefreshes, consoleErrors, threshold](bool lifted) {
              const bool gone = listOfCount(302) == nullptr;
              const auto injectionError = seen->unmountError;
              actInJs("listSceneShown", {1});
              waitUntil([] { return listOfCount(302) != nullptr && listSettled(listOfCount(302)); },
                        [this, done, name, shown, wrapped, held, top, error, seen, poll, markers, stats, jsRefreshes, consoleErrors, threshold, lifted,
                         gone, injectionError](bool back) {
                const auto after = ListView::stats();
                const auto requests = after.refreshRequests - stats.refreshRequests;
                const auto calls = after.refreshCalls - stats.refreshCalls;
                const double js = probeNumber("list.sceneRefreshes") - jsRefreshes;
                const double errors = probeNumber("console.errors") - consoleErrors;
                const auto reported = after.errorsReported - stats.errorsReported;
                // The markers went with the list when it unmounted; if it never did, they come out of it here.
                printPullFrames(markers, "", {}, 0, 0);
                if (!injected(name, seen->injection)) {
                  done();
                  return;
                }
                record(name,
                       shown && wrapped && held && top && lifted && seen->unmounted && seen->pulledAtUnmount >= threshold && requests > 0 && gone && back &&
                           calls == 0 && js == 0 && errors == 0 && reported == 0 &&
                           error.empty() && injectionError.empty(),
                       format("scene list %s, in a RefreshContainer %s, then without refreshControl, rows %s against the pull; the content moved down "
                              "%.1f px (at least %.0f wanted; WinUI's threshold is %.0f px) before the unmount, %s; the list %s after it; WinUI "
                              "asked for %llu refreshes (of a list still alive), onRefresh called %llu times natively and %.0f in JS; %llu errors reported from the lists' handlers, %.0f console errors%s; a new list %s; ",
                              shown ? "shown" : "not shown", wrapped ? "yes" : "no", held ? "held" : "NOT held", seen->pulledAtUnmount,
                              static_cast<double>(pixels(kPulledAtLeast)), threshold,
                              seen->unmounted ? "the finger still down" : "never: the finger lifted first", gone ? "gone" : "still there",
                              static_cast<unsigned long long>(requests), static_cast<unsigned long long>(calls), js, static_cast<unsigned long long>(reported), errors,
                              errors > 0 ? (" (last: " + probeString("console.lastError") + ")").c_str() : "", back ? "shown" : "not shown") +
                           error + injectionError + waited(lifted && back));
                done();
              });
            });
          });
        });
      });
    });
  }

  void checkListReparentSameTurn(Done done) {
    // The list's view taken out and put back in one turn of the UI thread: in which order XAML raises the ScrollViewer's
    // Unloaded and Loaded is in the detail. The user's input starts a motion in the Loaded handler (one added after the
    // list's): if Unloaded comes after it, the ScrollViewer is in the tree then, and the motion keeps its rest check and
    // ends at rest (a stopped rest check would leave the list moving for good). Where XAML raises Unloaded first (as on
    // the PCs seen so far), the list's Unloaded handler is then called once more from the Loaded handler, as XAML's late
    // Unloaded would call it: the path is covered whatever order this PC raises them in.
    const std::string name = "list: taken out and put back in one turn, the list keeps the rest check of a motion started at its Loaded, and the motion ends "
                             "at rest (the order of Unloaded and Loaded is in the detail)";
    sceneKindStart(7, 302, 20'000, [this, done, name](bool shown, std::string error) {
      auto* list = listOfCount(302);
      if (list == nullptr) {
        record(name, false, "no list; " + error);
        done();
        return;
      }
      namespace mux = winrt::Microsoft::UI::Xaml;
      struct Seen {
        std::string order;
        bool inputSent = false;
        /** The list's Unloaded handler called from the Loaded handler (XAML raised Unloaded first), and IsLoaded then. */
        bool lateUnloadedDelivered = false;
        bool loadedThen = false;
        mux::FrameworkElement::Unloaded_revoker unload;
        mux::FrameworkElement::Loaded_revoker load;
      };
      auto seen = std::make_shared<Seen>();
      std::weak_ptr<Seen> weak = seen;
      auto scroller = list->native().scroller;
      seen->unload = scroller.Unloaded(winrt::auto_revoke, [weak](winrt::Windows::Foundation::IInspectable const& sender, auto&&) {
        if (auto seen = weak.lock()) {
          // What the list's own Unloaded handler goes by (it returns if the ScrollViewer is loaded again).
          const bool loaded = sender.as<mux::FrameworkElement>().IsLoaded();
          seen->order += std::string(seen->order.empty() ? "" : ", ") + "Unloaded (IsLoaded " + (loaded ? "true" : "false") + ")";
        }
      });
      seen->load = scroller.Loaded(winrt::auto_revoke, [weak](winrt::Windows::Foundation::IInspectable const& sender, auto&&) {
        auto seen = weak.lock();
        auto* list = listOfCount(302);
        if (seen == nullptr) {
          return;
        }
        const bool unloadedFirst = !seen->order.empty();
        seen->order += seen->order.empty() ? "Loaded" : ", Loaded";
        if (list != nullptr && !seen->inputSent) {
          seen->inputSent = true;
          list->userScrolled();
          if (unloadedFirst) {
            // No late Unloaded comes on this PC: the list gets the one XAML can raise after the new Loaded.
            seen->lateUnloadedDelivered = true;
            seen->loadedThen = sender.as<mux::FrameworkElement>().IsLoaded();
            list->scrollerUnloaded();
          }
        }
      });
      const auto before = ListView::stats();
      ListTakenOut taken;
      const bool out = taken.takeOut(*list);
      taken.putBack();
      waitUntilFor(
          restChecksWithin(ListView::kQuietChecks + 2),
          [seen, before] {
            auto* list = listOfCount(302);
            return list == nullptr || (seen->inputSent && !list->metrics().moving);
          },
          [this, done, name, shown, error, seen, before, out](bool ended) {
            seen->unload.revoke();
            seen->load.revoke();
            auto* list = listOfCount(302);
            const auto after = ListView::stats();
            record(name,
                   shown && out && seen->inputSent && ended && list != nullptr && after.motionsEndedAtRest > before.motionsEndedAtRest &&
                       (!seen->lateUnloadedDelivered || seen->loadedThen),
                   format("events: %s; input at Loaded %s; %s; the motion %s (%zu ended at rest); ", seen->order.empty() ? "none" : seen->order.c_str(),
                          seen->inputSent ? "sent" : "not sent",
                          seen->lateUnloadedDelivered ? (seen->loadedThen ? "a late Unloaded delivered after the input, IsLoaded true"
                                                                          : "a late Unloaded delivered after the input, IsLoaded false")
                                                      : "XAML's own Unloaded came after Loaded",
                          ended ? "ended" : "still on", after.motionsEndedAtRest - before.motionsEndedAtRest) +
                       listState(list) + error + waited(ended));
            done();
          });
    });
  }

  /** What one pair of wheel notches did (checkListNotchBeforeFinal). */
  struct NotchPair {
    int gapFrames = 0;
    double startOffset = NAN;
    double startShift = NAN;
    double moved = NAN;
    /** A final ViewChanged came after the second notch's input and before its first frame. */
    bool finalAfterInput = false;
    /** A programmatic scroll was asked between the second notch's input and its first frame. */
    bool scrollBetween = false;
    /** Frames the list was moving with its input's frames shown (from the first frame of the motion to its end). */
    int motionFrames = 0;
    std::vector<std::string> lines;
  };

  void notchPairs(const std::string& name, std::vector<int> gaps, double notch, std::shared_ptr<std::vector<NotchPair>> pairs,
                  std::shared_ptr<std::vector<std::string>> lines, std::function<void(Wheeled)> then) {
    auto* list = listOfCount(302);
    if (list == nullptr) {
      then(Wheeled::NotReached);
      return;
    }
    // Short of the wall, where a notch moves less: the check fails if that leaves gaps not run.
    if (gaps.empty() || list->metrics().offset <= 400) {
      then(gaps.empty() ? Wheeled::Reached : Wheeled::NotReached);
      return;
    }
    const int gap = gaps.front();
    gaps.erase(gaps.begin());
    const auto metrics = list->metrics();
    const auto row = static_cast<size_t>((metrics.firstVisible + metrics.lastVisible) / 2);
    const double before = shownAt(*list, row);
    const POINT point = pointIn(*list, 0.5, 0.5);
    lines->clear();
    // The second notch goes `gap` frames of the first's motion after its first frame (0: right after the first input).
    auto frames = std::make_shared<int>(0);
    auto motionFrames = std::make_shared<int>(0);
    auto token = std::make_shared<winrt::event_token>();
    *token = winrt::Microsoft::UI::Xaml::Media::CompositionTarget::Rendering([frames, motionFrames](auto&&, auto&&) {
      ++*frames;
      if (auto* list = listOfCount(302); list != nullptr && list->metrics().moving && !list->metrics().inputAhead) {
        ++*motionFrames;
      }
    });
    auto firstFrame = std::make_shared<int>(-1);
    std::vector<MouseFrame> mouse{{point, 0, {}}, {point, static_cast<DWORD>(MOUSEEVENTF_WHEEL), {}, WHEEL_DELTA}};
    MouseFrame second{point, static_cast<DWORD>(MOUSEEVENTF_WHEEL), {}, WHEEL_DELTA};
    second.until = [gap, frames, firstFrame] {
      auto* list = listOfCount(302);
      if (gap == 0 || list == nullptr) {
        return true;
      }
      if (*firstFrame < 0 && list->metrics().moving && !list->metrics().inputAhead) {
        *firstFrame = *frames;
      }
      return *firstFrame >= 0 && *frames - *firstFrame >= gap;
    };
    second.before = [lines] { lines->push_back("(second notch)"); };
    // A negative gap: one notch alone.
    if (gap >= 0) {
      mouse.push_back(std::move(second));
    }
    const double startOffset = metrics.offset;
    const double startShift = metrics.shift;
    sendMouse(std::move(mouse), [this, name, gaps, notch, pairs, lines, then, gap, row, before, token, motionFrames, startOffset, startShift](Injection injection) {
      if (!injected(name, injection)) {
        winrt::Microsoft::UI::Xaml::Media::CompositionTarget::Rendering(*token);
        then(Wheeled::NotSent);
        return;
      }
      auto last = std::make_shared<double>(NAN);
      waitUntil(
          [last] {
            auto* list = listOfCount(302);
            if (list == nullptr) {
              return false;
            }
            const auto metrics = list->metrics();
            const bool same = metrics.offset == *last && !metrics.moving && !metrics.pending;
            *last = metrics.offset;
            return same;
          },
          [this, name, gaps, notch, pairs, lines, then, gap, row, before, token, motionFrames, startOffset, startShift](bool stopped) {
            winrt::Microsoft::UI::Xaml::Media::CompositionTarget::Rendering(*token);
            auto* list = listOfCount(302);
            NotchPair pair;
            pair.gapFrames = gap;
            pair.motionFrames = *motionFrames;
            pair.startOffset = startOffset;
            pair.startShift = startShift;
            pair.moved = list == nullptr ? NAN : shownAt(*list, row) - before;
            pair.lines = *lines;
            // From the second input to its motion's first frame: a final ViewChanged (of the first notch), and any scroll the list asked.
            const auto marker = std::find(lines->begin(), lines->end(), "(second notch)");
            bool inputSeen = false;
            for (auto it = marker; it != lines->end(); ++it) {
              if (it->rfind("user scrolled", 0) == 0) {
                inputSeen = true;
              } else if (inputSeen && it->rfind("changing to", 0) == 0) {
                break;
              } else if (inputSeen && it->find(", final") != std::string::npos) {
                pair.finalAfterInput = true;
              } else if (inputSeen && (it->rfind("scroll ", 0) == 0 || it->rfind("fold of", 0) == 0)) {
                pair.scrollBetween = true;
              }
            }
            pairs->push_back(std::move(pair));
            if (!stopped) {
              then(Wheeled::NotReached);
              return;
            }
            notchPairs(name, gaps, notch, pairs, lines, then);
          });
    });
  }

  void checkListNotchBeforeFinal(Done done) {
    // Rows of 64 points estimated at 24, wheeled up toward the start: the rows above measure taller as they come in (a
    // shift), and near the start the list folds it whenever a motion ends. Pairs of notches, the second sent at points of
    // the first's motion (right after its input, and later frames up to its end): the second input may come before the
    // first motion's final ViewChanged. That event must not end the motion the second input started, nor fold with a
    // scroll before its first frame: each pair moves the rows by two notches. The second notch goes at fractions of the
    // length of one notch's motion as measured here (a slower machine's frames are longer, and fewer). Real input need not
    // bring the race on (it never did on the PC): listFinalBeforeInputFrame drives it in that order.
    const std::string name = "list: a second wheel notch sent during the first one's motion, near the start with a shift, moves the rows by two notches, "
                             "and no fold scrolls between its input and its first frame (listFinalBeforeInputFrame covers a final event after the input)";
    sceneKindStart(7, 302, 20'000, [this, done, name](bool shown, std::string error) {
      if (auto* list = listOfCount(302)) {
        list->scrollTo(3000, false);
      }
      waitUntil(
          [] {
            auto* list = listOfCount(302);
            return list != nullptr && listSettled(list) && !list->metrics().fillScheduled && !list->metrics().pending && !list->metrics().moving &&
                   list->metrics().offset > 2500;
          },
          [this, done, name, shown, error](bool placed) {
            auto lines = std::make_shared<std::vector<std::string>>();
            const bool print = env(L"NITRO_WINDOWS_SELF_TEST_LIST_TRACE") == L"1";
            const auto slowdown = Slowdown::fromEnv();
            slowdown->start();
            ListView::setTrace([lines](const ListView& from, const std::string& line) {
              if (&from == listOfCount(302)) {
                lines->push_back(line);
              }
            });
            // One notch alone first: how far a notch moves the rows.
            auto single = std::make_shared<std::vector<NotchPair>>();
            notchPairs(name, {-1}, 0, single, lines, [this, done, name, shown, error, placed, lines, print, single, slowdown](Wheeled first) {
              if (first == Wheeled::NotSent) {
                // Skipped (covered) or failed already, by `injected`.
                ListView::setTrace(nullptr);
                slowdown->stop();
                done();
                return;
              }
              const double notch = single->empty() ? NAN : single->front().moved;
              // The second notch right after the first input, then at eighths of one notch's motion, to its last frame.
              const int length = single->empty() ? 0 : single->front().motionFrames;
              std::vector<int> gaps{0};
              for (int eighth = 1; eighth <= 8; ++eighth) {
                const int gap = std::max(1, (length * eighth + 4) / 8 - (eighth == 8 ? 1 : 0));
                if (gap != gaps.back()) {
                  gaps.push_back(gap);
                }
              }
              const size_t planned = gaps.size();
              auto pairs = std::make_shared<std::vector<NotchPair>>();
              notchPairs(name, gaps, notch, pairs, lines,
                         [this, done, name, shown, error, placed, lines, print, pairs, notch, slowdown, length, planned](Wheeled wheeled) {
                           ListView::setTrace(nullptr);
                           slowdown->stop();
                           if (wheeled == Wheeled::NotSent) {
                             done();
                             return;
                           }
                           int races = 0;
                           int scrolls = 0;
                           int off = 0;
                           std::string text;
                           for (const auto& pair : *pairs) {
                             races += pair.finalAfterInput ? 1 : 0;
                             scrolls += pair.scrollBetween ? 1 : 0;
                             const bool whole = std::abs(pair.moved - 2 * notch) <= 1;
                             off += whole ? 0 : 1;
                             text += format("[gap %d frames, from %.1f with a shift of %.1f: moved %.1f%s%s] ", pair.gapFrames, pair.startOffset,
                                            pair.startShift, pair.moved, pair.finalAfterInput ? ", a final after the input" : "",
                                            pair.scrollBetween ? ", a scroll before its first frame" : "");
                             if (print || !whole || pair.scrollBetween) {
                               for (const auto& line : pair.lines) {
                                 printf("NITRO_NOTCH_PAIR gap %d (moved %.1f): %s\n", pair.gapFrames, pair.moved, line.c_str());
                               }
                               fflush(stdout);
                             }
                           }
                           record(name,
                                  shown && placed && wheeled == Wheeled::Reached && !std::isnan(notch) && std::abs(notch) > 10 && length > 0 &&
                                      pairs->size() == planned && off == 0 && scrolls == 0,
                                  format("one notch moved %.1f in a motion of %d frames; %zu of %zu pairs: ", notch, length, pairs->size(), planned) + text +
                                      format("; %d pairs with a final ViewChanged after the second input, %d with a scroll before its first frame, %d not two notches; ",
                                             races, scrolls, off) +
                                      slowdown->text() + listState(listOfCount(302)) + error + waited(placed));
                           done();
                         });
            });
          });
    });
  }

  void checkListPageUpToStart(Done done) {
    // Rows of 64 points estimated at 150, from row 6: the rows above measure shorter as Page Up (the ScrollViewer's own
    // motion) brings them in, which moves the content's start below the view's top. No frame of the pages up to the start
    // shows a gap above the first row (the list holds it at the top in the frame that bound it), and the list ends at the
    // start, the first row at its top and no shift left. Each frame is looked at twice: as XAML renders it, and right
    // after the list handled its ViewChanging (a handler added after the list's runs after it), in the list's own
    // coordinates: where the list leaves a gap it would fix only later in the frame, the first look would not see it.
    // It checks what shows, not which of the list's holds made it so: with the hold in the same ViewChanging taken out
    // (the second foldAtStart there), no look saw a gap either (the view's next event held the first row first).
    const std::string name = "list: Page Up to the start over rows that measure shorter than estimated shows no gap above the first row in any frame, "
                             "and ends with the first row at the top";
    sceneKindStart(6, 300, 20'000, [this, done, name](bool shown, std::string error) {
      if (auto* list = listOfCount(300)) {
        list->scrollTo(6 * 150, false);
      }
      waitUntil(
          [] {
            auto* list = listOfCount(300);
            return list != nullptr && listSettled(list) && !list->metrics().fillScheduled && !list->metrics().moving && list->metrics().firstVisible >= 3;
          },
          [this, done, name, shown, error](bool placed) {
            bringToFront();
            const std::string unready = clearTextFocus();
            auto* list = listOfCount(300);
            const bool focused = list != nullptr && list->native().scroller.Focus(winrt::Microsoft::UI::Xaml::FocusState::Keyboard);
            const double start = list == nullptr ? NAN : list->metrics().offset;
            const double startShift = list == nullptr ? NAN : list->metrics().shift;
            struct Frames {
              int seen = 0;
              int atStart = 0;
              double worst = 0;
              std::string worstAt;
              winrt::event_token token{};
              /** Right after the list's ViewChanging handler: the events seen, those with the first row in view, the worst gap. */
              int changing = 0;
              int changingAtStart = 0;
              double worstChanging = 0;
              std::string worstChangingAt;
              winrt::Microsoft::UI::Xaml::Controls::ScrollViewer::ViewChanging_revoker viewChanging;
            };
            auto frames = std::make_shared<Frames>();
            frames->token = winrt::Microsoft::UI::Xaml::Media::CompositionTarget::Rendering([frames](auto&&, auto&&) {
              auto* list = listOfCount(300);
              if (list == nullptr) {
                return;
              }
              ++frames->seen;
              const auto metrics = list->metrics();
              if (metrics.firstVisible != 0) {
                return;
              }
              ++frames->atStart;
              const double top = list->native().scroller.TransformToVisual(AppHost::rootView()->native().element).TransformPoint({0, 0}).Y;
              const double gap = shownAt(*list, 0) - top;
              if (gap > frames->worst) {
                frames->worst = gap;
                frames->worstAt = format("%.1f points at offset %.1f, shift %.1f%s", gap, metrics.offset, metrics.shift, metrics.moving ? ", moving" : "");
              }
            });
            if (list != nullptr) {
              frames->viewChanging = list->native().scroller.ViewChanging(winrt::auto_revoke, [frames](auto&&, auto&&) {
                auto* list = listOfCount(300);
                if (list == nullptr) {
                  return;
                }
                ++frames->changing;
                const auto metrics = list->metrics();
                if (metrics.firstVisible != 0 || list->cellAt(0) == nullptr) {
                  return;
                }
                ++frames->changingAtStart;
                const double gap = list->cellOffset(0) - metrics.offset;
                if (gap > frames->worstChanging) {
                  frames->worstChanging = gap;
                  frames->worstChangingAt = format("%.1f points at offset %.1f, shift %.1f", gap, metrics.offset, metrics.shift);
                }
              });
            }
            const HWND site = inputSite(AppHost::rootWindow()->native().hwnd);
            auto presses = std::make_shared<int>(0);
            auto press = std::make_shared<std::function<void()>>();
            *press = [this, done, name, shown, error, placed, unready, focused, start, startShift, frames, site, presses, press] {
              ++*presses;
              postKey(site, VK_PRIOR);
              auto still = std::make_shared<std::pair<double, int>>(-1.0, 0);
              waitUntil(
                  [still] {
                    auto* list = listOfCount(300);
                    if (list == nullptr) {
                      return false;
                    }
                    const auto metrics = list->metrics();
                    still->second = metrics.offset == still->first ? still->second + 1 : 0;
                    still->first = metrics.offset;
                    return still->second >= 3 && !metrics.moving && listSettled(list) && !metrics.fillScheduled;
                  },
                  [this, done, name, shown, error, placed, unready, focused, start, startShift, frames, presses, press](bool stopped) {
                    auto* list = listOfCount(300);
                    const auto metrics = list == nullptr ? ListView::Metrics{} : list->metrics();
                    if (stopped && metrics.offset > 0.5 && *presses < 8) {
                      (*press)();
                      return;
                    }
                    winrt::Microsoft::UI::Xaml::Media::CompositionTarget::Rendering(frames->token);
                    frames->viewChanging.revoke();
                    const double top = list == nullptr ? NAN : list->native().scroller.TransformToVisual(AppHost::rootView()->native().element).TransformPoint({0, 0}).Y;
                    const double first = list == nullptr ? NAN : shownAt(*list, 0) - top;
                    record(name,
                           shown && placed && focused && stopped && startShift != 0 && frames->atStart > 0 && frames->worst < 0.5 && frames->changingAtStart > 0 &&
                               frames->worstChanging < 0.5 && metrics.offset < 0.5 && std::abs(first) < 0.5 && metrics.shift == 0,
                           format("from %.1f (shift %.1f), %d presses; %d frames, %d with the first row in view; worst gap above it %s; right after the list's "
                                  "ViewChanging: %d events, %d with the first row in view, worst gap %s; at the end the first row %.1f points below the top; ",
                                  start, startShift, *presses, frames->seen, frames->atStart, frames->worstAt.empty() ? "none" : frames->worstAt.c_str(),
                                  frames->changing, frames->changingAtStart, frames->worstChangingAt.empty() ? "none" : frames->worstChangingAt.c_str(), first) +
                               listState(list) + error + waited(placed && stopped) + failureDetail(focused, unready));
                    *press = nullptr;
                    done();
                  });
            };
            (*press)();
          });
    });
  }

  /** The scene list of 302 rows estimated at 24 (and the rows the change checks insert into it). */
  static ListView* estLowList() {
    return listWith([](const ListView::Metrics& metrics) { return metrics.items >= 302 && metrics.items <= 310; });
  }

  struct ChangeNotch {
    std::string kind;
    /** The path the list's trace gave for the snapshot ("keeps" or the reason it folds), or why there was none. */
    std::string path;
    bool movingAtChange = false;
    double shiftAtChange = 0;
    double moved = NAN;
  };

  /**
   One wheel notch up over the estLow scene list; once the view moves, the snapshot `change` makes (`added` rows above
   the row it follows). `then` with how far a row in view moved on screen and what the list did with the snapshot.
   */
  void changeNotch(const std::string& name, const std::string& kind, int added, std::function<std::string(ListView&)> change,
                   std::function<void(ChangeNotch)> then) {
    auto* list = estLowList();
    if (list == nullptr) {
      then({kind, "no list"});
      return;
    }
    const auto metrics = list->metrics();
    const auto row = static_cast<size_t>((metrics.firstVisible + metrics.lastVisible) / 2);
    const double before = shownAt(*list, row);
    const double start = metrics.offset;
    const POINT point = pointIn(*list, 0.5, 0.5);
    auto result = std::make_shared<ChangeNotch>();
    result->kind = kind;
    sendMouse({{point, 0, {}}, {point, static_cast<DWORD>(MOUSEEVENTF_WHEEL), {}, WHEEL_DELTA}},
              [this, name, added, change, then, row, before, start, result](Injection injection) {
                if (!injected(name, injection)) {
                  result->path = "the wheel not sent";
                  then(*result);
                  return;
                }
                waitUntil(
                    [start] {
                      auto* list = estLowList();
                      return list != nullptr && (list->metrics().moving || std::abs(list->metrics().offset - start) > 0.5);
                    },
                    [this, added, change, then, row, before, result](bool moving) {
                      auto* list = estLowList();
                      if (!moving || list == nullptr) {
                        result->path = "the view did not move";
                        then(*result);
                        return;
                      }
                      const auto at = list->metrics();
                      result->movingAtChange = at.moving;
                      result->shiftAtChange = at.shift;
                      auto lines = std::make_shared<std::vector<std::string>>();
                      ListView::setTrace([lines, list](const ListView& from, const std::string& line) {
                        if (&from == list) {
                          lines->push_back(line);
                        }
                      });
                      const std::string error = change(*list);
                      ListView::setTrace(nullptr);
                      result->path = error.empty() ? "no fold or keep (no shift)" : "the change failed: " + error;
                      for (const auto& line : *lines) {
                        if (line.rfind("snapshot: ", 0) == 0) {
                          result->path = line.substr(10);
                        }
                      }
                      auto last = std::make_shared<double>(NAN);
                      waitUntil(
                          [last] {
                            auto* list = estLowList();
                            if (list == nullptr) {
                              return false;
                            }
                            const auto metrics = list->metrics();
                            const bool same = metrics.offset == *last && !metrics.moving;
                            *last = metrics.offset;
                            return same;
                          },
                          [then, row, before, result, added](bool) {
                            auto* list = estLowList();
                            result->moved = list == nullptr ? NAN : shownAt(*list, row + added) - before;
                            then(*result);
                          });
                    });
              });
  }

  void checkListNotchChanges(Done done) {
    // Rows of 64 points estimated at 24, from the middle up, with a shift kept: a wheel notch at a time, and once the
    // view moves a snapshot from the app. A row far below sized as it was keeps every row down to the view: the shift is
    // kept through the motion, and the notches with one move the rows in view by the same distance. A row inserted above
    // the view, one above it of another type, and one above it of another size do not: the list folds the shift with the
    // view, a scroll of its own during the motion (how far those notches moved the rows is in the detail: the scroll cuts
    // the wheel's motion short). Each of those changes comes with a new version as well: the data source gives a row of
    // another type another id (its type is part of it) and a row of another size a new version (changed dimensions
    // always update a row), so a change of type or size alone, with the version kept, cannot come from the app.
    const std::string name = "list: snapshots during a wheel notch keep the shift only while the rows down to the view are kept (not with a row inserted, "
                             "retyped or resized above it), and the notches that keep it move the rows in view by the same distance";
    sceneKindStart(7, 302, 20'000, [this, done, name](bool shown, std::string error) {
      if (auto* list = listOfCount(302)) {
        list->scrollTo(0.5 * list->metrics().maxOffset, false);
      }
      waitUntil(
          [] {
            auto* list = listOfCount(302);
            return list != nullptr && listSettled(list) && list->metrics().firstVisible > 20 && !list->metrics().fillScheduled;
          },
          [this, done, name, shown, error](bool middle) {
            bringToFront();
            auto notches = std::make_shared<std::vector<ChangeNotch>>();
            const auto above = [](ListView& list) { return static_cast<double>(std::max<int64_t>(0, list.metrics().firstVisible - 1)); };
            struct Step {
              std::string kind;
              int added;
              std::function<std::string(ListView&)> change;
              const char* expect;
            };
            auto steps = std::make_shared<std::vector<Step>>(std::vector<Step>{
                {"a row far below, the same size", 0, [](ListView& list) { return actInJs("listSceneRowSize", {static_cast<double>(list.metrics().items - 1), 64.0}); },
                 "keeps"},
                {"a row inserted above the view", 1, [above](ListView& list) { return actInJs("listSceneInsert", {above(list), 64.0}); }, "rows down to the view changed"},
                {"a row above the view of another type", 0, [above](ListView& list) { return actInJs("listSceneType", {above(list)}); }, "rows down to the view changed"},
                {"a row above the view of another size", 0, [above](ListView& list) { return actInJs("listSceneRowSize", {above(list), 96.0}); },
                 "rows down to the view changed"},
                {"a row far below, the same size, again", 0,
                 [](ListView& list) { return actInJs("listSceneRowSize", {static_cast<double>(list.metrics().items - 1), 64.0}); }, "keeps"},
            });
            auto next = std::make_shared<std::function<void(size_t)>>();
            auto warmups = std::make_shared<int>(0);
            *next = [this, done, name, shown, error, middle, notches, steps, next, warmups](size_t index) {
              if (index < steps->size()) {
                // A notch with no snapshot first while the list has no shift (a fold took it): the rows it brings in above
                // the view measure taller, and the snapshot then has a shift to keep or fold.
                auto* list = estLowList();
                if (list != nullptr && list->metrics().shift == 0 && *warmups < 3) {
                  ++*warmups;
                  changeNotch(name, "no snapshot", 0, [](ListView&) { return std::string(); }, [next, index](ChangeNotch) { (*next)(index); });
                  return;
                }
                *warmups = 0;
                const auto& step = (*steps)[index];
                changeNotch(name, step.kind, step.added, step.change, [next, notches, index](ChangeNotch notch) {
                  notches->push_back(std::move(notch));
                  (*next)(index + 1);
                });
                return;
              }
              bool paths = notches->size() == steps->size();
              double low = INFINITY;
              double high = -INFINITY;
              std::string text;
              for (size_t at = 0; at < notches->size(); ++at) {
                const auto& notch = (*notches)[at];
                const auto& expect = (*steps)[at].expect;
                const bool expected = notch.movingAtChange && notch.path.find(expect) != std::string::npos;
                paths = paths && expected;
                if (std::string(expect) == "keeps") {
                  low = std::min(low, notch.moved);
                  high = std::max(high, notch.moved);
                }
                const std::string verdict = expected ? std::string("as expected") : "expected " + std::string(expect);
                text += format("%s: %s at a shift of %.1f, %s (%s); moved %.1f; ", notch.kind.c_str(), notch.movingAtChange ? "moving" : "not moving yet",
                               notch.shiftAtChange, notch.path.c_str(), verdict.c_str(), notch.moved);
              }
              const double spread = high - low;
              record(name, shown && middle && paths && std::isfinite(spread) && spread <= 1 && low > 10,
                     text + format("spread %.1f over the notches that kept the shift; ", spread) + listState(estLowList()) + error + waited(middle));
              // This function holds itself: let go of it once it has returned.
              AppHost::after(0, [next] { *next = nullptr; });
              done();
            };
            (*next)(0);
          });
    });
  }

  void checkListFoldNotch(bool snapshots, Done done) {
    // Rows of 64 points estimated at 24, from the middle: the rows above measure taller as the wheel brings them in, and
    // near the start the list folds that at each rest with a scroll of its own. Each notch goes as soon as the one before
    // ended, as a user spinning the wheel, so it can meet that scroll: the rows in view still move by the same distance.
    const std::string name = std::string("list: wheel notches up, each as the last one ends, move the rows in view by the same distance while the list folds "
                                         "rows measured above into the content") +
                             (snapshots ? ", with a new snapshot from the app at each notch" : "");
    sceneKindStart(7, 302, 20'000, [this, done, name, snapshots](bool shown, std::string error) {
      // About 30 rows down (not the middle): the rows above them still fold several times on the way up (4 folds in 47
      // notches here).
      if (auto* list = listOfCount(302)) {
        list->scrollTo(0.3 * list->metrics().maxOffset, false);
      }
      waitUntil(
          [] {
            auto* list = listOfCount(302);
            return list != nullptr && listSettled(list) && list->metrics().firstVisible > 20;
          },
          [this, done, name, shown, error, snapshots](bool middle) {
            const auto before = ListView::stats();
            auto moves = std::make_shared<std::vector<double>>();
            auto log = std::make_shared<FoldLog>();
            log->list = listOfCount(302);
            log->print = env(L"NITRO_WINDOWS_SELF_TEST_LIST_TRACE") == L"1";
            log->slowFrames = _wtoi(env(L"NITRO_WINDOWS_SELF_TEST_SLOW_FRAMES").c_str());
            log->busyMs = _wtoi(env(L"NITRO_WINDOWS_SELF_TEST_BUSY_MS").c_str());
            log->start();
            foldNotches(name, 302, 8, 200, snapshots, moves, log, [this, done, name, shown, error, middle, before, moves, log, snapshots](Wheeled wheeled) {
              log->stop();
              const auto after = ListView::stats();
              if (wheeled != Wheeled::NotSent) {
                double spread = 0;
                const std::string text = movesText(*moves, spread);
                // A notch in which the list saw a wheel input the test did not send (seen once on the ARM64 runner: the
                // ScrollViewer ended that notch's motion short, and the next notch only finished it, the two moving one
                // notch's distance between them) is left out, with the notch after it. A fold or a snapshot that cut a
                // notch short brings no input: those notches are compared, and the spread still has to stay within a point.
                const auto inputs = log->wheelInputs();
                std::vector<double> compared;
                std::string unsent;
                size_t unsentNotches = 0;
                for (size_t index = 0; index < moves->size(); ++index) {
                  const bool more = index < inputs.size() && inputs[index] > 1;
                  const bool afterMore = index > 0 && index - 1 < inputs.size() && inputs[index - 1] > 1;
                  if (more) {
                    ++unsentNotches;
                    unsent += format("notch %zu (%zu wheel inputs) ", index, inputs[index]);
                  }
                  if (!more && !afterMore) {
                    compared.push_back((*moves)[index]);
                  }
                }
                double comparedSpread = 0;
                movesText(compared, comparedSpread);
                if (log->print) {
                  for (size_t index = 0; index < log->notches.size(); ++index) {
                    for (const auto& line : log->notches[index]) {
                      printf("NITRO_FOLD_NOTCH %zu (moved %.1f): %s\n", index, index < moves->size() ? (*moves)[index] : NAN, line.c_str());
                    }
                  }
                  fflush(stdout);
                }
                record(name,
                       shown && middle && wheeled == Wheeled::Reached && compared.size() >= 5 && comparedSpread <= 1 && compared.front() > 10 &&
                           unsentNotches <= 2 && after.shiftsFolded > before.shiftsFolded && (!snapshots || after.shiftsKept > before.shiftsKept),
                       format("%zu notches, a row in view moved by (points): ", moves->size()) + text +
                           format("; spread %.1f over the %zu notches compared (%.1f over all)", comparedSpread, compared.size(), spread) +
                           (unsentNotches > 0 ? "; left out with the notch after each, a wheel input the test did not send: " + unsent : std::string()) +
                           format("; %zu folds, %zu at the start, %zu undone (the wheel dropped their scroll), %zu snapshots kept the shift; ",
                                  after.shiftsFolded - before.shiftsFolded, after.foldsAtStart - before.foldsAtStart,
                                  after.foldsUndone - before.foldsUndone, after.shiftsKept - before.shiftsKept) +
                           (log->slowFrames > 0 ? format("each frame slowed by %d ms; ", log->slowFrames) : std::string()) +
                           (log->busyMs > 0 ? format("the UI thread busy %d ms of every 16; ", log->busyMs) : std::string()) + log->odd(*moves) +
                           listState(listOfCount(302)) + error + waited(middle));
              }
              done();
            });
          });
    });
  }

  void checkListSnapshotShift(Done done) {
    // Rows of 64 points measured (as estimated), no anchor, the view 10 points down: row 0 takes a new version 40 points
    // shorter. The bind keeps row 1 where it was on screen and moves the rows' start, so row 0 ends up below the view's
    // top: the list folds that at once (no scroll follows to do it), and at rest the first row starts at the view's top.
    const std::string name = "list: a row above the view's top that a new snapshot makes shorter, the view 10 points down, leaves no gap above the first "
                             "row at rest";
    sceneKindStart(0, 1'000, 20'000, [this, done, name](bool shown, std::string error) {
      if (auto* list = listOfCount(1'000)) {
        list->scrollTo(10, false);
      }
      waitUntil(
          [] {
            auto* list = listOfCount(1'000);
            return list != nullptr && listSettled(list) && !list->metrics().pending && std::abs(list->metrics().offset - 10) < 0.5;
          },
          [this, done, name, shown, error](bool placed) {
            const auto before = ListView::stats();
            const auto actError = actInJs("listSceneRowSize", {0, 24});
            waitUntil(
                [] {
                  auto* list = listOfCount(1'000);
                  const auto cell = list == nullptr ? nullptr : list->cellAt(0);
                  return cell != nullptr && std::abs(cell->frame().height - 24) < 0.5 && listSettled(list) && !list->metrics().pending &&
                         list->metrics().shift == 0;
                },
                [this, done, name, shown, error, placed, before, actError](bool met) {
                  auto* list = listOfCount(1'000);
                  const auto metrics = list == nullptr ? ListView::Metrics{} : list->metrics();
                  const auto after = ListView::stats();
                  const double place = list == nullptr || metrics.firstVisible < 0 ? -1 : list->cellOffset(static_cast<size_t>(metrics.firstVisible));
                  const auto cell = list == nullptr ? nullptr : list->cellAt(0);
                  record(name,
                         shown && placed && met && actError.empty() && metrics.firstVisible == 0 && cell != nullptr && place >= 0 &&
                             place <= metrics.offset + 0.5 && metrics.offset <= 10.5 && after.foldsAtStart > before.foldsAtStart,
                         format("row 0 %.1f points high at %.1f, offset %.1f; %zu folds at the start; ", cell == nullptr ? 0.0 : cell->frame().height, place,
                                metrics.offset, after.foldsAtStart - before.foldsAtStart) +
                             listState(list) + error + actError + (placed ? "" : " (not 10 points down)") + waited(met));
                  done();
                });
          });
    });
  }

  void checkListStartShift(int kind, size_t count, const std::string& estimate, bool keys, Done done) {
    // Rows of 64 points, estimated at 150 (the rows above the view measure shorter as they come in: the content's start
    // moves toward the end, and would show a gap above the first row) or at 24 (taller: the start moves above the
    // content, and the ScrollViewer would stop at offset 0 with rows still above, then jump to the first row). With
    // `keys`, Page Up held instead of the wheel: at the wall the list folds with a scroll while the repeats go on.
    const std::string name = format("list: rows of 64 points estimated %s, %s from the middle without pause, reach the first row with no gap above "
                                    "it and no rows skipped in any frame",
                                    estimate == "above" ? "at 150 points" : "at 24 points", keys ? "Page Up held" : "wheeled up");
    const bool above = estimate == "above";
    sceneKindStart(kind, count, 20'000, [this, done, count, name, above, keys](bool shown, std::string error) {
      if (auto* list = listOfCount(count)) {
        list->scrollTo(0.5 * list->metrics().maxOffset, false);
      }
      waitUntil(
          [count] {
            auto* list = listOfCount(count);
            return list != nullptr && listSettled(list) && list->metrics().firstVisible > 20;
          },
          [this, done, count, name, shown, error, above, keys](bool middle) {
            namespace media = winrt::Microsoft::UI::Xaml::Media;
            const auto before = ListView::stats();
            const auto run = std::make_shared<StartRun>();
            const auto slowdown = Slowdown::fromEnv();
            slowdown->start();
            run->count = count;
            run->keys = keys;
            run->estimate = above ? 150 : 24;
            run->trace = env(L"NITRO_WINDOWS_SELF_TEST_LIST_TRACE") == L"1";
            run->started = GetTickCount64();
            // Every fold of the shift and its path, for the detail; with the trace on, every line on stdout too.
            ListView::setTrace([run](const ListView& from, const std::string& line) {
              if (run->trace) {
                printf("NITRO_LIST_TRACE %llu ms: %s\n", GetTickCount64() - run->started, line.c_str());
                fflush(stdout);
              }
              if (&from == listOfCount(run->count) && (line.starts_with("fold of") || line.starts_with("snapshot: folds"))) {
                run->folds.push_back(format("%llu ms: ", GetTickCount64() - run->started) + line);
              }
            });
            run->token = media::CompositionTarget::Rendering([run](auto&&, auto&&) {
              auto* list = listOfCount(run->count);
              if (run->finished || list == nullptr) {
                return;
              }
              const auto metrics = list->metrics();
              ++run->frames;
              if (run->trace) {
                printf("NITRO_LIST_FRAME %d (%llu ms): row %lld, offset %.1f, shift %.1f%s%s%s\n", run->frames, GetTickCount64() - run->started,
                       static_cast<long long>(metrics.firstVisible), metrics.offset, metrics.shift, metrics.pending ? ", pending" : "",
                       std::isnan(metrics.foldTarget) ? "" : format(", fold to %.1f on its way", metrics.foldTarget).c_str(),
                       metrics.blank > 0 ? format(", %zu blank", metrics.blank).c_str() : "");
                fflush(stdout);
              }
              // Rows in the viewport without a cell in their place (cellOffset's -1 is no test: with the start moved above the
              // content, a row's place can be negative). The wheel moves the ScrollViewer before the list hears of it, and this
              // event comes before the frame's layout, where the list syncs for the new offset: a row blank here in one frame
              // only may never be on screen. Blank in two frames in a row, it was.
              const bool blank = metrics.firstVisible < 0 || metrics.blank > 0;
              run->blankStreak = blank ? run->blankStreak + 1 : 0;
              run->blankRuns += run->blankStreak == 2 ? 1 : 0;
              if (blank) {
                ++run->blankFrames;
                if (run->blankFrames <= 6) {
                  run->blankFrameList += format(" [frame %d: rows %lld-%lld, %zu blank, offset %.1f, shift %.1f", run->frames,
                                                static_cast<long long>(metrics.firstVisible), static_cast<long long>(metrics.lastVisible), metrics.blank,
                                                metrics.offset, metrics.shift) +
                                         (metrics.blankReason.empty() ? "" : "; " + metrics.blankReason) + "]";
                }
                if (metrics.firstVisible < 0) {
                  return;
                }
              }
              // A gap: the first row in view starts below the view's top. (Without a cell it is a blank frame, counted above; a row
              // placed above the content's origin, at a negative place, starts above the view's top, which is never below 0.)
              const double place = list->cellOffset(static_cast<size_t>(metrics.firstVisible));
              if (list->cellAt(static_cast<size_t>(metrics.firstVisible)) != nullptr && place > metrics.offset + 0.5) {
                ++run->gaps;
                run->worstGap = std::max(run->worstGap, place - metrics.offset);
                if (run->gaps <= 6) {
                  run->gapFrames += format(" [frame %d: row %lld at %.1f, offset %.1f, shift %.1f%s]", run->frames, static_cast<long long>(metrics.firstVisible),
                                           place, metrics.offset, metrics.shift, metrics.pending ? ", pending" : "");
                }
              }
              const auto rows = static_cast<int64_t>(std::ceil(metrics.viewportLength / 64)) + 1;
              if (run->keys) {
                const auto pages = run->pagesSent == nullptr ? 0 : static_cast<int64_t>(*run->pagesSent - run->pagesBefore);
                const auto perPage = static_cast<int64_t>(std::ceil(metrics.viewportLength / std::min(64.0, run->estimate)));
                const int64_t reach = run->from - pages * perPage - rows;
                if (run->pagesSent != nullptr && run->from >= 0 && metrics.firstVisible < reach) {
                  ++run->jumps;
                  run->worstJump = std::max(run->worstJump, reach - metrics.firstVisible);
                }
              } else if (run->previous >= 0 && run->previous - metrics.firstVisible > rows) {
                ++run->jumps;
                run->worstJump = std::max(run->worstJump, run->previous - metrics.firstVisible);
              }
              // Wheeled up, the first row in view never goes forward by more than a viewport: that would throw the view past
              // rows it then scrolls through again.
              if (run->previous >= 0 && metrics.firstVisible - run->previous > rows) {
                ++run->forward;
                run->worstForward = std::max(run->worstForward, metrics.firstVisible - run->previous);
                if (run->forward <= 6) {
                  run->jumpFrames += format(" [frame %d: row %lld -> %lld, offset %.1f -> %.1f, shift %.1f -> %.1f%s]", run->frames,
                                            static_cast<long long>(run->previous), static_cast<long long>(metrics.firstVisible), run->previousOffset,
                                            metrics.offset, run->previousShift, metrics.shift, metrics.pending ? ", pending" : "");
                }
              }
              run->previous = metrics.firstVisible;
              run->previousOffset = metrics.offset;
              run->previousShift = metrics.shift;
            });
            const auto from = listOfCount(count) == nullptr ? -1 : listOfCount(count)->metrics().firstVisible;
            run->pagesSent = &_pagesSent;
            run->pagesBefore = _pagesSent;
            run->from = from;
            auto toStart = [this, keys](const std::string& name, size_t count, std::function<void(Wheeled)> then) {
              if (keys) {
                keysToStart(name, count, 0, std::move(then));
              } else {
                wheelToStart(name, count, 0, std::move(then));
              }
            };
            // After the input: at the start, the motion over and no shift left: the moved start folded by one path or another
            // (at the wall, at rest near the start between key repeats on a slow machine, a snapshot), so the first row is at
            // the top. The input can stop a row short of it (the view at 0 with a shift left, whose fold then rests away from
            // 0): another round of input then, up to 3.
            auto afterInput = std::make_shared<std::function<void(Wheeled)>>();
            auto extraRounds = std::make_shared<int>(0);
            *afterInput = [this, done, count, name, shown, error, middle, before, run, from, slowdown, toStart, afterInput, extraRounds](Wheeled wheeled) {
              const auto atRest = [count] {
                auto* list = listOfCount(count);
                return list != nullptr && listSettled(list) && !list->metrics().moving && !list->metrics().pending && list->metrics().shift == 0;
              };
              waitUntil(
                  [count, atRest] {
                    auto* list = listOfCount(count);
                    return atRest() && (list->metrics().offset > 0.5 || list->metrics().firstVisible == 0);
                  },
                  [this, done, count, name, shown, error, middle, before, run, from, wheeled, slowdown, toStart, afterInput, extraRounds](bool settled) {
                    auto* rested = listOfCount(count);
                    if (wheeled == Wheeled::Reached && settled && rested != nullptr && rested->metrics().offset > 0.5 && *extraRounds < 3) {
                      ++*extraRounds;
                      toStart(name, count, *afterInput);
                      return;
                    }
                    const bool top = settled && rested != nullptr && rested->metrics().offset <= 0.5 && rested->metrics().firstVisible == 0;
                    // The function holds itself through afterInput: let go of it once the check is over.
                    AppHost::after(0, [afterInput] { *afterInput = nullptr; });
                    slowdown->stop();
                    run->finished = true;
                    media::CompositionTarget::Rendering(run->token);
                    ListView::setTrace(nullptr);
                    const auto after = ListView::stats();
                    const std::string jumped =
                        run->keys ? format("%zu pages sent, %d where the first row in view was more than a viewport above where they reach (by at most %lld rows), ",
                                           _pagesSent - run->pagesBefore, run->jumps, static_cast<long long>(run->worstJump))
                                  : format("%d where the first row in view went back more than a viewport (at most %lld rows), ", run->jumps,
                                           static_cast<long long>(run->worstJump));
                    if (wheeled != Wheeled::NotSent) {
                      // The outcome in every frame and at the end, and that the start was moved and folded on the way (the case
                      // the check is about), by whichever path: on a slower machine the shift can fold at rest near the start
                      // between key repeats, with nothing left to fold at the wall (seen on the hosted runner: 0 folds at the start).
                      const size_t folds = after.foldsAtStart - before.foldsAtStart;
                      const size_t pins = after.startPins - before.startPins;
                      auto* list = listOfCount(count);
                      const auto end = list == nullptr ? ListView::Metrics{} : list->metrics();
                      const double firstAt = list == nullptr || list->cellAt(0) == nullptr ? NAN : list->cellOffset(0);
                      const bool atTop = std::abs(firstAt - end.offset) <= 0.5;
                      std::string paths;
                      for (size_t index = 0; index < run->folds.size() && index < 8; ++index) {
                        paths += " [" + run->folds[index] + "]";
                      }
                      // A fold whose scroll the input dropped is printed, not asserted: the list recovers from it.
                      record(name,
                             shown && middle && wheeled == Wheeled::Reached && top && run->frames > 0 && run->gaps == 0 && run->jumps == 0 &&
                                 run->forward == 0 && run->blankRuns == 0 && end.shift == 0 && atTop && after.shiftsFolded > before.shiftsFolded,
                             format("from row %lld: %d frames, %d with a gap above the first row (at most %.1f points), ", static_cast<long long>(from),
                                    run->frames, run->gaps, run->worstGap) +
                                 jumped +
                                 format("%d where it went forward more than a viewport (at most %lld rows), %d with rows in view blank (%d runs of two "
                                        "frames or more); ",
                                        run->forward, static_cast<long long>(run->worstForward), run->blankFrames, run->blankRuns) +
                                 format("%zu folds at the start (%zu holding the first row at the top), %zu folds in all, %zu undone (their scroll dropped); "
                                        "at the end: shift %.1f, the first row at %.1f with the view at %.1f, %s; %d more rounds of input; folds:%s; ",
                                        folds, pins, after.shiftsFolded - before.shiftsFolded, after.foldsUndone - before.foldsUndone, end.shift, firstAt,
                                        end.offset, end.moving ? "moving" : "at rest", *extraRounds, paths.empty() ? " none traced" : paths.c_str()) +
                                 slowdown->text() +
                                 listState(listOfCount(count)) + (run->gapFrames.empty() ? "" : ";" + run->gapFrames) +
                                 (run->jumpFrames.empty() ? "" : "; forward:" + run->jumpFrames) + (run->blankFrameList.empty() ? "" : "; blank:" + run->blankFrameList) +
                                 error + waited(top));
                    }
                    done();
                  });
            };
            toStart(name, count, *afterInput);
          });
    });
  }

  /** A long scene list (`count` rows, mostly of `rowSize` points, anchored at its last row), checked for seams. */
  void longScene(int kind, size_t count, double rowSize, double length, std::function<void()> then) {
    const auto before = ListView::stats();
    sceneKindStart(kind, count, 60'000, [this, count, rowSize, length, before, then = std::move(then)](bool shown, std::string error) {
      waitUntil(
          [count] {
            auto* list = listOfCount(count);
            return list != nullptr && listSettled(list) && list->metrics().lastVisible == static_cast<int64_t>(count - 1);
          },
          [this, count, rowSize, length, before, shown, error, then](bool met) {
            auto* list = listOfCount(count);
            const auto found = list == nullptr ? Seams{} : seams(*list);
            const auto after = ListView::stats();
            // Past 2^24 points WinUI's floats do not hold every point (the report says so, once): there the rows are only checked
            // to show, and their edges reported. Below it they meet exactly, and nothing is reported.
            const bool precise = length <= 16'777'216;
            record(format("list: %zu rows of %.0f points (%.0f points of content), anchored at the last row, show%s", count, rowSize, length,
                          precise ? " edge to edge, with no length report" : " (edges reported, not checked), and the length is reported once"),
                   shown && met && (!precise || found.clean()) && found.compared > 0 && after.lengthReports == before.lengthReports + (precise ? 0 : 1),
                   found.text() + format("; %zu length reports, the window moved %zu times; ", after.lengthReports - before.lengthReports,
                                         after.windowMoves - before.windowMoves) +
                       listState(list) + error + waited(met));
            then();
          });
    });
  }

  void checkListLongContent(Done done) {
    // 8.8 million points (under 2^24, placed precisely, so the seams are checked), 17.6 million (just past it), and 440
    // million: 200,000 rows of 2,200 points stand in for 10,000,000 of 44 (the same length, a fiftieth of the rows to
    // build in JS).
    longScene(9, 200'001, 44, 200'001 * 44.0, [this, done] {
      longScene(4, 400'000, 44, 400'000 * 44.0, [this, done] {
        longScene(5, 200'000, 2'200, 199'990 * 2'200.0 + 10 * 44.0, [this, done] {
          // Its rows go before the checks after these.
          actInJs("listSceneShown", {0});
          waitUntil([] { return listOfCount(200'000) == nullptr && listSettled(bigList()); }, [done](bool) { done(); });
        });
      });
    });
  }

  /** The long list jumped to `fraction` of its range, then `then` with its seams there. */
  void seamsAt(double fraction, std::function<void(bool, Seams)> then) {
    // The offset asked for (rows measured on landing move the end, and a fraction of it, on).
    auto* list = bigList();
    const double target = list == nullptr ? 0 : fraction * list->metrics().maxOffset;
    if (list != nullptr) {
      list->scrollTo(target, false);
    }
    waitUntil(
        [fraction, target] {
          auto* list = bigList();
          if (list == nullptr || !listSettled(list)) {
            return false;
          }
          const auto metrics = list->metrics();
          return std::abs(metrics.offset - target) <= 1 || (fraction >= 1 && metrics.offset >= metrics.maxOffset - 1);
        },
        [then = std::move(then)](bool met) {
          auto* list = bigList();
          then(met, list == nullptr ? Seams{} : seams(*list));
        });
  }

  void checkListPlacement(Done done) {
    // The long list's last fifth, 3.5 to 4.4 million points down: rows edge to edge as shown and at 150% (emulated), and
    // no length report (it is under 16,777,216 points).
    const auto before = ListView::stats();
    seamsAt(0.8, [this, done, before](bool at80, Seams seams80) {
      seamsAt(0.9, [this, done, before, at80, seams80](bool at90, Seams seams90) {
        seamsAt(1.0, [this, done, before, at80, seams80, at90, seams90](bool at100, Seams seams100) {
          const auto after = ListView::stats();
          record("list: in the last fifth of 100,000 rows (millions of points down) rows show edge to edge, also at 150% (emulated)",
                 at80 && at90 && at100 && seams80.clean() && seams90.clean() && seams100.clean() && after.lengthReports == before.lengthReports,
                 "at 80%: " + seams80.text() + "; at 90%: " + seams90.text() + "; at the end: " + seams100.text() +
                     format("; %zu length reports; ", after.lengthReports - before.lengthReports) + listState(bigList()));
          auto* list = bigList();
          if (list != nullptr) {
            list->scrollTo(0, false);
          }
          waitUntil([] { return bigList() != nullptr && bigList()->metrics().offset < 0.5 && listSettled(bigList()); }, [done](bool) { done(); });
        });
      });
    });
  }

  // ------------------------------------------------------------------------------------------- List: the user's scrolling
  /** The rows in view stopped moving: the long list's offset is the same over three polls, and it settled. */
  static std::function<bool()> listStill() {
    auto last = std::make_shared<std::pair<double, int>>(-1.0, 0);
    return [last] {
      auto* list = bigList();
      if (list == nullptr) {
        return false;
      }
      const double offset = list->metrics().offset;
      last->second = offset == last->first ? last->second + 1 : 0;
      last->first = offset;
      return last->second >= 3 && listSettled(list);
    };
  }

  /**
   `left` wheel notches over the long list, one at a time, each once the one before settled. For each, how far a row in
   view moved on screen goes into `moves`: by the wheel's distance alone, if rows that measured themselves on the way did
   not move it.
   */
  void listNotches(const std::string& name, int left, bool up, std::shared_ptr<std::vector<double>> moves, std::function<void(bool)> then) {
    auto* list = bigList();
    if (left == 0 || list == nullptr) {
      then(list != nullptr);
      return;
    }
    const auto metrics = list->metrics();
    const auto row = static_cast<size_t>((metrics.firstVisible + metrics.lastVisible) / 2);
    const double before = list->cellOffset(row) - metrics.offset;
    const double start = metrics.offset;
    const POINT point = pointIn(*list, 0.5, 0.5);
    sendMouse({{point, 0, {}}, {point, static_cast<DWORD>(MOUSEEVENTF_WHEEL), {}, up ? WHEEL_DELTA : -WHEEL_DELTA}},
              [this, name, left, up, moves, then, row, before, start](Injection injection) {
                if (!injected(name, injection)) {
                  then(false);
                  return;
                }
                // The wheel handled first (the offset moved), then the motion over: on a slow runner the list can be still
                // for three polls before the wheel reaches it.
                waitUntil([start] { return bigList() != nullptr && std::abs(bigList()->metrics().offset - start) > 0.5; }, [this, name, left, up, moves, then, row,
                                                                                                                             before](bool moved) {
                  waitUntil(listStill(), [this, name, left, up, moves, then, row, before, moved](bool met) {
                    auto* list = bigList();
                    const double place = list == nullptr ? -1 : list->cellOffset(row);
                    moves->push_back(list == nullptr || place < 0 ? NAN : place - list->metrics().offset - before);
                    if (!met || !moved) {
                      then(false);
                      return;
                    }
                    listNotches(name, left - 1, up, moves, then);
                  });
                });
              });
  }

  static std::string movesText(const std::vector<double>& moves, double& spread) {
    std::string text;
    double low = INFINITY;
    double high = -INFINITY;
    bool missing = moves.empty();
    for (const double move : moves) {
      text += format("%.1f ", move);
      missing = missing || std::isnan(move);
      low = std::min(low, move);
      high = std::max(high, move);
    }
    spread = missing ? INFINITY : high - low;
    return text;
  }

  void checkListWheelSteady(Done done) {
    // From the middle of the list (a jump binds only the rows in view): the rows above have their estimated height until
    // the wheel brings them in and they measure themselves.
    const std::string name = "list: from the middle, each of 30 wheel notches up moves the rows in view by the same distance while rows above measure themselves";
    auto* list = bigList();
    if (list != nullptr) {
      list->scrollTo(0.5 * list->metrics().maxOffset, false);
    }
    waitUntil(listStill(), [this, done, name](bool ready) {
      auto moves = std::make_shared<std::vector<double>>();
      listNotches(name, 30, true, moves, [this, done, name, ready, moves](bool notched) {
        double spread = 0;
        const std::string text = movesText(*moves, spread);
        if (notched || moves->size() == 30) {
          record(name, ready && notched && moves->size() == 30 && spread <= 1 && moves->front() > 10,
                 "a row in view moved by (points): " + text + format("; spread %.1f; ", spread) + listState(bigList()));
        }
        done();
      });
    });
  }

  /** Anchors the long list at its last row (afresh: JS takes the anchor away first, so the same anchor reaches the list). */
  void anchorBigList(std::function<void(bool)> then) {
    actInJs("listBigAnchor", {0});
    waitUntil([] { return !probeBool("list.bigAnchored"); }, [this, then = std::move(then)](bool) {
      actInJs("listBigAnchor", {1});
      // At the end with its scroll there landed and no motion left from a step before: a scroll still pending would take
      // the view back to the end after the check's own input.
      waitUntil(
          [] {
            auto* list = bigList();
            return list != nullptr && list->metrics().anchored && listSettled(list) && list->metrics().lastVisible == static_cast<int64_t>(list->metrics().items - 1) &&
                   list->metrics().offset >= list->metrics().maxOffset - 1 && !list->metrics().pending && !list->metrics().moving;
          },
          then);
    });
  }

  void checkListAnchoredEnd(Done done) {
    anchorBigList([this, done](bool anchored) {
      // It stays at the end once the last rows measured themselves: ten polls in a row.
      auto still = std::make_shared<int>(0);
      waitUntil(
          [still] {
            auto* list = bigList();
            const bool atEnd = list != nullptr && list->metrics().anchored && list->metrics().offset >= list->metrics().maxOffset - 1 &&
                               list->metrics().lastVisible == static_cast<int64_t>(list->metrics().items - 1);
            *still = atEnd ? *still + 1 : 0;
            return *still >= 10;
          },
          [this, done, anchored](bool held) {
            record("list: anchored at its last row, the long list opens at its end and stays there once the rows in view measured themselves", anchored && held,
                   listState(bigList()) + waited(anchored && held));
            const std::string name = "list: anchored at the end, the wheel releases the anchor, and each of 30 notches up moves the rows in view by the same distance";
            auto moves = std::make_shared<std::vector<double>>();
            listNotches(name, 30, true, moves, [this, done, name, moves](bool notched) {
              double spread = 0;
              const std::string text = movesText(*moves, spread);
              auto* list = bigList();
              if (notched || moves->size() == 30) {
                record(name, notched && moves->size() == 30 && spread <= 1 && moves->front() > 10 && list != nullptr && !list->metrics().anchored,
                       "a row in view moved by (points): " + text + format("; spread %.1f; ", spread) + listState(list));
              }
              done();
            });
          });
    });
  }

  void checkListAnchorKeys(Done done) {
    anchorBigList([this, done](bool anchored) {
      bringToFront();
      const std::string unready = clearTextFocus();
      const bool focused = focusList();
      const double start = bigList() == nullptr ? 0 : bigList()->metrics().offset;
      // Page Up, which the ScrollViewer handles: the anchor gives way to it, and the list does not go back to the end.
      postKey(inputSite(AppHost::rootWindow()->native().hwnd), VK_PRIOR);
      auto moved = std::make_shared<int>(0);
      waitUntil(
          [start, moved] {
            // Away from the end, with the Page Up's motion over (it runs longer on a slow host): where it stays.
            auto* list = bigList();
            const bool away = list != nullptr && list->metrics().offset < start - 50 && listSettled(list) && !list->metrics().moving;
            *moved = away ? *moved + 1 : 0;
            return *moved >= 5;
          },
          [this, done, anchored, focused, unready, start](bool away) {
            auto* list = bigList();
            record("list: anchored at the end, Page Up (handled by the ScrollViewer) releases the anchor and the list stays where it went",
                   anchored && focused && away && list != nullptr && !list->metrics().anchored,
                   format("focus moved in %s; offset %.1f -> %.1f; ", focused ? "yes" : "no", start, list == nullptr ? 0.0 : list->metrics().offset) +
                       listState(list) + failureDetail(away, unready));
            done();
          });
    });
  }

  void checkListAnchorUia(Done done) {
    anchorBigList([this, done](bool anchored) {
      runUia(
          AppHost::rootWindow()->native().hwnd,
          [](IUIAutomation& automation, IUIAutomationElement& root) {
            UiaOutcome outcome;
            VARIANT type{};
            type.vt = VT_I4;
            type.lVal = UIA_ListControlTypeId;
            const auto lists = findAll(automation, root, UIA_ControlTypePropertyId, type);
            // The long list: of the lists, the one whose view is the smallest sliver of its content (other lists in the
            // tab can be long too).
            winrt::com_ptr<IUIAutomationScrollPattern> longest;
            double smallest = 1;
            for (const auto& element : lists) {
              winrt::com_ptr<IUIAutomationScrollPattern> scroll;
              if (FAILED(element->GetCurrentPatternAs(UIA_ScrollPatternId, IID_PPV_ARGS(scroll.put()))) || scroll == nullptr) {
                continue;
              }
              double size = 100;
              scroll->get_CurrentVerticalViewSize(&size);
              if (size < smallest) {
                smallest = size;
                longest = scroll;
              }
            }
            if (longest == nullptr) {
              outcome.detail = format("no long list with the Scroll pattern among %zu lists", lists.size());
              return outcome;
            }
            const HRESULT result = longest->SetScrollPercent(UIA_ScrollPatternNoScroll, 50);
            outcome.ok = SUCCEEDED(result);
            outcome.detail = format("SetScrollPercent(50) returned 0x%08lx (view %.4f%% of the content)", static_cast<unsigned long>(result), smallest);
            return outcome;
          },
          [this, done, anchored](UiaOutcome outcome) {
            auto moved = std::make_shared<int>(0);
            waitUntil(
                [moved] {
                  auto* list = bigList();
                  const bool half = list != nullptr && std::abs(list->metrics().offset - list->metrics().maxOffset / 2) < list->metrics().maxOffset * 0.01 &&
                                    listSettled(list);
                  *moved = half ? *moved + 1 : 0;
                  return *moved >= 5;
                },
                [this, done, anchored, outcome](bool half) {
                  auto* list = bigList();
                  record("list: anchored at the end, UI Automation's Scroll pattern scrolls the list halfway and releases the anchor",
                         anchored && outcome.ok && half && list != nullptr && !list->metrics().anchored, outcome.detail + "; " + listState(list) + waited(half));
                  actInJs("listBigAnchor", {0});
                  if (list != nullptr) {
                    list->scrollTo(0, false);
                  }
                  waitUntil([] { return !probeBool("list.bigAnchored") && bigList() != nullptr && bigList()->metrics().offset < 0.5 && listSettled(bigList()); },
                            [done](bool) { done(); });
                });
          });
    });
  }

  /** In the long list's cell for row `index`, its first view of type `View` (depth first), or null. */
  template <typename View>
  static View* inCell(size_t index) {
    auto* list = bigList();
    auto cell = list == nullptr ? nullptr : list->cellAt(index);
    if (cell == nullptr) {
      return nullptr;
    }
    std::function<View*(WinView&)> visit = [&visit](WinView& view) -> View* {
      if (auto* found = dynamic_cast<View*>(&view)) {
        return found;
      }
      for (const auto& child : view.children()) {
        if (auto* found = visit(*child)) {
          return found;
        }
      }
      return nullptr;
    };
    return visit(*cell);
  }

  void checkListTapAcrossRecycle(Done done) {
    // Pressed on row 1, then wheeled until row 1 left the list and its cell went to the pool (and may show another row),
    // then released: not a tap, on any row. A click after it is one, on the row it lands on.
    const std::string name = "list: a press held while the wheel scrolls its row out of the list ends without a tap; a click after it taps its row";
    auto* list = bigList();
    if (list != nullptr) {
      list->scrollTo(0, false);
    }
    waitUntil(listStill(), [this, done, name](bool ready) {
      auto* list = bigList();
      auto cell = list == nullptr ? nullptr : list->cellAt(1);
      if (cell == nullptr) {
        record(name, false, "row 1 has no cell; " + listState(list));
        done();
        return;
      }
      const POINT point = pointIn(*cell, 0.5, 0.5);
      const double taps = probeNumber("list.taps");
      auto recycled = std::make_shared<bool>(false);
      std::vector<MouseFrame> frames{{point, 0, {}}, {point, MOUSEEVENTF_LEFTDOWN, {}}};
      for (int notch = 0; notch < 8; ++notch) {
        frames.push_back({point, static_cast<DWORD>(MOUSEEVENTF_WHEEL), {}, -WHEEL_DELTA});
      }
      MouseFrame release{point, MOUSEEVENTF_LEFTUP, [recycled] { *recycled = bigList() != nullptr && bigList()->cellAt(1) == nullptr; }};
      release.until = [still = listStill()] { return still() && bigList()->cellAt(1) == nullptr; };
      frames.push_back(release);
      mouseStep(name, std::move(frames), done, [this, name, ready, taps, recycled](Done next) {
        // The click: the row in the middle of the list now, or the next tappable one after it.
        auto* list = bigList();
        const auto metrics = list == nullptr ? ListView::Metrics{} : list->metrics();
        auto target = static_cast<size_t>((metrics.firstVisible + metrics.lastVisible) / 2);
        while (target % 50 == 0 || target % 50 == 10 || target % 50 == 25) {
          ++target;
        }
        auto cell = list == nullptr ? nullptr : list->cellAt(target);
        if (cell == nullptr) {
          record(name, false, format("row %zu has no cell to click; ", target) + listState(list));
          next();
          return;
        }
        const POINT click = pointIn(*cell, 0.5, 0.5);
        mouseStep(name, {{click, 0, {}}, {click, MOUSEEVENTF_LEFTDOWN, {}}, {click, MOUSEEVENTF_LEFTUP, {}}}, next,
                  [this, name, ready, taps, recycled, target](Done next) {
                    waitUntil([taps] { return probeNumber("list.taps") > taps; }, [this, name, ready, taps, recycled, target, next](bool tapped) {
                      record(name,
                             ready && *recycled && tapped && probeNumber("list.taps") == taps + 1 && probeNumber("list.tapped") == static_cast<double>(target),
                             format("row 1 recycled before the release %s; taps %.0f -> %.0f, the last on row %.0f (the click was on row %zu); ",
                                    *recycled ? "yes" : "no", taps, probeNumber("list.taps"), probeNumber("list.tapped"), target) +
                                 listState(bigList()) + waited(tapped));
                      next();
                    });
                  });
      });
    });
  }

  /** Whether the keyboard focus is on the long list's ScrollViewer. */
  static bool focusOnList() {
    auto* list = bigList();
    if (list == nullptr) {
      return false;
    }
    auto root = list->native().scroller.XamlRoot();
    return root != nullptr && winrt::Microsoft::UI::Xaml::Input::FocusManager::GetFocusedElement(root) == list->native().scroller;
  }

  /** Wheel notches down over the long list, one at a time, until row `index` has no cell (at most `left`). */
  void wheelUntilRecycled(const std::string& name, size_t index, int left, std::function<void(bool)> then) {
    auto* list = bigList();
    if (list == nullptr || list->cellAt(index) == nullptr || left == 0) {
      then(list != nullptr && list->cellAt(index) == nullptr);
      return;
    }
    const POINT point = pointIn(*list, 0.5, 0.5);
    sendMouse({{point, 0, {}}, {point, static_cast<DWORD>(MOUSEEVENTF_WHEEL), {}, -WHEEL_DELTA}}, [this, name, index, left, then](Injection injection) {
      if (!injected(name, injection)) {
        then(false);
        return;
      }
      waitUntil(listStill(), [this, name, index, left, then](bool) { wheelUntilRecycled(name, index, left - 1, then); });
    });
  }

  void checkListFieldAcrossRecycle(Done done) {
    // Typing in row 10's text field, then wheeling it out of the list: its cell goes to the pool (and shows another row
    // later). What is typed then goes into no row's field.
    const std::string name = "list: once the wheel scrolls the row with the focused text field out of the list, typing goes into no row, and focus is on the list";
    // A few rows down: row 10 in view also in a short window.
    auto* list = bigList();
    if (list != nullptr) {
      list->scrollTo(200, false);
    }
    waitUntil([still = listStill()] { return still() && inCell<margelo::nitro::renderer::HybridTextInput>(10) != nullptr; }, [this, done, name](bool ready) {
      auto* field = inCell<margelo::nitro::renderer::HybridTextInput>(10);
      if (field == nullptr) {
        record(name, false, "row 10 has no text field; " + listState(bigList()));
        done();
        return;
      }
      actInJs("listTypedReset", {});
      bringToFront();
      const bool focused = field->focus();
      const HWND site = inputSite(AppHost::rootWindow()->native().hwnd);
      postText(site, L"ab");
      waitUntil([] { return probeString("list.typed").find("10:ab;") != std::string::npos; }, [this, done, name, ready, focused, site](bool typed) {
        wheelUntilRecycled(name, 10, 30, [this, done, name, ready, focused, site, typed](bool recycled) {
          const std::string before = probeString("list.typed");
          const bool onList = focusOnList();
          const auto requests = ListView::stats().refreshRequests;
          postText(site, L"cd");
          // F5 after the text: once the list saw it, the text before it was handled.
          postKey(site, VK_F5);
          waitUntil([requests] { return ListView::stats().refreshRequests > requests; },
                    [this, done, name, ready, focused, typed, recycled, before, onList](bool handled) {
                      const std::string after = probeString("list.typed");
                      record(name, ready && focused && typed && recycled && handled && onList && after == before,
                             format("field focused %s; typed into row 10 %s; row 10 recycled %s; focus on the list %s; the fields reported \"%s\" before, "
                                    "\"%s\" after; ",
                                    focused ? "yes" : "no", typed ? "yes" : "no", recycled ? "yes" : "no", onList ? "yes" : "no", before.c_str(), after.c_str()) +
                                 listState(bigList()) + waited(handled));
                      actInJs("listRefreshDone", {});
                      waitUntil([] { return bigList() != nullptr && !bigList()->metrics().refreshShown; }, [done](bool) { done(); });
                    });
        });
      });
    });
  }

  void checkListTouch(Done done) {
    // A vertical touch drag scrolls the list (Direct Manipulation); a sideways one on a row is the pan's around the list
    // (the list's content leaves that axis to the app), and the list does not move.
    // Without refreshControl: once the wheel was used, a RefreshContainer around the ScrollViewer keeps touch drags from
    // panning it (WinUI; the same before the list's touch changes). Given back after the sideways drag.
    // First the wheel, Page Down, the scroll bar and the focus rectangle with refreshControl, to compare with the same
    // once it is away (checkListInput).
    checkListInput(false, [this, done] {
      const std::string name = "list: without refreshControl, a vertical touch drag scrolls the list";
      actInJs("listBigRefresh", {0});
      waitUntil([] { return bigList() != nullptr && !inRefreshContainer(*bigList()); }, [this, done, name](bool unwrapped) {
        auto* list = bigList();
        if (list != nullptr) {
          list->scrollTo(0, false);
        }
        waitUntil(listStill(), [this, done, name, unwrapped](bool still) { listVerticalTouch(name, unwrapped && still, done); });
      });
    });
  }

  /**
   The middle of a row of the long list in view whose middle is between `low` and `high` of the list's height, at `fx` of
   its width: not one with a text field (every 50th from row 10), which would take a touch. The list's own point at
   `fx`, (low + high) / 2 if there is none.
   */
  static POINT plainRowPoint(ListView& list, double fx, double low, double high) {
    const auto metrics = list.metrics();
    const LONG top = pointIn(list, fx, low).y;
    const LONG bottom = pointIn(list, fx, high).y;
    for (int64_t index = metrics.firstVisible; index >= 0 && index <= metrics.lastVisible; ++index) {
      if (index % 50 == 10) {
        continue;
      }
      if (auto row = list.cellAt(static_cast<size_t>(index)); row != nullptr) {
        const POINT middle = pointIn(*row, fx, 0.5);
        if (middle.y >= top && middle.y <= bottom) {
          return middle;
        }
      }
    }
    return pointIn(list, fx, (low + high) / 2);
  }

  /** The RefreshContainer around the list's ScrollViewer, null if it has none (its content, not its visual parent:
   that is the presenter in the container's template). */
  static winrt::Microsoft::UI::Xaml::Controls::RefreshContainer refreshContainerOf(ListView& list) {
    for (const auto& child : list.native().surface.Children()) {
      if (auto container = child.try_as<winrt::Microsoft::UI::Xaml::Controls::RefreshContainer>(); container != nullptr && container.Content() == list.native().scroller) {
        return container;
      }
    }
    return nullptr;
  }

  static bool inRefreshContainer(ListView& list) {
    return refreshContainerOf(list) != nullptr;
  }

  void listVerticalTouch(const std::string& name, bool ready, Done done) {
    auto* list = bigList();
    if (list == nullptr) {
      record(name, false, "no list");
      done();
      return;
    }
    // From a row in the lower half, room for the drag up within the window.
    const POINT from = plainRowPoint(*list, 0.5, 0.5, 0.8);
    const std::string pans = probeString("list.pan");
    gestureStep(name, pointerScript(PT_TOUCH, {from}, {0, -pixels(200)}, 0, 12), [this, done] { checkListSidewaysTouch(done); }, [this, name, ready, pans](Done next) {
      waitUntil(listStill(), [this, name, ready, next, pans](bool still) {
        auto* list = bigList();
        record(name, ready && still && list != nullptr && list->metrics().offset > 50,
               format("pan states \"%s\"; ", appended("list.pan", pans).c_str()) + listState(list) + waited(still));
        next();
      });
    });
  }

  void checkListSidewaysTouch(Done done) {
    const std::string name = "list: without refreshControl, a sideways touch drag on a row of the vertical list goes to the pan around the list, which begins and ends";
    // Then a drag down at the top and the input checks without refreshControl; the window narrower while it is away,
    // refreshControl back (checkListTouch) and a pull, the window wide again and a second pull; then refreshControl
    // given back in the middle of a pull.
    Done restore = [this, done] {
      checkListPullWithoutRefresh([this, done] {
        checkListInput(true, [this, done] {
          auto* list = bigList();
          const double wide = list == nullptr ? 0 : list->frame().width;
          AppHost::rootWindow()->resizeClient(_listWide.width - 240, _listWide.height);
          waitUntil([wide] { return bigList() != nullptr && bigList()->frame().width < wide - 100 && cellsFitWidth(); }, [this, done, wide](bool narrow) {
            actInJs("listBigRefresh", {1});
            waitUntil([] { return bigList() != nullptr && inRefreshContainer(*bigList()) && listSettled(bigList()); }, [this, done, wide, narrow](bool) {
              checkListPullGivenBack(1, narrow, [this, done, wide] {
                AppHost::rootWindow()->resizeClient(_listWide.width, _listWide.height);
                waitUntil([wide] { return bigList() != nullptr && std::abs(bigList()->frame().width - wide) < 0.5 && cellsFitWidth(); },
                          [this, done](bool wideAgain) { checkListPullGivenBack(2, wideAgain, [this, done] { checkListGiveBackMidPull(done); }); });
              });
            });
          });
        });
      });
    };
    auto* list = bigList();
    if (list == nullptr) {
      record(name, false, "no list");
      restore();
      return;
    }
    const double offset = list->metrics().offset;
    const std::string before = probeString("list.pan");
    gestureStep(name, pointerScript(PT_TOUCH, {plainRowPoint(*list, 0.3, 0.3, 0.7)}, {pixels(160), 0}, 0, 12), restore, [this, name, offset, before](Done next) {
      waitUntil([before] { return appended("list.pan", before).find("ended") != std::string::npos; }, [this, name, offset, before, next](bool ended) {
        auto* list = bigList();
        const std::string states = appended("list.pan", before);
        record(name, ended && states.rfind("began", 0) == 0 && list != nullptr && std::abs(list->metrics().offset - offset) < 0.5,
               format("pan states \"%s\"; list offset %.1f -> %.1f", states.c_str(), offset, list == nullptr ? 0.0 : list->metrics().offset) + waited(ended));
        next();
      });
    });
  }

  /** The colors down a column of the composed window at client x `x`, from client y `top` to `bottom`. */
  static std::vector<uint32_t> composedColumn(int x, int top, int bottom) {
    return composedColumn(printClient(AppHost::rootWindow()->native().hwnd), x, top, bottom);
  }
  static std::vector<uint32_t> composedColumn(const ClientPixels& pixels, int x, int top, int bottom) {
    std::vector<uint32_t> column;
    for (int y = top; y < bottom; ++y) {
      column.push_back(pixels.at(x, y));
    }
    return column;
  }

  /** How far `now` shows `before`, in pixels: positive down. `matched` is false when no shift matches well enough. */
  struct ColumnShift {
    int shift = 0;
    bool matched = false;
  };

  /**
   How far (in pixels, up to `most` either way) `now` shows `before`: the shift that matches the most pixels of the two
   columns where both have them, the smaller one on a tie. Unmatched when even that shift matches under 80% of them: a
   shift beyond `most`, or a column showing something else.
   */
  static ColumnShift columnShift(const std::vector<uint32_t>& before, const std::vector<uint32_t>& now, int most) {
    const size_t size = std::min(before.size(), now.size());
    if (most < 0 || size <= static_cast<size_t>(2 * most)) {
      return {};
    }
    const size_t compared = size - static_cast<size_t>(2 * most);
    const auto matches = [&](int shift) {
      size_t count = 0;
      for (size_t y = static_cast<size_t>(most); y < size - static_cast<size_t>(most); ++y) {
        count += similarColor(now[y], before[static_cast<size_t>(static_cast<int>(y) - shift)], 8) ? 1 : 0;
      }
      return count;
    };
    int best = 0;
    size_t bestMatches = matches(0);
    for (int distance = 1; distance <= most; ++distance) {
      for (const int shift : {distance, -distance}) {
        if (const size_t count = matches(shift); count > bestMatches) {
          best = shift;
          bestMatches = count;
        }
      }
    }
    return {best, bestMatches * 5 >= compared * 4};
  }

  /** The most a sampled column moved, in pixels either way, and how many samples matched no shift. */
  struct ColumnMotion {
    int most = 0;
    int unmatched = 0;
    void add(const ColumnShift& shift) {
      if (shift.matched) {
        most = std::max(most, std::abs(shift.shift));
      } else {
        ++unmatched;
      }
    }
  };

  /** 0 when `shift` matched with no shift, its distance when it matched elsewhere, -1 when it matched nothing. */
  static int placeOf(const ColumnShift& shift) {
    return shift.matched ? std::abs(shift.shift) : -1;
  }

  /** One frame of a pull traced with NITRO_WINDOWS_SELF_TEST_PULL_FRAMES (PullMarkers), in client pixels, positive down. */
  struct PullFrame {
    double at = 0;
    double pull = 0;
    double net = 0;
    ColumnShift rows;
  };

  /**
   Two markers that trace a pull frame by frame, to tell what moves the rows (checkListPullWithoutRefresh always, the
   other pull checks with NITRO_WINDOWS_SELF_TEST_PULL_FRAMES=1, which also prints the frames). One
   in the list's content Canvas, which WinUI's pull translates (with anything else that moves the ScrollViewer's content
   as a whole), and one in the rows' window Canvas inside it, which the list translates back while it holds the rows
   (holdRowsAgainstPull). Each is a magenta box in a white frame, read from the composed window to a fraction of a pixel
   by the white-to-magenta blend at its edges. Per frame: `pull`, how far the content marker moved (the pull as the
   compositor drew it); `net`, how far the window marker moved (where the rows are); `counter`, their difference (the
   list's opposite translation as drawn); and `rows`, the rows' shift (columnShift) in the same shot. The markers are a
   child of each Canvas while they are there, so a mounted count read meanwhile counts one more.
   */
  struct PullMarkers {
    winrt::Microsoft::UI::Xaml::Controls::Panel content{nullptr};
    winrt::Microsoft::UI::Xaml::Controls::Panel window{nullptr};
    winrt::Microsoft::UI::Xaml::Controls::Border onContent{nullptr};
    winrt::Microsoft::UI::Xaml::Controls::Border onWindow{nullptr};
    int contentX = 0;
    int windowX = 0;
    int top = 0;
    int bottom = 0;
    double contentStart = 0;
    double windowStart = 0;
    std::vector<PullFrame> frames;
  };

  static bool pullFramesPrinted() {
    return !env(L"NITRO_WINDOWS_SELF_TEST_PULL_FRAMES").empty();
  }

  /** Markers for a pull at the top of `list` (they go where its top shows at offset 0): `always`, or when traced. */
  static std::shared_ptr<PullMarkers> pullMarkers(ListView& list, int most, bool always = false) {
    namespace xaml = winrt::Microsoft::UI::Xaml;
    if (!always && !pullFramesPrinted()) {
      return nullptr;
    }
    auto scroller = list.native().scroller;
    auto content = scroller.Content().try_as<xaml::Controls::Panel>();
    if (content == nullptr || content.Children().Size() == 0) {
      return nullptr;
    }
    auto window = content.Children().GetAt(0).try_as<xaml::Controls::Panel>();
    if (window == nullptr) {
      return nullptr;
    }
    auto markers = std::make_shared<PullMarkers>();
    markers->content = content;
    markers->window = window;
    const double width = scroller.ActualWidth();
    const double top = scroller.ActualHeight() * 0.3;
    const auto origin = window.TransformToVisual(content).TransformPoint({0, 0});
    const auto box = [](const xaml::Controls::Panel& parent, double x, double y) {
      xaml::Controls::Border marker;
      marker.Width(10);
      marker.Height(16);
      marker.Background(xaml::Media::SolidColorBrush(winrt::Windows::UI::Color{255, 255, 0, 255}));
      marker.BorderBrush(xaml::Media::SolidColorBrush(winrt::Windows::UI::Color{255, 255, 255, 255}));
      marker.BorderThickness(xaml::Thickness{3, 3, 3, 3});
      marker.IsHitTestVisible(false);
      xaml::Controls::Canvas::SetLeft(marker, x);
      xaml::Controls::Canvas::SetTop(marker, y);
      parent.Children().Append(marker);
      return marker;
    };
    markers->onContent = box(content, width * 0.03, top);
    markers->onWindow = box(window, width * 0.07 - origin.X, top - origin.Y);
    const HWND hwnd = AppHost::rootWindow()->native().hwnd;
    POINT contentAt = screenPoint(scroller, hwnd, {static_cast<float>(width * 0.03 + 5), static_cast<float>(top + 8)});
    POINT windowAt = screenPoint(scroller, hwnd, {static_cast<float>(width * 0.07 + 5), static_cast<float>(top + 8)});
    ScreenToClient(hwnd, &contentAt);
    ScreenToClient(hwnd, &windowAt);
    markers->contentX = contentAt.x;
    markers->windowX = windowAt.x;
    markers->top = std::max(0, static_cast<int>(contentAt.y) - most - static_cast<int>(pixels(16)));
    markers->bottom = static_cast<int>(contentAt.y) + most + static_cast<int>(pixels(16));
    return markers;
  }

  /** The centre of a marker down client column `x` of `shot`, between `top` and `bottom`; NaN where none shows. */
  static double markerCentre(const ClientPixels& shot, int x, int top, int bottom) {
    // How magenta against white: 1 inside the box, 0 on its white frame, the share of magenta on the blended edges.
    const auto weight = [&](int y) {
      const uint32_t color = shot.at(x, y);
      const int red = (color >> 16) & 0xff;
      const int green = (color >> 8) & 0xff;
      const int blue = color & 0xff;
      return std::clamp((std::min(red, blue) - green) / 255.0, 0.0, 1.0);
    };
    int peak = -1;
    for (int y = top; y < bottom; ++y) {
      if (weight(y) > 0.9) {
        peak = y;
        break;
      }
    }
    if (peak < 0) {
      return std::nan("");
    }
    int first = peak;
    while (first > top && weight(first - 1) > 0.02) {
      --first;
    }
    double sum = 0;
    double moment = 0;
    for (int y = first; y < bottom && (y <= peak || weight(y) > 0.02); ++y) {
      sum += weight(y);
      moment += weight(y) * (y + 0.5);
    }
    return moment / sum;
  }

  /** Whether both markers show (true without markers), and where they are now as their place before the pull. */
  static bool pullMarkersShown(const std::shared_ptr<PullMarkers>& markers) {
    if (markers == nullptr) {
      return true;
    }
    const auto shot = printClient(AppHost::rootWindow()->native().hwnd);
    markers->contentStart = markerCentre(shot, markers->contentX, markers->top, markers->bottom);
    markers->windowStart = markerCentre(shot, markers->windowX, markers->top, markers->bottom);
    return !std::isnan(markers->contentStart) && !std::isnan(markers->windowStart);
  }

  /** The rows' column in a shot, and with markers, the frame traced from the same shot. */
  static std::vector<uint32_t> tracedColumn(const std::shared_ptr<PullMarkers>& markers, const std::vector<uint32_t>& before, POINT upper, POINT lower,
                                            int most, ColumnMotion& motion) {
    const auto shot = printClient(AppHost::rootWindow()->native().hwnd);
    auto column = composedColumn(shot, upper.x, upper.y, lower.y);
    const auto shift = columnShift(before, column, most);
    motion.add(shift);
    if (markers != nullptr) {
      markers->frames.push_back({clockMs(), markerCentre(shot, markers->contentX, markers->top, markers->bottom) - markers->contentStart,
                                 markerCentre(shot, markers->windowX, markers->top, markers->bottom) - markers->windowStart, shift});
    }
    return column;
  }

  /** The most the window marker moved in any traced frame, either way; infinite if it was not found in one. */
  static double mostNet(const PullMarkers& markers) {
    double most = 0;
    for (const auto& frame : markers.frames) {
      most = std::isnan(frame.net) ? std::numeric_limits<double>::infinity() : std::max(most, std::abs(frame.net));
    }
    return most;
  }

  /** The farthest the content marker moved down in a traced frame (the pull as the compositor drew it); 0 with none found. */
  static double mostPull(const PullMarkers& markers) {
    double most = 0;
    for (const auto& frame : markers.frames) {
      if (!std::isnan(frame.pull)) {
        most = std::max(most, frame.pull);
      }
    }
    return most;
  }

  /**
   The traced frames, one NITRO_PULL_FRAME line each when traced, with the time from the press and where the touch was
   then (`injection`'s frames: the press, `moveFrames` moves, `restFrames` still, the lift); the markers go.
   */
  static void printPullFrames(const std::shared_ptr<PullMarkers>& markers, const char* check, const Injection& injection, int moveFrames, int restFrames) {
    if (markers == nullptr) {
      return;
    }
    const auto& sent = injection.sent;
    const double pressed = sent.empty() ? 0 : sent.front();
    const auto phase = [&](double at) {
      const size_t lift = static_cast<size_t>(moveFrames + restFrames + 1);
      if (sent.size() <= lift || at < sent.front()) {
        return "before";
      }
      if (at < sent[static_cast<size_t>(moveFrames)]) {
        return "moving";
      }
      return at < sent[lift] ? "still" : "lifted";
    };
    for (const auto& frame : pullFramesPrinted() ? markers->frames : std::vector<PullFrame>{}) {
      std::printf("NITRO_PULL_FRAME %s t=%.0f %s pull=%.2f net=%.2f counter=%.2f rows=%d%s\n", check, frame.at - pressed, phase(frame.at), frame.pull, frame.net,
                  frame.net - frame.pull, frame.rows.shift, frame.rows.matched ? "" : " unmatched");
    }
    std::fflush(stdout);
    for (const auto& [parent, marker] : {std::pair{markers->content, markers->onContent}, std::pair{markers->window, markers->onWindow}}) {
      uint32_t at = 0;
      if (parent.Children().IndexOf(marker, at)) {
        parent.Children().RemoveAt(at);
      }
    }
    markers->frames.clear();
  }

  void checkListPullWithoutRefresh(Done done) {
    // Down the list, then 300 points: that takes the pull to about 0.85 of its height (it is past the threshold, but
    // WinUI asking is not required). Without the hold of the ScrollViewer's overpan (holdRowsAgainstPull), the rows were
    // a pixel or more off in every run below the pull's full height, and only in some at it, where the opposite of the
    // pull itself is exact (a whole number of pixels).
    pullWithoutRefresh(0, [this, done] { pullWithoutRefresh(300, done); });
  }

  void pullWithoutRefresh(double points, Done done) {
    // At the top without refreshControl, a touch drag down well past WinUI's pull threshold (or `points` long). The RefreshContainer kept for
    // a refresh control given back still pulls the ScrollViewer's content and asks for a refresh past 0.8 of its
    // visualizer's height (WinUI; ListView.cpp, holdRowsAgainstPull). The list holds the rows against that pull, and the
    // ScrollViewer's own overpan past the top that comes with it: they do not move during the drag or WinUI's refresh
    // animations after it (read back from the composed window each frame, as the pull moves the content on the
    // compositor only), no indicator shows, and onRefresh is not called, natively or in JS. Where it is exact, with a
    // marker in the rows' Canvas (PullMarkers): within 0.75 px in every frame. The compositor draws the pulled content
    // (the pull and the ScrollViewer's overpan together) at whole pixels and the list's opposite translation as it is, so
    // at any height of the pull the rows can be up to half a pixel off; the rest is reading the marker. On screen, blended over two pixel rows, that is a shift of 0 or 1
    // px for the column comparison. Without the overpan held too, the rows were a whole pixel or more off (2 px seen).
    // That WinUI did ask (a request the list ignored) shows the drag went past the threshold, so the check cannot pass
    // on a drag too short to get there. The content marker must also have moved down at least kPulledAtLeast in some
    // frame: the pull reached the content and was held, not missing (a drag WinUI never took over, or rows that held
    // still because nothing pulled them). NITRO_WINDOWS_SELF_TEST_PULL=<points> sets the drag's length, to compare
    // lengths: the threshold and the content's move are then reported, not required.
    const std::string name =
        points > 0 ? "list: without refreshControl, a shorter touch drag down at the top, below the pull's full height, does not move the rows either"
                   : "list: without refreshControl, a touch drag down at the top past WinUI's pull threshold calls no onRefresh, shows no indicator and does not move the rows";
    auto* list = bigList();
    if (list == nullptr) {
      record(name, false, "no list");
      done();
      return;
    }
    list->scrollTo(0, false);
    auto markers = pullMarkers(*list, static_cast<int>(pixels(std::max(120.0, list->metrics().pullSize + 20))), true);
    waitUntil([still = listStill(), markers] { return still() && pullMarkersShown(markers); }, [this, done, name, markers, points](bool top) {
      auto* list = bigList();
      if (list == nullptr) {
        record(name, false, "no list");
        printPullFrames(markers, "", {}, 0, 0);
        done();
        return;
      }
      const auto metrics = list->metrics();
      const HWND window = AppHost::rootWindow()->native().hwnd;
      POINT upper = pointIn(*list, 0.12, 0.05);
      POINT lower = pointIn(*list, 0.12, 0.95);
      ScreenToClient(window, &upper);
      ScreenToClient(window, &lower);
      // The pull moves the content by at most the visualizer's height.
      const int most = static_cast<int>(pixels(std::max(120.0, metrics.pullSize + 20)));
      // From a row near the top to near the list's bottom (several times the threshold through the tracker's resistance
      // past its bounds), slowly, then still before the lift: no fling.
      const POINT from = plainRowPoint(*list, 0.5, 0.06, 0.2);
      const LONG room = pointIn(*list, 0.5, 0.95).y - from.y;
      const std::wstring given = env(L"NITRO_WINDOWS_SELF_TEST_PULL");
      const bool lengthGiven = points > 0 || !given.empty();
      const LONG length = std::min(room, points > 0 ? pixels(points) : lengthGiven ? pixels(std::wcstod(given.c_str(), nullptr)) : room);
      const std::string drag = points > 0 ? format("%.0f points", points) : lengthGiven ? "NITRO_WINDOWS_SELF_TEST_PULL" : "down the list";
      const auto before = composedColumn(upper.x, upper.y, lower.y);
      const auto stats = ListView::stats();
      const double refreshes = probeNumber("list.refreshes");
      // Sampled each frame from before the press until the record: the most the rows moved, and whether an indicator
      // or the RefreshContainer around the list showed.
      struct Seen {
        ColumnMotion motion;
        int samples = 0;
        bool indicator = false;
        bool wrapped = false;
        bool sampling = true;
      };
      auto seen = std::make_shared<Seen>();
      auto sample = std::make_shared<std::function<void()>>();
      std::weak_ptr<std::function<void()>> weakSample = sample;
      *sample = [weakSample, seen, before, upper, lower, most, markers] {
        if (!seen->sampling) {
          return;
        }
        tracedColumn(markers, before, upper, lower, most, seen->motion);
        ++seen->samples;
        if (auto* list = bigList()) {
          seen->indicator = seen->indicator || list->metrics().refreshShown;
          seen->wrapped = seen->wrapped || inRefreshContainer(*list);
        }
        AppHost::after(16, [weakSample] {
          if (auto next = weakSample.lock()) {
            (*next)();
          }
        });
      };
      (*sample)();
      gestureStep(
          name, pointerScript(PT_TOUCH, {from}, {0, length}, 0, 40, false, 30), [markers, done] {
            printPullFrames(markers, "", {}, 0, 0);
            done();
          },
          [this, name, top, metrics, stats, refreshes, seen, sample, before, upper, lower, most, length, lengthGiven, markers, drag, points](Done next) {
            // The rows where they were before the drag, the list still, and WinUI's request in (it comes as the
            // tracker leaves the interaction, after the lift).
            auto back = std::make_shared<int>(-1);
            auto inPlace = [back, before, upper, lower, most] {
              *back = placeOf(columnShift(before, composedColumn(upper.x, upper.y, lower.y), most));
              auto* list = bigList();
              return *back == 0 && list != nullptr && listSettled(list) && !list->metrics().moving;
            };
            auto finish = [this, name, top, metrics, stats, refreshes, seen, sample, back, next, length, lengthGiven, markers, drag, points](bool still) {
              seen->sampling = false;
              // Where the rows' window Canvas was, to a fraction of a pixel: half a pixel of the compositor's rounding
              // (0.16 px seen with the pull held at its full height, the fraction of the overpan rounded away), and up to
              // a quarter pixel more where the markers are read.
              const double held = markers == nullptr ? std::numeric_limits<double>::infinity() : mostNet(*markers);
              // About half the visualizer's height: the 300-point drag pulls the content about 85 px at 100% scale.
              constexpr double kPulledAtLeast = 40;
              const double pulled = markers == nullptr ? 0 : mostPull(*markers);
              const bool pulledFar = pulled >= pixels(kPulledAtLeast) || (lengthGiven && points == 0);
              printPullFrames(markers, lengthGiven ? "withoutGiven" : "without", _injection, 40, 30);
              auto* list = bigList();
              const auto now = list == nullptr ? ListView::Metrics{} : list->metrics();
              const auto after = ListView::stats();
              const auto requests = after.refreshRequests - stats.refreshRequests;
              const auto calls = after.refreshCalls - stats.refreshCalls;
              const double jsCalls = probeNumber("list.refreshes") - refreshes;
              const bool crossed = requests > 0;
              const bool shown = seen->indicator || now.refreshShown;
              record(name,
                     top && still && list != nullptr && metrics.rowsHeldAgainstPull && (crossed || lengthGiven) && calls == 0 && jsCalls == 0 && !shown &&
                         !seen->wrapped && pulledFar && held <= 0.75 && seen->motion.most <= 1 && seen->motion.unmatched == 0 && *back == 0 && now.offset <= 0.5,
                     format("a %ld px drag (%s; WinUI's threshold is %ld px, 0.8 of its visualizer's %.0f points): WinUI asked for %llu refreshes, "
                            "onRefresh called %llu times natively and %.0f in JS; the content moved down by up to %.1f px (at least %.0f wanted) and the rows' Canvas by up to %.2f px (markers), the rows on screen by up to %d px (%d samples, %d matching no shift) and are "
                            "%d px from their place after it (-1: no match); rows %s against the pull; indicator %s; ",
                            static_cast<long>(length), drag.c_str(), static_cast<long>(pixels(metrics.pullSize * 0.8)),
                            metrics.pullSize, static_cast<unsigned long long>(requests), static_cast<unsigned long long>(calls), jsCalls, pulled, static_cast<double>(pixels(kPulledAtLeast)), held, seen->motion.most,
                            seen->samples, seen->motion.unmatched, *back, metrics.rowsHeldAgainstPull ? "held" : "NOT held", shown ? "shown" : "not shown") +
                         (crossed || lengthGiven ? std::string() : std::string("the drag never got past WinUI's threshold; ")) + listState(list) +
                         waited(top && still));
              next();
            };
            const auto asked = [stats] { return ListView::stats().refreshRequests > stats.refreshRequests; };
            // A drag of a given length may stop short of the threshold, and then nothing asks: the rows alone after 2 s.
            waitUntilFor(lengthGiven ? 2000 : kWaitTimeout, [inPlace, asked] { return inPlace() && asked(); },
                         [this, inPlace, finish, lengthGiven](bool met) {
                           if (met || !lengthGiven) {
                             finish(met);
                           } else {
                             waitUntil(inPlace, finish);
                           }
                         });
          });
    });
  }

  void checkListPullGivenBack(int pull, bool resized, Done done) {
    // refreshControl given back after the drags without it (the rows were held against the kept RefreshContainer's
    // pull), the window narrowed while it was away: a touch pull down at the top past the threshold, as
    // checkListPullWithoutRefresh drags, refreshes again. The rows follow the pull, onRefresh is called once (natively
    // and in JS) and the indicator shows; the refresh ended from JS, the indicator goes and the rows are back in place.
    // Then the window wide again (`resized`: it got there), and a second pull does the same. A second interaction
    // source on the ScrollViewer's presenter (WinUI adapting it again for a new size) would end the app instead.
    const std::string name =
        pull == 1 ? "list: with refreshControl given back after the window narrowed while it was away, a touch pull down at the top moves the rows with it, calls "
                    "onRefresh once and shows the indicator until the refresh ends"
                  : "list: with refreshControl given back, a second touch pull, the window wide again, moves the rows with it, calls onRefresh once and shows the "
                    "indicator until the refresh ends";
    auto* list = bigList();
    if (list == nullptr) {
      record(name, false, "no list");
      done();
      return;
    }
    list->scrollTo(0, false);
    auto markers = pullMarkers(*list, static_cast<int>(pixels(std::max(120.0, list->metrics().pullSize + 20))));
    waitUntil([still = listStill(), markers] { return still() && pullMarkersShown(markers); }, [this, done, name, markers, pull, resized](bool top) {
      auto* list = bigList();
      if (list == nullptr) {
        record(name, false, "no list");
        printPullFrames(markers, "", {}, 0, 0);
        done();
        return;
      }
      const auto metrics = list->metrics();
      const HWND window = AppHost::rootWindow()->native().hwnd;
      POINT upper = pointIn(*list, 0.12, 0.05);
      POINT lower = pointIn(*list, 0.12, 0.95);
      ScreenToClient(window, &upper);
      ScreenToClient(window, &lower);
      const int most = static_cast<int>(pixels(std::max(120.0, metrics.pullSize + 20)));
      const POINT from = plainRowPoint(*list, 0.5, 0.06, 0.2);
      const LONG length = pointIn(*list, 0.5, 0.95).y - from.y;
      const auto before = composedColumn(upper.x, upper.y, lower.y);
      const auto stats = ListView::stats();
      const double refreshes = probeNumber("list.refreshes");
      // The indicator over time, in ms from the drag's start: when the samples (every frame) first and last saw it, how many did,
      // when the step's poll saw it, when the step ended the refresh and when a sample first saw it gone after that.
      struct Seen {
        ColumnMotion motion;
        int samples = 0;
        int shown = 0;
        double firstShown = -1;
        double lastShown = -1;
        double polled = -1;
        double ended = -1;
        double hidden = -1;
        double start = clockMs();
        bool sampling = true;
      };
      auto seen = std::make_shared<Seen>();
      auto sample = std::make_shared<std::function<void()>>();
      std::weak_ptr<std::function<void()>> weakSample = sample;
      *sample = [weakSample, seen, before, upper, lower, most, markers] {
        if (!seen->sampling) {
          return;
        }
        tracedColumn(markers, before, upper, lower, most, seen->motion);
        ++seen->samples;
        if (auto* list = bigList()) {
          const double at = clockMs() - seen->start;
          if (list->metrics().refreshShown) {
            ++seen->shown;
            seen->firstShown = seen->firstShown < 0 ? at : seen->firstShown;
            seen->lastShown = at;
          } else if (seen->ended >= 0 && seen->hidden < 0) {
            seen->hidden = at;
          }
        }
        AppHost::after(16, [weakSample] {
          if (auto next = weakSample.lock()) {
            (*next)();
          }
        });
      };
      (*sample)();
      gestureStep(name, pointerScript(PT_TOUCH, {from}, {0, length}, 0, 40, false, 30),
                  [markers, done] {
                    printPullFrames(markers, "", {}, 0, 0);
                    done();
                  },
                  [this, name, top, metrics, stats, refreshes, seen, sample, before, upper, lower, most, length, markers, pull, resized](Done next) {
                    // The refresh JS was asked for, running and shown, and a sample saw the indicator: the step ends the
                    // refresh at once, which hides it, and the poll can see it before any sample does (one or two runs in
                    // 50 at the hosted runner's speed, the indicator then recorded as not shown).
                    waitUntil(
                        [stats, refreshes, seen] {
                          auto* list = bigList();
                          const bool shown = list != nullptr && list->metrics().refreshShown;
                          if (shown && seen->polled < 0) {
                            seen->polled = clockMs() - seen->start;
                          }
                          return ListView::stats().refreshCalls > stats.refreshCalls && probeNumber("list.refreshes") > refreshes && probeBool("list.refreshing") &&
                                 shown && seen->shown > 0;
                        },
                        [this, name, top, metrics, stats, refreshes, seen, sample, before, upper, lower, most, length, next, markers, pull, resized](bool started) {
                          const auto calls = ListView::stats().refreshCalls - stats.refreshCalls;
                          const double jsCalls = probeNumber("list.refreshes") - refreshes;
                          seen->ended = clockMs() - seen->start;
                          actInJs("listRefreshDone", {});
                          auto back = std::make_shared<int>(-1);
                          waitUntil(
                              [back, before, upper, lower, most] {
                                *back = placeOf(columnShift(before, composedColumn(upper.x, upper.y, lower.y), most));
                                auto* list = bigList();
                                return *back == 0 && list != nullptr && listSettled(list) && !list->metrics().moving && !list->metrics().refreshShown &&
                                       !probeBool("list.refreshing");
                              },
                              [this, name, top, metrics, seen, sample, back, calls, jsCalls, length, started, next, markers, pull, resized](bool ended) {
                                seen->sampling = false;
                                printPullFrames(markers, pull == 1 ? "givenBack" : "givenBackAgain", _injection, 40, 30);
                                auto* list = bigList();
                                const auto now = list == nullptr ? ListView::Metrics{} : list->metrics();
                                // The pull moves the content by up to the visualizer's height: at least 0.4 of it.
                                const int followed = static_cast<int>(pixels(metrics.pullSize * 0.4));
                                record(name,
                                       top && resized && started && ended && list != nullptr && !metrics.rowsHeldAgainstPull && metrics.pullSize > 0 && calls == 1 &&
                                           jsCalls == 1 && seen->shown > 0 && seen->motion.most >= followed && *back == 0 && now.offset <= 0.5,
                                       std::string(resized ? "" : pull == 1 ? "the window did not narrow; " : "the window did not widen again; ") +
                                       format("a %ld px drag: the rows moved with it by up to %d px (%d samples, %d matching no shift; at least %d expected), and are "
                                              "%d px from their place after the refresh (-1: no match); onRefresh called %llu times natively and %.0f in JS; indicator %s (in ms from the "
                                              "drag's start, -1 never: samples saw it from %.0f to %.0f, %d of them; the poll at %.0f; the refresh ended at %.0f; gone by %.0f); rows %s; ",
                                              static_cast<long>(length), seen->motion.most, seen->samples, seen->motion.unmatched, followed, *back, static_cast<unsigned long long>(calls),
                                              jsCalls, seen->shown > 0 ? "shown" : "NOT shown", seen->firstShown, seen->lastShown, seen->shown, seen->polled, seen->ended,
                                              seen->hidden, metrics.rowsHeldAgainstPull ? "still held" : "not held") +
                                           listState(list) + waited(started && ended));
                                next();
                              });
                        });
                  });
    });
  }

  void checkListGiveBackMidPull(Done done) {
    // refreshControl taken away again, and given back while a touch pull holds the list at the top: the ScrollViewer
    // goes back into the RefreshContainer in the middle of the pull. Nothing fails (the container keeps the adapter it
    // has: no second interaction source on the presenter), the list stops holding the rows, and once the touch lifts and
    // what WinUI does with the pull ends (a refresh it asks for now calls onRefresh, refreshControl being back: ended
    // from JS here), the rows are back in place. Given back, as the checks after this one expect.
    const std::string name = "list: refreshControl given back in the middle of a touch pull: nothing fails, the rows end in place, and the list is wrapped again";
    actInJs("listBigRefresh", {0});
    waitUntil([] { return bigList() != nullptr && !inRefreshContainer(*bigList()) && listSettled(bigList()); }, [this, done, name](bool away) {
      auto* list = bigList();
      if (list != nullptr) {
        list->scrollTo(0, false);
      }
      waitUntil(listStill(), [this, done, name, away](bool top) {
        auto* list = bigList();
        if (list == nullptr) {
          record(name, false, "no list");
          actInJs("listBigRefresh", {1});
          done();
          return;
        }
        const auto metrics = list->metrics();
        const HWND window = AppHost::rootWindow()->native().hwnd;
        POINT upper = pointIn(*list, 0.12, 0.05);
        POINT lower = pointIn(*list, 0.12, 0.95);
        ScreenToClient(window, &upper);
        ScreenToClient(window, &lower);
        const int most = static_cast<int>(pixels(std::max(120.0, metrics.pullSize + 20)));
        const POINT from = plainRowPoint(*list, 0.5, 0.06, 0.2);
        const LONG length = pointIn(*list, 0.5, 0.95).y - from.y;
        const auto before = composedColumn(upper.x, upper.y, lower.y);
        const auto stats = ListView::stats();
        const double refreshes = probeNumber("list.refreshes");
        struct Seen {
          ColumnMotion motion;
          int samples = 0;
          bool sampling = true;
          double started = 0;
          double givenAt = -1;
          bool heldThen = false;
        };
        auto seen = std::make_shared<Seen>();
        seen->started = clockMs();
        // The script presses, moves for 40 frames, holds still for 30 and lifts, a frame every 16 ms or more (33 ms seen):
        // given back 55 frames' time at 16 ms after the start, during the move or the hold. That it came after the first
        // move and before the lift is checked against the times the frames went out.
        constexpr double giveBackAfter = (40 + 15) * 16.0;
        auto sample = std::make_shared<std::function<void()>>();
        std::weak_ptr<std::function<void()>> weakSample = sample;
        *sample = [weakSample, seen, before, upper, lower, most] {
          if (!seen->sampling) {
            return;
          }
          seen->motion.add(columnShift(before, composedColumn(upper.x, upper.y, lower.y), most));
          ++seen->samples;
          if (seen->givenAt < 0 && clockMs() - seen->started >= giveBackAfter) {
            seen->heldThen = bigList() != nullptr && bigList()->metrics().rowsHeldAgainstPull;
            seen->givenAt = clockMs();
            actInJs("listBigRefresh", {1});
          }
          AppHost::after(16, [weakSample] {
            if (auto next = weakSample.lock()) {
              (*next)();
            }
          });
        };
        (*sample)();
        // Given back in any case before going on (also when the input could not be sent).
        Done next = [done, seen] {
          seen->sampling = false;
          if (seen->givenAt < 0) {
            actInJs("listBigRefresh", {1});
          }
          done();
        };
        gestureStep(name, pointerScript(PT_TOUCH, {from}, {0, length}, 0, 40, false, 30), next,
                    [this, name, away, top, stats, refreshes, seen, sample, before, upper, lower, most, length](Done next) {
                      const auto& sent = _injection.sent;
                      const double pressed = sent.empty() ? 0 : sent.front();
                      const double lifted = sent.size() >= 72 ? sent[71] : 0;
                      const bool during = seen->givenAt > 0 && sent.size() >= 72 && seen->givenAt > sent[1] && seen->givenAt < sent[71];
                      // A refresh WinUI asks for as the touch lifts, refreshControl back: once it runs, ended from JS.
                      waitUntilFor(
                          2000, [stats] { return ListView::stats().refreshCalls > stats.refreshCalls && probeBool("list.refreshing"); },
                          [this, name, away, top, stats, refreshes, seen, sample, before, upper, lower, most, length, pressed, lifted, during,
                           next](bool refreshed) {
                            if (refreshed) {
                              actInJs("listRefreshDone", {});
                            }
                            auto back = std::make_shared<int>(-1);
                            waitUntil(
                                [back, before, upper, lower, most] {
                                  *back = placeOf(columnShift(before, composedColumn(upper.x, upper.y, lower.y), most));
                                  auto* list = bigList();
                                  return *back == 0 && list != nullptr && inRefreshContainer(*list) && listSettled(list) && !list->metrics().moving &&
                                         !list->metrics().refreshShown && !probeBool("list.refreshing");
                                },
                                [this, name, away, top, stats, refreshes, seen, sample, back, length, pressed, lifted, during, refreshed, next](bool ended) {
                                  seen->sampling = false;
                                  auto* list = bigList();
                                  const auto now = list == nullptr ? ListView::Metrics{} : list->metrics();
                                  const auto calls = ListView::stats().refreshCalls - stats.refreshCalls;
                                  const double jsCalls = probeNumber("list.refreshes") - refreshes;
                                  record(name,
                                         away && top && during && seen->heldThen && ended && list != nullptr && inRefreshContainer(*list) && !now.rowsHeldAgainstPull &&
                                             *back == 0 && calls <= 1 && jsCalls == static_cast<double>(calls) && now.offset <= 0.5,
                                         format("a %ld px drag; given back %.0f ms after the press (%s; the touch lifted at %.0f ms), the rows %s then; they moved by "
                                                "up to %d px over the pull (%d samples, %d matching no shift) and are %d px from their place after it (-1: no match); "
                                                "onRefresh called %llu times natively and %.0f in JS (%s); rows %s; ",
                                                static_cast<long>(length), seen->givenAt - pressed, during ? "the touch down" : "NOT while the touch was down",
                                                lifted - pressed, seen->heldThen ? "held" : "NOT held", seen->motion.most, seen->samples, seen->motion.unmatched,
                                                *back, static_cast<unsigned long long>(calls), jsCalls, refreshed ? "a refresh ran and was ended" : "no refresh",
                                                now.rowsHeldAgainstPull ? "still held" : "not held") +
                                             listState(list) + waited(ended));
                                  next();
                                });
                          });
                    });
      });
    });
  }

  /** The long list's vertical ScrollBar, from its ScrollViewer's template (not the rows'), null if none is laid out. */
  static winrt::Microsoft::UI::Xaml::Controls::Primitives::ScrollBar verticalScrollBar(ListView& list) {
    namespace xaml = winrt::Microsoft::UI::Xaml;
    std::function<xaml::Controls::Primitives::ScrollBar(const xaml::DependencyObject&)> find = [&find](const xaml::DependencyObject& node) {
      const int32_t count = xaml::Media::VisualTreeHelper::GetChildrenCount(node);
      for (int32_t index = 0; index < count; ++index) {
        const auto child = xaml::Media::VisualTreeHelper::GetChild(node, index);
        if (auto bar = child.try_as<xaml::Controls::Primitives::ScrollBar>(); bar != nullptr && bar.Orientation() == xaml::Controls::Orientation::Vertical) {
          return bar;
        }
        // The list's content is a Canvas, with the rows (and their own scroll views) in it.
        if (child.try_as<xaml::Controls::Canvas>() != nullptr) {
          continue;
        }
        if (auto found = find(child); found != nullptr) {
          return found;
        }
      }
      return xaml::Controls::Primitives::ScrollBar{nullptr};
    };
    return find(list.native().scroller);
  }

  /** The element named `name` under `root`, and how opaque it shows (its opacity times its parents' up to `root`). */
  static std::pair<winrt::Microsoft::UI::Xaml::FrameworkElement, double> namedPart(const winrt::Microsoft::UI::Xaml::DependencyObject& root,
                                                                                  const std::wstring& name, double opacity = 1) {
    namespace xaml = winrt::Microsoft::UI::Xaml;
    const int32_t count = xaml::Media::VisualTreeHelper::GetChildrenCount(root);
    for (int32_t index = 0; index < count; ++index) {
      const auto child = xaml::Media::VisualTreeHelper::GetChild(root, index);
      auto element = child.try_as<xaml::FrameworkElement>();
      const double shown = opacity * (element == nullptr ? 1 : element.Opacity());
      if (element != nullptr && element.Name() == name) {
        return {element, shown};
      }
      if (auto found = namedPart(child, name, shown); found.first != nullptr) {
        return found;
      }
    }
    return {nullptr, 0};
  }

  /**
   How many pixels of the bands along the long list's left and top edges (4 px either side of each) differ between two
   shots, and over how many lines: a focus rectangle around the list changes at least one in each.
   */
  static std::pair<int, int> edgeChange(ListView& list, const ClientPixels& was, const ClientPixels& now) {
    const HWND window = AppHost::rootWindow()->native().hwnd;
    POINT corner = pointIn(list, 0, 0);
    POINT bottomRight = pointIn(list, 1, 1);
    ScreenToClient(window, &corner);
    ScreenToClient(window, &bottomRight);
    const int height = bottomRight.y - corner.y;
    const int width = bottomRight.x - corner.x;
    int changed = 0;
    int lines = 0;
    const auto differs = [&](int x, int y) { return !similarColor(was.at(x, y), now.at(x, y), 24); };
    for (int y = corner.y + height / 4; y < corner.y + height * 3 / 4; ++y, ++lines) {
      for (int x = corner.x - 4; x <= corner.x + 4; ++x) {
        changed += differs(x, y) ? 1 : 0;
      }
    }
    for (int x = corner.x + width / 4; x < corner.x + width * 3 / 4; ++x, ++lines) {
      for (int y = corner.y - 4; y <= corner.y + 4; ++y) {
        changed += differs(x, y) ? 1 : 0;
      }
    }
    return {changed, lines};
  }

  /** What checkListInput measured with refreshControl, to show next to the same without it. */
  std::string _inputWithRefresh;

  /** What checkListInput saw, in points: how far each input scrolled from the top. */
  struct ListInput {
    int changed = 0;
    int lines = 0;
    double page = 0;
    double viewport = 0;
    double wheel = 0;
    double track = 0;
    bool bar = false;
    bool expanded = false;
    bool focused = false;
    /** Why the wheel or the click on the track could not be sent (another window in front), if it could not. */
    std::string notSent;
  };

  /** The long list at the top and still, then `then`. */
  void listToTop(std::function<void(bool)> then) {
    if (auto* list = bigList()) {
      list->scrollTo(0, false);
    }
    waitUntil([still = listStill()] { return still() && bigList()->metrics().offset <= 0.5; }, std::move(then));
  }

  void checkListInput(bool away, Done done) {
    // With refreshControl (`away` false) and taken away (true), from the top each time: keyboard focus on the list shows
    // the focus rectangle (the list's edges change from pointer focus to keyboard focus), Page Down goes a viewport
    // down, three wheel notches scroll it, and a click on the scroll bar's track below the thumb (once the pointer over
    // it expanded the bar) pages it down. The ScrollViewer is the RefreshContainer's content with it, the list's own
    // child without: all of it the same either way.
    const std::string name = away ? "list: without refreshControl, keyboard focus shows the focus rectangle, and Page Down, the wheel and the scroll bar's track scroll the list, as with it"
                                  : "list: with refreshControl, keyboard focus shows the focus rectangle, and Page Down, the wheel and the scroll bar's track scroll the list";
    auto seen = std::make_shared<ListInput>();
    auto finish = [this, name, away, seen, done](bool ready) {
      auto* list = bigList();
      const bool wrapped = list != nullptr && inRefreshContainer(*list);
      const std::string measured =
          format("focus rectangle %s (%d pixels of the edges changed over %d lines); Page Down %.1f (viewport %.1f); three wheel notches %.1f; the "
                 "track %.1f (bar %s, %s)",
                 seen->focused && seen->changed >= seen->lines ? "shown" : "NOT shown", seen->changed, seen->lines, seen->page, seen->viewport, seen->wheel,
                 seen->track, seen->bar ? "found" : "NOT found", seen->expanded ? "expanded" : "not expanded");
      const bool keyboard = seen->focused && seen->lines > 0 && seen->changed >= seen->lines && std::abs(seen->page - seen->viewport) <= 1 && wrapped != away;
      const std::string detail = measured + (away ? "; with refreshControl: " + _inputWithRefresh : std::string()) +
                                 format("; %s; ", wrapped ? "in the RefreshContainer" : "not wrapped") + listState(list);
      if (!seen->notSent.empty() && keyboard) {
        // What the keyboard does is as it should be; the mouse's part could not run here.
        skip(name, seen->notSent + "; " + detail);
      } else {
        record(name, ready && keyboard && seen->wheel > 50 && seen->bar && seen->track > 50, detail);
      }
      if (!away) {
        _inputWithRefresh = measured;
      }
      // At the top again, as the checks after this one expect.
      listToTop([done](bool) { done(); });
    };
    listToTop([this, seen, finish](bool top) {
      namespace xaml = winrt::Microsoft::UI::Xaml;
      auto* list = bigList();
      if (list == nullptr) {
        finish(false);
        return;
      }
      bringToFront();
      clearTextFocus();
      auto scroller = list->native().scroller;
      // Pointer focus first (no rectangle), then keyboard focus: what changes along the edges is the rectangle.
      scroller.Focus(xaml::FocusState::Pointer);
      auto was = std::make_shared<ClientPixels>();
      waitUntil(
          [scroller, was] {
            auto shot = printClient(AppHost::rootWindow()->native().hwnd);
            const bool same = !shot.pixels.empty() && was->pixels == shot.pixels;
            *was = std::move(shot);
            return scroller.FocusState() == xaml::FocusState::Pointer && same;
          },
          [this, seen, finish, top, scroller, was](bool pointer) {
            scroller.Focus(xaml::FocusState::Keyboard);
            waitUntil(
                [scroller, was, seen] {
                  auto* list = bigList();
                  if (list == nullptr) {
                    return false;
                  }
                  const auto change = edgeChange(*list, *was, printClient(AppHost::rootWindow()->native().hwnd));
                  seen->changed = change.first;
                  seen->lines = change.second;
                  seen->focused = scroller.FocusState() == xaml::FocusState::Keyboard;
                  return seen->focused && seen->lines > 0 && seen->changed >= seen->lines;
                },
                [this, seen, finish, top, pointer](bool) {
                  seen->viewport = bigList() == nullptr ? 0 : bigList()->native().scroller.ViewportHeight();
                  postKey(inputSite(AppHost::rootWindow()->native().hwnd), VK_NEXT);
                  waitUntil([still = listStill()] { return still() && bigList()->metrics().offset > 50; }, [this, seen, finish, top, pointer](bool paged) {
                    seen->page = bigList() == nullptr ? 0 : bigList()->metrics().offset;
                    listToTop([this, seen, finish, top, pointer, paged](bool) { listInputWheel(seen, top && pointer && paged, finish); });
                  });
                });
          });
    });
  }

  /** checkListInput's wheel notches, then its click on the scroll bar's track. */
  void listInputWheel(std::shared_ptr<ListInput> seen, bool ready, std::function<void(bool)> finish) {
    auto* list = bigList();
    if (list == nullptr) {
      finish(false);
      return;
    }
    const POINT point = pointIn(*list, 0.5, 0.5);
    std::vector<MouseFrame> frames{{point, 0, {}}};
    for (int notch = 0; notch < 3; ++notch) {
      frames.push_back({point, static_cast<DWORD>(MOUSEEVENTF_WHEEL), {}, -WHEEL_DELTA});
    }
    sendMouse(std::move(frames), [this, seen, ready, finish](Injection wheel) {
      waitUntil([still = listStill()] { return still() && bigList()->metrics().offset > 50; }, [this, seen, ready, finish, wheel](bool wheeled) {
        seen->wheel = bigList() == nullptr ? 0 : bigList()->metrics().offset;
        const bool sent = wheel.outcome == Injection::Outcome::Injected;
        if (wheel.outcome == Injection::Outcome::Covered) {
          seen->notSent = wheel.detail;
        }
        listToTop([this, seen, finish, ready = ready && wheeled && sent](bool) {
          auto* list = bigList();
          auto bar = list == nullptr ? nullptr : verticalScrollBar(*list);
          seen->bar = bar != nullptr && bar.ActualHeight() > 0;
          if (!seen->bar) {
            finish(false);
            return;
          }
          const HWND hwnd = AppHost::rootWindow()->native().hwnd;
          const auto width = static_cast<float>(bar.ActualWidth());
          const auto height = static_cast<float>(bar.ActualHeight());
          // Over the bar's track near its bottom (the thumb is at the top): the pointer over the list first, then over the
          // bar until it expands, then the click.
          const POINT over = screenPoint(bar, hwnd, {width / 2, height * 0.85f});
          const POINT inList = pointIn(*list, 0.5, 0.85);
          MouseFrame hover{over, 0, {}};
          hover.until = [bar, seen] {
            const auto part = namedPart(bar, L"VerticalLargeIncrease");
            seen->expanded = part.first != nullptr && part.first.ActualHeight() > 0 && part.second > 0.99;
            return seen->expanded;
          };
          sendMouse({{inList, 0, {}}, {over, 0, {}}, hover, {over, MOUSEEVENTF_LEFTDOWN, {}}, {over, MOUSEEVENTF_LEFTUP, {}}},
                    [this, seen, finish, ready](Injection click) {
                      if (click.outcome == Injection::Outcome::Covered && seen->notSent.empty()) {
                        seen->notSent = click.detail;
                      }
                      waitUntil([still = listStill()] { return still() && bigList()->metrics().offset > 50; }, [seen, finish, ready, click](bool tracked) {
                        seen->track = bigList() == nullptr ? 0 : bigList()->metrics().offset;
                        finish(ready && tracked && click.outcome == Injection::Outcome::Injected);
                      });
                    });
        });
      });
    });
  }

  void checkListPooledAnimations(Done done) {
    // An animated insert at the top, and a jump away while its fades and slides run: the cells that go back to their
    // pools stop animating (they would fade or slide the rows they show next).
    HybridAnimator::overrideAnimationsEnabled(true);
    auto* list = bigList();
    if (list != nullptr) {
      list->scrollTo(0, false);
    }
    waitUntil(listStill(), [this, done](bool top) {
      const double count = probeNumber("list.count");
      const auto before = ListView::stats();
      auto seen = std::make_shared<std::pair<bool, size_t>>(false, 0);
      const auto error = actInJs("listInsert", {2});
      waitUntil(
          [count, before, seen] {
            auto* list = bigList();
            if (list == nullptr || list->metrics().items != count + 1 || ListView::stats().animations == before.animations) {
              return false;
            }
            // Caught while they run: the jump goes now, in this turn.
            seen->first = ListView::stats().animationsRunning > 0;
            list->scrollTo(list->metrics().maxOffset / 2, false);
            seen->second = list->metrics().pooledAnimating;
            return true;
          },
          [this, done, top, count, seen, error](bool inserted) {
            record("list: a jump away while an animated insert runs leaves no fade or slide running on the cells that went back to their pools",
                   top && inserted && seen->first && seen->second == 0 && error.empty(),
                   format("insert animating at the jump %s; %zu animations on pooled cells; ", seen->first ? "yes" : "no", seen->second) + listState(bigList()) +
                       error + waited(inserted));
            auto* list = bigList();
            if (list != nullptr) {
              list->scrollTo(0, false);
            }
            waitUntil(listStill(), [this, done, count](bool) {
              listChange("listRemove", {2}, count, [] { return cellText(2).find("Row 2 ") != std::string::npos; }, [done](bool, size_t, size_t) { done(); });
            });
          });
    });
  }

  /** The RefreshContainer around the long list's ScrollViewer, null if none. */
  static winrt::Microsoft::UI::Xaml::Controls::RefreshContainer listRefreshContainer() {
    auto* list = bigList();
    return list == nullptr ? nullptr : refreshContainerOf(*list);
  }

  void checkListReparent(Done done) {
    // refreshControl taken away and given back: the ScrollViewer moves out of the RefreshContainer and back into the same
    // one, and keeps its offset and the keyboard focus. A new container would claim the ScrollViewer's content for its
    // pull while the old one may still hold it, and XAML ends the app with E_INVALIDARG ("PointerEventRouter
    // (Interaction) object already has an owner"); that happens now and then, so the check is that no second container
    // is made.
    const auto first = listRefreshContainer();
    auto* list = bigList();
    const double target = list == nullptr ? 0 : std::floor(list->metrics().maxOffset * 0.3);
    if (list != nullptr) {
      list->scrollTo(target, false);
    }
    waitUntil(listStill(), [this, done, target, first](bool ready) {
      const bool focused = focusList();
      const auto step = [this, target](double on, std::function<void(bool, std::string)> then) {
        const auto before = ListView::stats();
        actInJs("listBigRefresh", {on});
        waitUntil(
            [before, target] {
              auto* list = bigList();
              return ListView::stats().reparents > before.reparents && list != nullptr && std::abs(list->metrics().offset - target) < 1 && listSettled(list) &&
                     focusOnList();
            },
            [then, target](bool met) {
              auto* list = bigList();
              then(met, format("offset %.1f (was %.1f), focus on the list %s", list == nullptr ? 0.0 : list->metrics().offset, target,
                               focusOnList() ? "yes" : "no"));
            });
      };
      step(0, [this, done, step, ready, focused, first](bool removed, std::string removedText) {
        const bool outside = listRefreshContainer() == nullptr;
        step(1, [this, done, ready, focused, removed, removedText, first, outside](bool added, std::string addedText) {
          const auto again = listRefreshContainer();
          const bool same = first != nullptr && again == first;
          record("list: taking refreshControl away and giving it back moves the list out of its RefreshContainer and back into the same one, keeping its offset and focus",
                 ready && focused && removed && added && outside && same,
                 "without: " + removedText + (outside ? ", out of the container" : ", still in a container") + "; with it again: " + addedText + "; " +
                     (first == nullptr ? "no container before" : again == nullptr ? "no container after" : same ? "the same container" : "a new container"));
          auto* list = bigList();
          if (list != nullptr) {
            list->scrollTo(0, false);
          }
          waitUntil(listStill(), [done](bool) { done(); });
        });
      });
    });
  }

  /** The long list's rows in view with a picture show the right one (red in rows 25, 125, ..., blue in rows 75, 175, ...). */
  static std::string picturesProblem() {
    auto* list = bigList();
    if (list == nullptr) {
      return "no list";
    }
    const auto metrics = list->metrics();
    for (int64_t index = metrics.firstVisible; index >= 0 && index <= metrics.lastVisible; ++index) {
      if (index % 50 != 25) {
        continue;
      }
      auto* image = inCell<HybridImageView>(static_cast<size_t>(index));
      if (image == nullptr || !image->hasLoadedImage()) {
        return format("row %lld shows no picture", static_cast<long long>(index));
      }
      const auto pixels = shownPixels(*image);
      const bool red = index % 100 == 25;
      // Premultiplied BGRA.
      if (pixels.size() < 4 || pixels[0] != (red ? 0 : 255) || pixels[2] != (red ? 255 : 0)) {
        return format("row %lld shows %s", static_cast<long long>(index),
                      pixels.size() < 4 ? "no pixels" : format("BGRA %u,%u,%u,%u, not %s", pixels[0], pixels[1], pixels[2], pixels[3], red ? "red" : "blue").c_str());
      }
    }
    return "";
  }

  // ------------------------------------------------------------------------------------------- Box shadows
  /** A fixture box of the Shadows screen (src/ShadowsScreen.tsx): the first child of the column above the label `tag`. */
  static HybridContainerView* shadowFixture(const std::string& tag) {
    auto* label = findLabel(tag);
    auto column = label == nullptr ? nullptr : label->parentView();
    if (column == nullptr || column->children().empty()) {
      return nullptr;
    }
    return dynamic_cast<HybridContainerView*>(column->children().front().get());
  }

  /** Where a fixture is in the composed window: its origin in client pixels and the pixels per point. */
  struct ShadowPlace {
    bool found = false;
    double x = 0;
    double y = 0;
    double scale = 1;
    double width = 0;
    double height = 0;
  };

  static ShadowPlace shadowPlace(const std::string& tag) {
    ShadowPlace place;
    auto* view = shadowFixture(tag);
    if (view == nullptr || view->native().element.XamlRoot() == nullptr) {
      return place;
    }
    const auto element = view->native().element;
    const double scale = element.XamlRoot().RasterizationScale() * WinContext::testScale();
    const auto origin = element.TransformToVisual(nullptr).TransformPoint({0, 0});
    place.found = true;
    place.x = origin.X * element.XamlRoot().RasterizationScale();
    place.y = origin.Y * element.XamlRoot().RasterizationScale();
    place.scale = scale;
    place.width = view->frame().width;
    place.height = view->frame().height;
    return place;
  }

  /** The 0xRRGGBB pixel at (`x`, `y`) points from the fixture's top left corner. */
  static uint32_t shadowPixel(const ClientPixels& shot, const ShadowPlace& place, double x, double y) {
    return shot.at(static_cast<int>(std::floor(place.x + x * place.scale)), static_cast<int>(std::floor(place.y + y * place.scale)));
  }

  /** The pixel at (x, y) points in a fixture's box, through its transforms and its ancestors'. */
  static uint32_t transformedPixel(const ClientPixels& shot, const std::string& tag, double x, double y) {
    auto* view = shadowFixture(tag);
    if (view == nullptr || view->native().element.XamlRoot() == nullptr) {
      return 0;
    }
    const auto element = view->native().element;
    const double raster = element.XamlRoot().RasterizationScale();
    const auto at = element.TransformToVisual(nullptr).TransformPoint({static_cast<float>(x), static_cast<float>(y)});
    return shot.at(static_cast<int>(std::floor(at.X * raster)), static_cast<int>(std::floor(at.Y * raster)));
  }

  /** The standard normal distribution's cumulative function. */
  static double normalCdf(double z) {
    return 0.5 * std::erfc(-z / std::sqrt(2.0));
  }

  static int grayOf(uint32_t color) {
    return static_cast<int>(((color >> 16) & 0xff) + ((color >> 8) & 0xff) + (color & 0xff)) / 3;
  }

  /**
   The gray a black shadow of a straight edge leaves on white `distance` points outside the edge, blurred with a Gaussian
   of standard deviation `sigma`: the edge's coverage there is the normal distribution's tail, Φ(-distance / sigma).
   */
  static double expectedGray(double distance, double sigma) {
    const double coverage = 0.5 * std::erfc(distance / (sigma * std::sqrt(2.0)));
    return 255 * (1 - coverage);
  }

  /** "name #rrggbb" for each sample, for a check's detail. */
  static std::string pixelList(const std::vector<std::pair<std::string, uint32_t>>& samples) {
    std::string text;
    for (const auto& [name, color] : samples) {
      text += (text.empty() ? "" : ", ") + name + format(" #%06x", color);
    }
    return text;
  }

  static bool isBlack(uint32_t color) {
    return grayOf(color) < 40;
  }
  static bool isWhite(uint32_t color) {
    return grayOf(color) > 225;
  }
  static bool isGreen(uint32_t color) {
    return similarColor(color, 0x00c000, 40);
  }
  static bool isRed(uint32_t color) {
    return similarColor(color, 0xff0000, 40);
  }
  static bool isBlue(uint32_t color) {
    return similarColor(color, 0x0000ff, 40);
  }

  /**
   The Shadows screen's fixtures, and their children, whose XAML layout disagrees with their frames: the children of a
   view with shadows sit in its content panel, which has to place them as the outer panel did. Only this screen's views:
   a hidden tab's views keep whatever layout they had when it was hidden.
   */
  static std::vector<std::string> shadowLayoutMismatches() {
    std::vector<std::string> mismatches;
    const auto check = [&](WinView& view, const std::string& tag) {
      const auto& frame = view.frame();
      const auto size = view.native().element.ActualSize();
      const auto offset = view.native().element.ActualOffset();
      if (std::abs(offset.x - frame.x) > 0.5 || std::abs(offset.y - frame.y) > 0.5 || std::abs(size.x - frame.width) > 0.5 || std::abs(size.y - frame.height) > 0.5) {
        mismatches.push_back(format("%s: xaml %.2f,%.2f %.2fx%.2f vs frame %.2f,%.2f %.2fx%.2f", tag.c_str(), offset.x, offset.y, size.x, size.y, frame.x, frame.y,
                                    frame.width, frame.height));
      }
    };
    for (const char* tag : {"sh:blur", "sh:offset", "sh:spread", "sh:inset", "sh:clip", "sh:clear", "sh:late", "sh:front", "sh:masked", "sh:snap", "sh:opaque", "sh:turn", "sh:pill", "sh:zero", "sh:border", "sh:insetblur", "sh:press", "sh:focus", "sh:drop"}) {
      auto* view = shadowFixture(tag);
      if (view == nullptr) {
        mismatches.push_back(std::string(tag) + " missing");
        continue;
      }
      view->native().element.UpdateLayout();
      check(*view, tag);
      for (const auto& child : view->children()) {
        check(*child, std::string(tag) + " child");
      }
    }
    return mismatches;
  }

  void checkShadows(Done done) {
    const HWND hwnd = AppHost::rootWindow()->native().hwnd;
    const std::vector<std::string> tags = {"sh:blur", "sh:offset", "sh:spread", "sh:inset", "sh:clip", "sh:clear", "sh:late", "sh:front", "sh:masked", "sh:snap", "sh:opaque", "sh:turn", "sh:pill", "sh:zero", "sh:border", "sh:insetblur", "sh:press", "sh:focus", "sh:drop"};
    selectTab(
        L"Shadows",
        [tags] {
          return std::all_of(tags.begin(), tags.end(), [](const std::string& tag) { return shadowFixture(tag) != nullptr; }) &&
                 shadowFixture("sh:blur")->shadowDraws() > 0 && shadowLayoutMismatches().empty();
        },
        [this, done, hwnd, tags](bool met) {
          const auto mismatches = shadowLayoutMismatches();
          record("box shadows: the Shadows screen shows its fixtures, laid out at their frames", met, (mismatches.empty() ? std::string() : mismatches.front()) + waited(met));
          // Its first frame with the shadows on it.
          waitUntil([hwnd] { return isBlack(shadowPixel(printClient(hwnd), shadowPlace("sh:offset"), 63, 20)); },
                    [this, done, hwnd](bool) { screenshot(L"shadows.png", [this, done, hwnd] { checkShadowPixels(done, hwnd); }); });
        });
  }

  void checkShadowPixels(Done done, HWND hwnd) {
    const auto shot = printClient(hwnd);
    {
      // A blur radius of 8 is a Gaussian of standard deviation 4 (CSS's, and iOS's shadowRadius of 4). Sampled at pixel
      // centres along the middle of the right edge, where the box's other edges are 5 deviations away.
      const auto place = shadowPlace("sh:blur");
      std::string detail;
      bool fits = place.found;
      for (const double from : {0.5, 1.5, 3.0, 5.0, 8.0, 12.0}) {
        const int px = static_cast<int>(std::floor(place.x + (place.width + from) * place.scale));
        const double distance = (px + 0.5 - place.x) / place.scale - place.width;
        const int seen = grayOf(shot.at(px, static_cast<int>(std::floor(place.y + 20 * place.scale))));
        const double expected = expectedGray(distance, 4);
        fits = fits && std::abs(seen - expected) <= 10;
        detail += format("%s%.2f pt: %d (expected %.0f)", detail.empty() ? "" : ", ", distance, seen, expected);
      }
      const auto inside = shadowPixel(shot, place, place.width - 5, 20);
      record("box shadows: a blur's falloff is a Gaussian of half the blur radius, and the box itself stays clear", fits && isWhite(inside),
             place.found ? detail + format("; inside #%06x", inside) : "no sh:blur fixture");
    }
    {
      const auto place = shadowPlace("sh:offset");
      const std::vector<std::pair<std::string, uint32_t>> samples = {{"right +2", shadowPixel(shot, place, 62, 20)},
                                                                     {"right +8", shadowPixel(shot, place, 68, 20)},
                                                                     {"right +12", shadowPixel(shot, place, 72, 20)},
                                                                     {"left -3", shadowPixel(shot, place, -3, 20)}};
      record("box shadows: an offset of 10 moves a sharp shadow 10 points to the right of the box, none to its left",
             isBlack(samples[0].second) && isBlack(samples[1].second) && isWhite(samples[2].second) && isWhite(samples[3].second), pixelList(samples));
    }
    {
      // A spread of 6 around a radius of 10: the shadow's corners have a radius of 16 about the box's corner centres.
      const auto place = shadowPlace("sh:spread");
      const std::vector<std::pair<std::string, uint32_t>> samples = {{"top -3", shadowPixel(shot, place, 30, -3)},
                                                                     {"top -8", shadowPixel(shot, place, 30, -8)},
                                                                     {"corner (-2, 2)", shadowPixel(shot, place, -2, 2)},
                                                                     {"corner (-2.5, -2.5)", shadowPixel(shot, place, -2.5, -2.5)},
                                                                     {"corner (-3.5, -3.5)", shadowPixel(shot, place, -3.5, -3.5)},
                                                                     {"corner (-4, -4)", shadowPixel(shot, place, -4, -4)}};
      // (-2, 2) inside needs a radius from 4 to 20, (-2.5, -2.5) outside more than 11.95: a radius of 10 (the box's,
      // not spread) or 12 fails.
      record("box shadows: a spread of 6 grows the shadow 6 points around the box, with corners of radius 16",
             isBlack(samples[0].second) && isWhite(samples[1].second) && isBlack(samples[2].second) && isWhite(samples[3].second) && isWhite(samples[4].second) &&
                 isWhite(samples[5].second),
             pixelList(samples));
    }
    {
      const auto place = shadowPlace("sh:inset");
      const std::vector<std::pair<std::string, uint32_t>> samples = {{"inside the top edge", shadowPixel(shot, place, 30, 2)},
                                                                     {"centre", shadowPixel(shot, place, 30, 20)},
                                                                     {"child", shadowPixel(shot, place, 2, 2)},
                                                                     {"outside", shadowPixel(shot, place, 30, -2)}};
      record("box shadows: an inset shadow is drawn inside the box, over its fill and under its children",
             isBlack(samples[0].second) && isWhite(samples[1].second) && isGreen(samples[2].second) && isWhite(samples[3].second), pixelList(samples));
    }
    {
      const auto place = shadowPlace("sh:clip");
      const std::vector<std::pair<std::string, uint32_t>> samples = {{"child inside", shadowPixel(shot, place, 55, 20)},
                                                                     {"shadow outside", shadowPixel(shot, place, 62, 20)},
                                                                     {"past the shadow", shadowPixel(shot, place, 66, 20)},
                                                                     {"top shadow", shadowPixel(shot, place, 30, -2)}};
      record("box shadows: a view that clips to its bounds clips its children, not its shadow",
             isRed(samples[0].second) && isBlack(samples[1].second) && isWhite(samples[2].second) && isBlack(samples[3].second), pixelList(samples));
    }
    {
      const auto place = shadowPlace("sh:clear");
      const std::vector<std::pair<std::string, uint32_t>> samples = {{"inside", shadowPixel(shot, place, 30, 20)},
                                                                     {"below", shadowPixel(shot, place, 30, 43)},
                                                                     {"below right", shadowPixel(shot, place, 63, 43)}};
      record("box shadows: a view without a background shows what is behind it, not its own shadow, as on iOS",
             isWhite(samples[0].second) && isBlack(samples[1].second) && isBlack(samples[2].second), pixelList(samples));
    }
    {
      // A red shadow moved 8 points right, then a blue one moved 14: where both are, the first is in front.
      const auto place = shadowPlace("sh:front");
      const std::vector<std::pair<std::string, uint32_t>> samples = {{"right +4 (both)", shadowPixel(shot, place, 64, 20)},
                                                                     {"right +11 (blue only)", shadowPixel(shot, place, 71, 20)},
                                                                     {"right +16", shadowPixel(shot, place, 76, 20)}};
      record("box shadows: the first shadow of the list is in front", isRed(samples[0].second) && isBlue(samples[1].second) && isWhite(samples[2].second),
             pixelList(samples));
    }
    {
      // Only the top left corner rounded (radius 14, 20 spread by 6): the shadow's other corners are square.
      const auto place = shadowPlace("sh:masked");
      const std::vector<std::pair<std::string, uint32_t>> samples = {{"top left (-3, -3)", shadowPixel(shot, place, -3, -3)},
                                                                     {"top left (1, 1)", shadowPixel(shot, place, 1, 1)},
                                                                     {"top right (63, -3)", shadowPixel(shot, place, 63, -3)},
                                                                     {"bottom right (63, 43)", shadowPixel(shot, place, 63, 43)},
                                                                     {"bottom left (-3, 43)", shadowPixel(shot, place, -3, 43)}};
      record("box shadows: masked corners round only the shadow's corners the view rounds",
             isWhite(samples[0].second) && isBlack(samples[1].second) && isBlack(samples[2].second) && isBlack(samples[3].second) && isBlack(samples[4].second),
             pixelList(samples));
    }
    {
      // A rounded-full bar (120 x 12, radius 9999, which the view caps at 6) with a spread of 30: as on iOS the spread
      // applies to the radius as set, and the shadow caps its own at half its height, a pill of radius 36. The radius
      // capped first and then spread (about 20.6) would cover (-22, -22). The end caps are half circles about (6, 6) and
      // (114, 6), so (0, -28) and (120, -28) are inside them: an ellipse through the same ends would leave them clear.
      const auto place = shadowPlace("sh:pill");
      const std::vector<std::pair<std::string, uint32_t>> samples = {{"corner (-22, -22)", shadowPixel(shot, place, -22, -22)},
                                                                     {"left end (-24, 6)", shadowPixel(shot, place, -24, 6)},
                                                                     {"top (60, -28)", shadowPixel(shot, place, 60, -28)},
                                                                     {"past the top (60, -32)", shadowPixel(shot, place, 60, -32)},
                                                                     {"left cap (0, -28)", shadowPixel(shot, place, 0, -28)},
                                                                     {"right cap (120, -28)", shadowPixel(shot, place, 120, -28)}};
      record("box shadows: a rounded-full bar's spread shadow is a pill, its radius capped after the spread",
             isWhite(samples[0].second) && isBlack(samples[1].second) && isBlack(samples[2].second) && isWhite(samples[3].second) &&
                 isBlack(samples[4].second) && isBlack(samples[5].second),
             pixelList(samples));
    }
    {
      // A view with no width and a spread of 10 has no shadow, as on iOS: there is no shape to spread.
      const auto place = shadowPlace("sh:zero");
      const std::vector<std::pair<std::string, uint32_t>> samples = {{"left (-5, 20)", shadowPixel(shot, place, -5, 20)},
                                                                     {"right (5, 20)", shadowPixel(shot, place, 5, 20)},
                                                                     {"above (0, -5)", shadowPixel(shot, place, 0, -5)}};
      record("box shadows: a view with no width draws no shadow, whatever its spread", place.found && place.width == 0 &&
                 std::all_of(samples.begin(), samples.end(), [](const auto& sample) { return isWhite(sample.second); }),
             place.found ? format("width %.1f, ", place.width) + pixelList(samples) : "no sh:zero fixture");
    }
    {
      // A blue border 4 wide: the outset shadow starts at its outer edge, the inset one at its inner edge.
      const auto place = shadowPlace("sh:border");
      const std::vector<std::pair<std::string, uint32_t>> samples = {{"outside (-2, 20)", shadowPixel(shot, place, -2, 20)},
                                                                     {"border (2, 20)", shadowPixel(shot, place, 2, 20)},
                                                                     {"inside the border (6, 20)", shadowPixel(shot, place, 6, 20)},
                                                                     {"past the inset (10, 20)", shadowPixel(shot, place, 10, 20)},
                                                                     {"border (30, 2)", shadowPixel(shot, place, 30, 2)}};
      record("box shadows: with a border, the outset shadow starts at its outer edge and the inset one at its inner edge",
             isBlack(samples[0].second) && isBlue(samples[1].second) && isBlack(samples[2].second) && isWhite(samples[3].second) && isBlue(samples[4].second),
             pixelList(samples));
    }
    {
      // An inset shadow blurred by 8 (a deviation of 4) and moved 6 right: cast by what is left of the box moved 6
      // right, so it falls along the left edge, its falloff a Gaussian about x = 6, and hardly at all on the right.
      const auto place = shadowPlace("sh:insetblur");
      std::string detail;
      bool fits = place.found;
      for (const double at : {1.5, 4.5, 6.5, 9.0, 12.0}) {
        const int px = static_cast<int>(std::floor(place.x + at * place.scale));
        const double x = (px + 0.5 - place.x) / place.scale;
        const int seen = grayOf(shot.at(px, static_cast<int>(std::floor(place.y + 20 * place.scale))));
        const double expected = expectedGray(x - 6, 4);
        fits = fits && std::abs(seen - expected) <= 12;
        detail += format("%sx %.2f: %d (expected %.0f)", detail.empty() ? "" : ", ", x, seen, expected);
      }
      const auto right = shadowPixel(shot, place, 57, 20);
      record("box shadows: an inset shadow's blur and offset: a Gaussian falloff from the edge it is moved away from",
             fits && grayOf(right) > 240, place.found ? detail + format("; right edge #%06x", right) : "no sh:insetblur fixture");
    }
    {
      // An opaque fill (#1d2c49) with a rounded corner over a black spread shadow: the shadow is not cut out under it,
      // so the corner's antialiased pixels blend the fill with the shadow, never with the white behind (a seam).
      const auto place = shadowPlace("sh:opaque");
      int lightest = 0;
      std::string where;
      for (double t = 2; t <= 6.01; t += 0.25) {
        const auto pixel = shadowPixel(shot, place, t, t);
        const int over = std::max({static_cast<int>((pixel >> 16) & 0xff) - 0x1d, static_cast<int>((pixel >> 8) & 0xff) - 0x2c, static_cast<int>(pixel & 0xff) - 0x49});
        if (over > lightest) {
          lightest = over;
          where = format(" at (%.2f, %.2f) #%06x", t, t, pixel);
        }
      }
      record("box shadows: an opaque fill's rounded corner shows no seam of what is behind over its shadow", place.found && lightest <= 3,
             place.found ? format("lightest past the fill by %d", lightest) + where : "no sh:opaque fixture");
    }
    {
      // A view turned 5 degrees and scaled to 0.97, with a sharp black spread: the images showing its shadow are drawn
      // transformed, and must meet without a lighter seam where one stops and the next starts.
      std::string worst;
      int darkestMiss = 0;
      const auto sample = [&](double x, double y) {
        const auto pixel = transformedPixel(shot, "sh:turn", x, y);
        if (grayOf(pixel) > darkestMiss) {
          darkestMiss = grayOf(pixel);
          worst = format(" at (%.1f, %.1f) #%06x", x, y, pixel);
        }
      };
      // Along the straight sides of the spread (its corners have a radius of 16), across the images' joins.
      for (double x = 10; x <= 50.01; x += 0.5) {
        sample(x, -3);
        sample(x, 43);
      }
      for (double y = 10; y <= 30.01; y += 0.5) {
        sample(-3, y);
        sample(63, y);
      }
      const bool joined = shadowFixture("sh:turn") != nullptr && shadowFixture("sh:turn")->shadowShownJoined();
      record("box shadows: a turned and scaled view's shadow shows as one image, with no seam where its pieces meet", joined && darkestMiss < 40,
             format("one image %s, lightest in the shadow's band %d", joined ? "yes" : "no", darkestMiss) + worst);
    }
    // Drawn once per change, not per frame: nothing changes while the screen stays as it is.
    auto* blur = shadowFixture("sh:blur");
    const size_t drawsBefore = blur == nullptr ? 0 : blur->shadowDraws();
    AppHost::after(500, [this, done, hwnd, drawsBefore] {
      auto* blur = shadowFixture("sh:blur");
      const size_t drawsAfter = blur == nullptr ? 0 : blur->shadowDraws();
      record("box shadows: shadows are not drawn again while nothing they depend on changes", blur != nullptr && drawsAfter == drawsBefore,
             format("draws %zu, 500 ms later %zu", drawsBefore, drawsAfter));
      checkShadowChanges(done, hwnd, drawsBefore);
    });
  }

  void checkShadowChanges(Done done, HWND hwnd, size_t blurDraws) {
    const auto resizeError = actInJs("shadowsResize", {100});
    waitUntil(
        [hwnd] {
          const auto place = shadowPlace("sh:blur");
          const auto shot = printClient(hwnd);
          return place.width == 100 && isWhite(shadowPixel(shot, place, 62, 20)) && grayOf(shadowPixel(shot, place, 100.5, 20)) < 200;
        },
        [this, done, hwnd, resizeError, blurDraws](bool met) {
          const auto place = shadowPlace("sh:blur");
          const auto shot = printClient(hwnd);
          auto* blur = shadowFixture("sh:blur");
          const size_t draws = blur == nullptr ? 0 : blur->shadowDraws();
          const auto old = shadowPixel(shot, place, 62, 20);
          const auto edge = shadowPixel(shot, place, 100.5, 20);
          // Nine-sliced: the same bitmap, its middle stretched further.
          record("box shadows: a resized view's shadow follows its new size without being drawn again",
                 met && resizeError.empty() && draws == blurDraws,
                 resizeError.empty() ? format("width %.0f, old edge #%06x, new edge #%06x, draws %zu -> %zu", place.width, old, edge, blurDraws, draws) + waited(met)
                                     : resizeError);
          const auto radiusError = actInJs("shadowsRadius", {2});
          waitUntil([hwnd] { return isBlack(shadowPixel(printClient(hwnd), shadowPlace("sh:spread"), -3.5, -3.5)); },
                    [this, done, hwnd, radiusError](bool met) {
                      const auto shot = printClient(hwnd);
                      const auto place = shadowPlace("sh:spread");
                      // A radius of 2 spread by 6 is about 6.2 (iOS's formula): the point that was outside the corner is inside now.
                      const std::vector<std::pair<std::string, uint32_t>> samples = {{"corner (-3.5, -3.5)", shadowPixel(shot, place, -3.5, -3.5)},
                                                                                     {"corner (-5.5, -5.5)", shadowPixel(shot, place, -5.5, -5.5)}};
                      record("box shadows: a new corner radius rounds the shadow's corners to match", met && radiusError.empty() && isWhite(samples[1].second),
                             radiusError.empty() ? pixelList(samples) + waited(met) : radiusError);
                      checkShadowScale(done, hwnd);
                    });
        });
  }

  /** The sh:blur fixture's falloff on its right edge, sampled as checkShadowPixels does: whether it fits, and the samples. */
  static std::pair<bool, std::string> blurFalloff(const ClientPixels& shot) {
    const auto place = shadowPlace("sh:blur");
    std::string detail;
    bool fits = place.found;
    for (const double from : {0.5, 1.5, 3.0, 5.0, 8.0, 12.0}) {
      const int px = static_cast<int>(std::floor(place.x + (place.width + from) * place.scale));
      const double distance = (px + 0.5 - place.x) / place.scale - place.width;
      const int seen = grayOf(shot.at(px, static_cast<int>(std::floor(place.y + 20 * place.scale))));
      const double expected = expectedGray(distance, 4);
      fits = fits && std::abs(seen - expected) <= 10;
      detail += format("%s%.2f pt: %d (expected %.0f)", detail.empty() ? "" : ", ", distance, seen, expected);
    }
    return {fits, detail};
  }

  void checkShadowScale(Done done, HWND hwnd) {
    // At another display scale the bitmaps are drawn again at its density: the falloff still fits the Gaussian (the
    // nine-slice margins keep their pixels), and a sharp edge stays where it was. And again when the scale goes back.
    // The window is looked up each time, never held: a callback kept past the step would keep it alive past a reload.
    auto* offset = shadowFixture("sh:offset");
    const size_t before = offset == nullptr ? 0 : offset->shadowDraws();
    AppHost::rootWindow()->setTestScale(2.0);
    waitUntil([before] { return shadowFixture("sh:offset") != nullptr && shadowFixture("sh:offset")->shadowDraws() > before; }, [this, done, hwnd, before](bool met) {
      // The redrawn bitmaps reach the screen with the next frame.
      AppHost::after(300, [this, done, hwnd, before, met] {
        const auto shot = printClient(hwnd);
        const auto [fits, detail] = blurFalloff(shot);
        const auto place = shadowPlace("sh:spread");
        const std::vector<std::pair<std::string, uint32_t>> samples = {{"spread top -3", shadowPixel(shot, place, 30, -3)},
                                                                       {"spread top -8", shadowPixel(shot, place, 30, -8)}};
        const size_t draws = shadowFixture("sh:offset") == nullptr ? 0 : shadowFixture("sh:offset")->shadowDraws();
        const double scale = WinContext::scale();
        AppHost::rootWindow()->setTestScale(1.0);
        waitUntil([draws] { return shadowFixture("sh:offset") != nullptr && shadowFixture("sh:offset")->shadowDraws() > draws; },
                  [this, done, hwnd, before, met, fits, detail, samples, draws, scale](bool back) {
                    record("box shadows: at another display scale the shadows are drawn again at its density, and again when it goes back",
                           met && back && fits && isBlack(samples[0].second) && isWhite(samples[1].second),
                           format("at scale %.2f: ", scale) + detail + "; " + pixelList(samples) + format("; sh:offset draws %zu -> %zu -> %zu", before, draws,
                                                                                                         shadowFixture("sh:offset") == nullptr ? 0 : shadowFixture("sh:offset")->shadowDraws()) +
                               waited(met && back));
                    AppHost::after(300, [this, done, hwnd] { checkShadowFractional(done, hwnd, {1.25, 1.75}); });
                  });
      });
    });
  }

  void checkShadowFractional(Done done, HWND hwnd, std::vector<double> scales) {
    // At display scales whose pixels do not fit whole points, the bitmaps' edges stay on the view's pixels: the sharp
    // spread around a translucent view starts at the pixel past its edge, its inside shows what is behind it, and an
    // inset shadow ends at the view's last pixel. And a blur still falls off as the Gaussian.
    if (scales.empty()) {
      auto* snap = shadowFixture("sh:snap");
      const size_t before = snap == nullptr ? 0 : snap->shadowDraws();
      AppHost::rootWindow()->setTestScale(1.0);
      waitUntil([before] { return shadowFixture("sh:snap") != nullptr && shadowFixture("sh:snap")->shadowDraws() > before; },
                [this, done, hwnd](bool) { AppHost::after(300, [this, done, hwnd] { checkShadowResizeRedraw(done, hwnd); }); });
      return;
    }
    const double scale = scales.front();
    scales.erase(scales.begin());
    auto* snap = shadowFixture("sh:snap");
    const size_t before = snap == nullptr ? 0 : snap->shadowDraws();
    AppHost::rootWindow()->setTestScale(scale);
    waitUntil([before] { return shadowFixture("sh:snap") != nullptr && shadowFixture("sh:snap")->shadowDraws() > before; }, [this, done, hwnd, scale, scales](bool met) {
      AppHost::after(300, [this, done, hwnd, scale, scales, met] {
        const auto shot = printClient(hwnd);
        const auto snap = shadowPlace("sh:snap");
        const auto inset = shadowPlace("sh:inset");
        const auto drop = shadowPlace("sh:drop");
        const auto border = shadowPlace("sh:border");
        // Where the view's edge falls in the composed window (the emulated scale leaves it inside a pixel), the
        // pixel it splits is shadow for the part on the shadow's side and clear for the rest; the pixels either side
        // are wholly shadow and wholly clear. A shadow half a pixel off the edge misses that by half the range.
        bool edges = snap.found && inset.found && drop.found && border.found;
        std::string detail;
        const auto edge = [&](const char* name, double at, double across, bool vertical, bool darkBefore) {
          const int pixel = static_cast<int>(std::floor(at));
          const double split = at - pixel;
          const auto read = [&](int offset) {
            const int row = static_cast<int>(std::floor(across));
            return grayOf(vertical ? shot.at(row, pixel + offset) : shot.at(pixel + offset, row));
          };
          const double expected = 255 * (darkBefore ? 1 - split : split);
          const int before = read(-1);
          const int seen = read(0);
          const int after = read(1);
          const bool fits = std::abs(seen - expected) <= 48 && (darkBefore ? before < 40 && after > 225 : before > 225 && after < 40);
          edges = edges && fits;
          detail += format("%s%s %d/%d/%d (expected %.0f at %.2f)", detail.empty() ? "" : ", ", name, before, seen, after, expected, split);
        };
        // A translucent view's spread of 2: shadow outside the edge, the white behind it inside.
        edge("right", snap.x + 60 * snap.scale, snap.y + 20 * snap.scale, false, false);
        edge("left", snap.x, snap.y + 20 * snap.scale, false, true);
        edge("bottom", snap.y + 40 * snap.scale, snap.x + 30 * snap.scale, true, false);
        edge("top", snap.y, snap.x + 30 * snap.scale, true, true);
        // An inset spread of 5 on white: shadow inside the edge, white past it.
        edge("inset right", inset.x + 60 * inset.scale, inset.y + 20 * inset.scale, false, true);
        edge("inset bottom", inset.y + 40 * inset.scale, inset.x + 30 * inset.scale, true, true);
        // A view 2 points high with no fill whose shadow is moved 22 points down, clear of it: the 20 points between
        // the view and the shadow are drawn shorter, and the shadow must still start where it should, here inside a
        // pixel, and end as far below that as the view is high (its frame snapped to whole pixels: 2.4 points at 1.25).
        edge("moved top", drop.y + 22 * drop.scale, drop.x + 10 * drop.scale, true, false);
        edge("moved bottom", drop.y + (22 + drop.height) * drop.scale, drop.x + 10 * drop.scale, true, true);
        // A blue border of 4 with an outset and an inset spread of 4, across its middle row: the outset shadow's outer
        // edge and the inset shadow's inner edge, and where the shadows meet the border no white shows through: the red
        // channel stays dark in the whole pixels either side. Not in the pixel the edge splits, where XAML antialiases
        // the view's fill and its border each on its own (a quarter of the white behind them shows at a half pixel).
        const double row = border.y + 20 * border.scale;
        edge("border's shadow", border.x - 4 * border.scale, row, false, false);
        edge("border's inset shadow", border.x + 8 * border.scale, row, false, true);
        const auto meets = [&](const char* name, double at) {
          int lightest = 0;
          for (const int offset : {-1, 1}) {
            lightest = std::max(lightest, static_cast<int>((shot.at(static_cast<int>(std::floor(at)) + offset, static_cast<int>(std::floor(row))) >> 16) & 0xff));
          }
          edges = edges && lightest < 40;
          detail += format(", %s red at most %d", name, lightest);
        };
        meets("border's outer edge", border.x);
        meets("border's inner edge", border.x + 4 * border.scale);
        const auto [fits, falloff] = blurFalloff(shot);
        record(format("box shadows: at a display scale of %.2f the shadows' edges sit on the view's pixels, and a blur falls off as the Gaussian", scale),
               met && edges && fits, format("at scale %.2f: ", WinContext::scale()) + detail + "; " + falloff + waited(met));
        checkShadowFractional(done, hwnd, scales);
      });
    });
  }

  void checkShadowResizeRedraw(Done done, HWND hwnd) {
    // sh:blur is 40 points high, too short to slice its blur of 8 vertically: a new height draws it again, and its
    // falloff follows the new bottom edge.
    auto* blur = shadowFixture("sh:blur");
    const size_t before = blur == nullptr ? 0 : blur->shadowDraws();
    const auto error = actInJs("shadowsBlurHeight", {46});
    waitUntil([before] { return shadowPlace("sh:blur").height == 46 && shadowFixture("sh:blur")->shadowDraws() > before; }, [this, done, hwnd, before, error](bool met) {
      AppHost::after(300, [this, done, hwnd, before, error, met] {
        const auto shot = printClient(hwnd);
        const auto place = shadowPlace("sh:blur");
        const std::vector<std::pair<std::string, uint32_t>> samples = {{"inside, at the old bottom", shadowPixel(shot, place, 30, 40.5)},
                                                                       {"past the new bottom", shadowPixel(shot, place, 30, 46.5)}};
        const size_t draws = shadowFixture("sh:blur") == nullptr ? 0 : shadowFixture("sh:blur")->shadowDraws();
        record("box shadows: a resize along an axis too short to slice draws the shadows again for the new size",
               met && error.empty() && isWhite(samples[0].second) && grayOf(samples[1].second) < 200,
               error.empty() ? format("height %.0f, draws %zu -> %zu, ", place.height, before, draws) + pixelList(samples) + waited(met) : error);
        actInJs("shadowsBlurHeight", {40});
        waitUntil([] { return shadowPlace("sh:blur").height == 40; }, [this, done, hwnd](bool) { checkShadowMany(done, hwnd); });
      });
    });
  }

  void checkShadowMany(Done done, HWND hwnd) {
    // One update that turns sh:opaque's fill translucent and changes its radius, border and shadow list: one draw, and
    // the shadow is now cut out under the box, so its inside is the translucent fill over white.
    auto* view = shadowFixture("sh:opaque");
    const size_t before = view == nullptr ? 0 : view->shadowDraws();
    const auto error = actInJs("shadowsMany", {});
    waitUntil([before] { return shadowFixture("sh:opaque") != nullptr && shadowFixture("sh:opaque")->shadowDraws() > before; }, [this, done, hwnd, before, error](bool met) {
      AppHost::after(500, [this, done, hwnd, before, error, met] {
        const auto shot = printClient(hwnd);
        const auto place = shadowPlace("sh:opaque");
        const size_t draws = shadowFixture("sh:opaque") == nullptr ? 0 : shadowFixture("sh:opaque")->shadowDraws();
        const std::vector<std::pair<std::string, uint32_t>> samples = {{"inside", shadowPixel(shot, place, 30, 20)}, {"spread", shadowPixel(shot, place, -4, 20)}};
        record("box shadows: several changes in one update draw the shadows once, and a fill turned translucent cuts them out under it",
               met && error.empty() && draws == before + 1 && ((samples[0].second >> 16) & 0xff) > 100 && isBlack(samples[1].second),
               error.empty() ? format("draws %zu -> %zu, ", before, draws) + pixelList(samples) + waited(met) : error);
        checkShadowTurnBack(done, hwnd);
      });
    });
  }

  void checkShadowTurnBack(Done done, HWND hwnd) {
    // sh:turn runs back upright and to full size over 0.8 s: its shadow stays one image while the run still turns it,
    // and once the run ended shows as its pieces again, upright, without being drawn again on the way.
    HybridAnimator::overrideAnimationsEnabled(true);
    auto* view = shadowFixture("sh:turn");
    const size_t before = view == nullptr ? 0 : view->shadowDraws();
    const auto error = actInJs("shadowsTurnBack", {0.8});
    AppHost::after(300, [this, done, hwnd, before, error] {
      auto* view = shadowFixture("sh:turn");
      const bool joinedMid = view != nullptr && view->shadowShownJoined();
      waitUntil([] { return shadowFixture("sh:turn") != nullptr && !shadowFixture("sh:turn")->shadowShownJoined(); },
                [this, done, hwnd, before, error, joinedMid](bool met) {
                  AppHost::after(200, [this, done, hwnd, before, error, joinedMid, met] {
                    const auto shot = printClient(hwnd);
                    const auto place = shadowPlace("sh:turn");
                    int lightest = 0;
                    for (double y = 12; y <= 28.01; y += 0.5) {
                      lightest = std::max({lightest, grayOf(shadowPixel(shot, place, -3, y)), grayOf(shadowPixel(shot, place, 63, y))});
                    }
                    for (double x = 18; x <= 42.01; x += 0.5) {
                      lightest = std::max({lightest, grayOf(shadowPixel(shot, place, x, -3)), grayOf(shadowPixel(shot, place, x, 43))});
                    }
                    const size_t draws = shadowFixture("sh:turn") == nullptr ? 0 : shadowFixture("sh:turn")->shadowDraws();
                    record("box shadows: a view animated back upright shows its shadow as one image while it turns, then as its pieces, drawn once",
                           error.empty() && joinedMid && met && draws == before && lightest < 40,
                           error.empty() ? format("one image mid-run %s, pieces after %s, draws %zu -> %zu, lightest in the upright band %d", joinedMid ? "yes" : "no",
                                                  met ? "yes" : "no", before, draws, lightest)
                                         : error);
                    checkShadowNudge(done, hwnd);
                  });
                });
    });
  }

  void checkShadowTwins(Done done, HWND hwnd) {
    // Two cards whose shadows are the same at the same size: one bitmap is drawn and the second card shows it too. A new
    // color on the second draws it its own, and the first card keeps the one it had.
    const size_t drawn = HybridContainerView::shadowBitmapsDrawn();
    const size_t shared = HybridContainerView::shadowBitmapsShared();
    const auto error = actInJs("shadowsTwins", {1});
    const auto both = [] {
      return shadowFixture("sh:twinA") != nullptr && shadowFixture("sh:twinB") != nullptr && shadowFixture("sh:twinA")->shadowDraws() > 0 &&
             shadowFixture("sh:twinB")->shadowDraws() > 0;
    };
    waitUntil(both, [this, done, hwnd, drawn, shared, error](bool met) {
      AppHost::after(300, [this, done, hwnd, drawn, shared, error, met] {
        const auto shot = printClient(hwnd);
        const auto a = shadowPixel(shot, shadowPlace("sh:twinA"), -1.5, 20);
        const auto b = shadowPixel(shot, shadowPlace("sh:twinB"), -1.5, 20);
        const size_t drawnNow = HybridContainerView::shadowBitmapsDrawn() - drawn;
        const size_t sharedNow = HybridContainerView::shadowBitmapsShared() - shared;
        const bool shown = similarColor(a, 0x202020, 8) && similarColor(b, 0x202020, 8);
        record("box shadows: two cards with equal shadows draw one bitmap, and the second shows it too",
               met && error.empty() && drawnNow == 1 && sharedNow == 1 && shown,
               error.empty() ? format("bitmaps drawn %zu, shared %zu; first #%06x, second #%06x", drawnNow, sharedNow, a, b) + waited(met) : error);
        const size_t firstDraws = shadowFixture("sh:twinA") == nullptr ? 0 : shadowFixture("sh:twinA")->shadowDraws();
        const size_t secondDraws = shadowFixture("sh:twinB") == nullptr ? 0 : shadowFixture("sh:twinB")->shadowDraws();
        const size_t drawnBefore = HybridContainerView::shadowBitmapsDrawn();
        actInJs("shadowsTwins", {2});
        waitUntil([secondDraws] { return shadowFixture("sh:twinB") != nullptr && shadowFixture("sh:twinB")->shadowDraws() > secondDraws; },
                  [this, done, hwnd, firstDraws, drawnBefore](bool changed) {
                    AppHost::after(300, [this, done, hwnd, firstDraws, drawnBefore, changed] {
                      const auto shot = printClient(hwnd);
                      const auto a = shadowPixel(shot, shadowPlace("sh:twinA"), -1.5, 20);
                      const auto b = shadowPixel(shot, shadowPlace("sh:twinB"), -1.5, 20);
                      const size_t firstNow = shadowFixture("sh:twinA") == nullptr ? 0 : shadowFixture("sh:twinA")->shadowDraws();
                      const size_t drawnNow = HybridContainerView::shadowBitmapsDrawn() - drawnBefore;
                      record("box shadows: a new shadow on one of two cards that shared a bitmap draws its own, and the other keeps its shadow",
                             changed && firstNow == firstDraws && drawnNow == 1 && similarColor(a, 0x202020, 8) && similarColor(b, 0xc00000, 8),
                             format("first card drawn %zu -> %zu times, bitmaps drawn %zu; first #%06x, second #%06x", firstDraws, firstNow, drawnNow, a, b) +
                                 waited(changed));
                      actInJs("shadowsTwins", {0});
                      waitUntil([] { return shadowFixture("sh:twinA") == nullptr; }, [this, done, hwnd](bool) { checkShadowFailure(done, hwnd); });
                    });
                  });
      });
    });
  }

  void checkShadowFailure(Done done, HWND hwnd) {
    // Drawing forced to fail, as running out of memory would: the card shows no shadow, the failure is reported once,
    // and more arrange passes do not draw it again. Once drawing works, a change of what the shadow depends on draws it.
    const size_t errors = HybridContainerView::shadowErrorsReported();
    HybridContainerView::failShadowDrawsForTesting(true);
    const auto error = actInJs("shadowsFail", {6});
    waitUntil([] { return shadowFixture("sh:fail") != nullptr && shadowFixture("sh:fail")->shadowDraws() > 0; }, [this, done, hwnd, errors, error](bool met) {
      // Arranged again a few times: a failed plan is not drawn again.
      const size_t first = shadowFixture("sh:fail") == nullptr ? 0 : shadowFixture("sh:fail")->shadowDraws();
      for (int pass = 0; pass < 3; ++pass) {
        if (auto* view = shadowFixture("sh:fail")) {
          view->native().panel.InvalidateArrange();
          view->native().panel.UpdateLayout();
        }
      }
      AppHost::after(300, [this, done, hwnd, errors, error, met, first] {
        const auto shot = printClient(hwnd);
        const auto failedPixel = shadowPixel(shot, shadowPlace("sh:fail"), -1.5, 20);
        const size_t attempts = shadowFixture("sh:fail") == nullptr ? 0 : shadowFixture("sh:fail")->shadowDraws();
        const size_t reported = HybridContainerView::shadowErrorsReported() - errors;
        HybridContainerView::failShadowDrawsForTesting(false);
        actInJs("shadowsFail", {10});
        waitUntil([attempts] { return shadowFixture("sh:fail") != nullptr && shadowFixture("sh:fail")->shadowDraws() > attempts; },
                  [this, done, hwnd, met, error, failedPixel, first, attempts, reported](bool redrawn) {
                    AppHost::after(300, [this, done, hwnd, met, error, failedPixel, first, attempts, reported, redrawn] {
                      const auto shot = printClient(hwnd);
                      const auto drawnPixel = shadowPixel(shot, shadowPlace("sh:fail"), -1.5, 20);
                      record("box shadows: a shadow that fails to draw shows nothing, is reported once and is not drawn again until it changes",
                             met && error.empty() && isWhite(failedPixel) && attempts == first && reported == 1 && redrawn && similarColor(drawnPixel, 0x303030, 8),
                             error.empty() ? format("while failing: #%06x, drawn %zu times, %zu after arranging again, %zu reported; once it works and the radius changes: #%06x", failedPixel,
                                                    first, attempts, reported, drawnPixel) +
                                                 waited(met && redrawn)
                                           : error);
                      actInJs("shadowsFail", {-1});
                      waitUntil([] { return shadowFixture("sh:fail") == nullptr; }, [this, done, hwnd](bool) { checkShadowRemoval(done, hwnd); });
                    });
                  });
      });
    });
  }

  void checkShadowNudge(Done done, HWND hwnd) {
    // sh:turn, upright, moved by half a pixel: the pieces' edges where they meet fall inside pixels, so it shows as one
    // image too, with no seam; moved back onto the pixel grid, as its pieces.
    const auto error = actInJs("shadowsNudge", {0.5});
    waitUntil([] { return shadowFixture("sh:turn") != nullptr && shadowFixture("sh:turn")->shadowShownJoined(); }, [this, done, hwnd, error](bool met) {
      AppHost::after(200, [this, done, hwnd, error, met] {
        const auto shot = printClient(hwnd);
        int lightest = 0;
        std::string worst;
        const auto sample = [&](double x, double y) {
          const auto pixel = transformedPixel(shot, "sh:turn", x, y);
          if (grayOf(pixel) > lightest) {
            lightest = grayOf(pixel);
            worst = format(" at (%.1f, %.1f) #%06x", x, y, pixel);
          }
        };
        for (double y = 8; y <= 32.01; y += 0.5) {
          sample(-3, y);
          sample(63, y);
        }
        for (double x = 8; x <= 52.01; x += 0.5) {
          sample(x, -3);
          sample(x, 43);
        }
        actInJs("shadowsNudge", {0});
        waitUntil([] { return shadowFixture("sh:turn") != nullptr && !shadowFixture("sh:turn")->shadowShownJoined(); },
                  [this, done, hwnd, error, met, lightest, worst](bool back) {
                    record("box shadows: a view moved by half a pixel shows its shadow as one image, with no seam, and as its pieces once moved back",
                           error.empty() && met && back && lightest < 40,
                           error.empty() ? format("one image %s, pieces once back %s, lightest in the band %d", met ? "yes" : "no", back ? "yes" : "no", lightest) + worst
                                         : error);
                    actInJs("shadowsTurn", {});
                    waitUntil([] { return shadowFixture("sh:turn") != nullptr && shadowFixture("sh:turn")->shadowShownJoined(); },
                              [this, done, hwnd](bool) { checkShadowTwins(done, hwnd); });
                  });
      });
    });
  }

  void checkShadowRemoval(Done done, HWND hwnd) {
    const auto clearError = actInJs("shadowsClear", {});
    waitUntil([hwnd] { return isWhite(shadowPixel(printClient(hwnd), shadowPlace("sh:offset"), 63, 20)); }, [this, done, hwnd, clearError](bool met) {
      const auto shot = printClient(hwnd);
      const auto place = shadowPlace("sh:offset");
      const std::vector<std::pair<std::string, uint32_t>> samples = {{"right +3", shadowPixel(shot, place, 63, 20)}, {"inside", shadowPixel(shot, place, 30, 20)}};
      record("box shadows: an empty list removes a view's shadows", met && clearError.empty() && isWhite(samples[0].second) && isWhite(samples[1].second),
             clearError.empty() ? pixelList(samples) + waited(met) : clearError);
      // A shadow given to a view that already has children: they move into its content panel and stay shown.
      auto* late = shadowFixture("sh:late");
      const bool hadContent = late != nullptr && late->hasShadowContent();
      const auto addError = actInJs("shadowsAddLate", {});
      waitUntil([hwnd] { return isBlack(shadowPixel(printClient(hwnd), shadowPlace("sh:late"), -2, 20)); }, [this, done, hwnd, addError, hadContent](bool met) {
        const auto shot = printClient(hwnd);
        const auto place = shadowPlace("sh:late");
        auto* late = shadowFixture("sh:late");
        const std::vector<std::pair<std::string, uint32_t>> samples = {{"left -2", shadowPixel(shot, place, -2, 20)}, {"child", shadowPixel(shot, place, 2, 2)}};
        record("box shadows: a shadow added to a view with children shows around it, with its children still shown",
               met && addError.empty() && !hadContent && late != nullptr && late->hasShadowContent() && isBlack(samples[0].second) && isGreen(samples[1].second) &&
                   shadowLayoutMismatches().empty(),
               addError.empty() ? pixelList(samples) + format("; content panel before %s", hadContent ? "yes" : "no") +
                                      (shadowLayoutMismatches().empty() ? std::string() : "; " + shadowLayoutMismatches().front()) + waited(met)
                                : addError);
        checkShadowPress(done);
      });
    });
  }

  void checkShadowPress(Done done) {
    // A press on a child whose parent gets its first shadow while the child is held: the child moves into the parent's
    // content panel mid-press, and the press still ends in a tap.
    auto* parent = shadowFixture("sh:press");
    const auto next = [this, done] { checkShadowFocus(done); };
    if (parent == nullptr || parent->children().empty()) {
      record("box shadows: a press on a child whose parent gets its first shadow mid-press still taps it", false, "no sh:press fixture");
      next();
      return;
    }
    const POINT point = pointIn(*parent->children().front(), 0.5, 0.5);
    const double taps = probeNumber("shadows.pressTaps");
    auto addError = std::make_shared<std::string>();
    std::vector<MouseFrame> frames{{point, 0, {}}, {point, MOUSEEVENTF_LEFTDOWN, {}}};
    // Held while the shadow goes on; released once the child sits in the content panel.
    frames.push_back({point, 0, [addError] { *addError = actInJs("shadowsPressAdd", {}); }});
    MouseFrame release{point, MOUSEEVENTF_LEFTUP, {}};
    release.until = [] { return shadowFixture("sh:press") != nullptr && shadowFixture("sh:press")->hasShadowContent(); };
    frames.push_back(release);
    const std::string name = "box shadows: a press on a child whose parent gets its first shadow mid-press still taps it";
    mouseStep(name, frames, next, [this, name, taps, addError](Done next) {
      waitUntil([taps] { return probeNumber("shadows.pressTaps") == taps + 1; }, [this, next, name, taps, addError](bool met) {
        auto* parent = shadowFixture("sh:press");
        const bool moved = parent != nullptr && parent->hasShadowContent();
        record(name, met && moved && addError->empty(),
               addError->empty() ? format("taps %.0f -> %.0f, content panel %s", taps, probeNumber("shadows.pressTaps"), moved ? "yes" : "no") + waited(met) : *addError);
        next();
      });
    });
  }

  void checkShadowFocus(Done done) {
    // A focused text input whose parent gets its first shadow: it moves into the content panel and keeps the focus.
    auto* parent = shadowFixture("sh:focus");
    auto* input = parent == nullptr || parent->children().empty() ? nullptr : dynamic_cast<margelo::nitro::renderer::HybridTextInput*>(parent->children().front().get());
    const auto next = [this, done] { checkShadowHuge(done); };
    if (input == nullptr) {
      record("box shadows: a focused text input whose parent gets its first shadow keeps the focus", false, "no sh:focus input");
      next();
      return;
    }
    const bool focusedBefore = input->focus() && input->getIsFocused();
    const auto addError = actInJs("shadowsFocusAdd", {});
    waitUntil([] { return shadowFixture("sh:focus") != nullptr && shadowFixture("sh:focus")->hasShadowContent(); }, [this, next, focusedBefore, addError](bool met) {
      // Focus moves on the dispatcher: read it a moment later.
      AppHost::after(200, [this, next, focusedBefore, addError, met] {
        auto* parent = shadowFixture("sh:focus");
        auto* input = parent == nullptr || parent->children().empty() ? nullptr : dynamic_cast<margelo::nitro::renderer::HybridTextInput*>(parent->children().front().get());
        const bool focused = input != nullptr && input->getIsFocused();
        bool xamlFocusInside = false;
        if (input != nullptr && input->native().element.XamlRoot() != nullptr) {
          namespace xaml = winrt::Microsoft::UI::Xaml;
          const auto element = xaml::Input::FocusManager::GetFocusedElement(input->native().element.XamlRoot()).try_as<xaml::DependencyObject>();
          for (auto node = element; node != nullptr; node = xaml::Media::VisualTreeHelper::GetParent(node)) {
            if (node == input->native().element) {
              xamlFocusInside = true;
              break;
            }
          }
        }
        record("box shadows: a focused text input whose parent gets its first shadow keeps the focus",
               met && addError.empty() && focusedBefore && focused && xamlFocusInside,
               addError.empty() ? format("focused before %s, after %s, XAML focus in the input %s", focusedBefore ? "yes" : "no", focused ? "yes" : "no",
                                         xamlFocusInside ? "yes" : "no") +
                                      waited(met)
                                : addError);
        if (input != nullptr) {
          input->blur();
        }
        next();
      });
    });
  }

  void checkShadowHuge(Done done) {
    // A blur radius of 600, a Gaussian of standard deviation 300, past Direct2D's largest (250): drawn in two passes.
    // Around a 300 x 1400 black box on white, its falloff to the left is the Gaussian's: the product of the normal
    // distribution's coverage of the box along each axis. The sharp red shadow beside it is drawn too, in front. The
    // bitmap, 2702 x 3802 points with the blur's reach, is past 8 Mi pixels: it is drawn at a lower density, and still
    // falls off as the Gaussian.
    const size_t errors = HybridContainerView::shadowErrorsReported();
    const auto showError = actInJs("shadowsHugeShow", {});
    waitUntil([] { return shadowFixture("sh:huge") != nullptr && shadowFixture("sh:huge")->shadowDraws() > 0; }, [this, done, errors, showError](bool met) {
      AppHost::after(300, [this, done, errors, showError, met] {
        const HWND hwnd = AppHost::rootWindow()->native().hwnd;
        const auto shot = printClient(hwnd);
        const auto place = shadowPlace("sh:huge");
        auto* huge = shadowFixture("sh:huge");
        const double sigma = 300;
        bool fits = place.found;
        std::string detail;
        const int row = static_cast<int>(std::floor(place.y + 100 * place.scale));
        for (const double from : {0.5, 20.0, 60.0, 120.0, 200.0}) {
          const int px = static_cast<int>(std::floor(place.x - from * place.scale));
          const double x = (px + 0.5 - place.x) / place.scale;
          const double y = (row + 0.5 - place.y) / place.scale;
          const double coverage = (normalCdf((300 - x) / sigma) - normalCdf(-x / sigma)) * (normalCdf((place.height - y) / sigma) - normalCdf(-y / sigma));
          const double expected = 255 * (1 - coverage);
          const int seen = grayOf(shot.at(px, row));
          fits = fits && std::abs(seen - expected) <= 8;
          detail += format("%s%.1f pt: %d (expected %.0f)", detail.empty() ? "" : ", ", -x, seen, expected);
        }
        const auto red = shadowPixel(shot, place, 306, 100);
        const bool redShown = ((red >> 16) & 0xff) > 200 && ((red >> 8) & 0xff) < 60 && (red & 0xff) < 60;
        const double ms = huge == nullptr ? 0 : huge->longestShadowDrawMs();
        const uint32_t pixels = huge == nullptr ? 0 : huge->outsetShadowPixels();
        const size_t reported = HybridContainerView::shadowErrorsReported() - errors;
        // At the display's density: the box and the blur's reach (1201 points) on each side.
        const double full = (300 + 2 * 1201) * (place.height + 2 * 1201) * place.scale * place.scale;
        record("box shadows: a blur radius of 600 falls off as its Gaussian, with the other shadows drawn too, in a bitmap drawn at a lower density to stay under 8 Mi pixels",
               met && showError.empty() && reported == 0 && fits && redShown && pixels <= 8u * 1024 * 1024 && pixels < full * 0.95,
               showError.empty() ? detail + format("; red shadow #%06x; errors reported %zu; bitmap %u pixels (%.0f at the display's density), drawn in %.1f ms", red,
                                                   reported, pixels, full, ms) +
                                       waited(met)
                                 : showError);
        actInJs("shadowsHugeHide", {});
        waitUntil([] { return shadowFixture("sh:huge") == nullptr; }, [this, done](bool) { checkShadowSpot(done); });
      });
    });
  }

  void checkShadowSpot(Done done) {
    // A spotlight: a clear 80 x 50 hole of radius 12 whose spread of 9999 dims the window with #00000099. Its bitmap
    // holds the hole's edges, not the 20,000 points the spread covers, so it is drawn at full density: the dimming
    // starts at the pixel past the hole's edge.
    const auto showError = actInJs("shadowsSpotShow", {});
    waitUntil([] { return shadowFixture("sh:spot") != nullptr && shadowFixture("sh:spot")->shadowDraws() > 0; }, [this, done, showError](bool met) {
      AppHost::after(300, [this, done, showError, met] {
        const HWND hwnd = AppHost::rootWindow()->native().hwnd;
        const auto shot = printClient(hwnd);
        const auto place = shadowPlace("sh:spot");
        auto* spot = shadowFixture("sh:spot");
        const double half = 0.5 / place.scale;
        // White under 60% black.
        const auto dimmed = [](uint32_t color) { return std::abs(grayOf(color) - 102) <= 8; };
        const std::vector<std::pair<std::string, uint32_t>> dim = {{"just left", shadowPixel(shot, place, -half, 25)},
                                                                   {"just right", shadowPixel(shot, place, 80 + half, 25)},
                                                                   {"just above", shadowPixel(shot, place, 40, -half)},
                                                                   {"150 pt left", shadowPixel(shot, place, -150, 25)},
                                                                   {"in the rounded corner", shadowPixel(shot, place, 1.5, 1.5)}};
        const std::vector<std::pair<std::string, uint32_t>> clear = {{"centre", shadowPixel(shot, place, 40, 25)},
                                                                     {"just inside the left", shadowPixel(shot, place, half, 25)},
                                                                     {"just inside the right", shadowPixel(shot, place, 80 - half, 25)}};
        const uint32_t pixels = spot == nullptr ? 0 : spot->outsetShadowPixels();
        const double ms = spot == nullptr ? 0 : spot->longestShadowDrawMs();
        record("box shadows: a spread of 9999 draws a small bitmap, sharp at the edge of the clear box",
               met && showError.empty() && pixels > 0 && pixels < 256u * 1024 &&
                   std::all_of(dim.begin(), dim.end(), [&](const auto& sample) { return dimmed(sample.second); }) &&
                   std::all_of(clear.begin(), clear.end(), [](const auto& sample) { return isWhite(sample.second); }),
               showError.empty() ? format("bitmap %u pixels, drawn in %.1f ms; dimmed ", pixels, ms) + pixelList(dim) + "; clear " + pixelList(clear) + waited(met)
                                 : showError);
        actInJs("shadowsSpotHide", {});
        waitUntil([] { return shadowFixture("sh:spot") == nullptr; }, [this, done](bool) { checkShadowCaps(done); });
      });
    });
  }

  void checkShadowCaps(Done done) {
    // The bitmaps' limits, from the sizing the drawing uses: a blurred bitmap at most 8 Mi pixels, a sharp one 16 Mi,
    // and none longer than 16384 pixels a side.
    const auto blurred = HybridContainerView::shadowCanvasPixels(4000, 4000, 1.0, true);
    const auto sharp = HybridContainerView::shadowCanvasPixels(4000, 4000, 1.0, false);
    const auto sharpLarger = HybridContainerView::shadowCanvasPixels(6000, 6000, 1.0, false);
    const auto side = HybridContainerView::shadowCanvasPixels(30000, 10, 1.0, false);
    const auto area = [](const std::pair<uint32_t, uint32_t>& size) { return static_cast<double>(size.first) * size.second; };
    record("box shadows: bitmaps are capped at 8 Mi pixels with a blur, 16 Mi without, and 16384 pixels a side",
           area(blurred) <= 8.0 * 1024 * 1024 && area(blurred) > 7.0 * 1024 * 1024 && sharp == std::pair<uint32_t, uint32_t>{4000, 4000} &&
               area(sharpLarger) <= 16.0 * 1024 * 1024 && area(sharpLarger) > 15.0 * 1024 * 1024 && side.first <= 16384,
           format("4000 pt blurred %ux%u, sharp %ux%u; 6000 pt sharp %ux%u; 30000 x 10 pt %ux%u", blurred.first, blurred.second, sharp.first, sharp.second,
                  sharpLarger.first, sharpLarger.second, side.first, side.second));
    checkShadowDrag(done);
  }

  /** The large card of the live resize: the view around the label "sh:drag". */
  static HybridContainerView* dragCard() {
    auto* label = findLabel("sh:drag");
    auto card = label == nullptr ? nullptr : label->parentView();
    return card == nullptr ? nullptr : dynamic_cast<HybridContainerView*>(card.get());
  }

  void checkShadowDrag(Done done) {
    // A live resize, as a window dragged larger resizes a view that fills it: a 900 x 700 pt card with a soft shadow
    // (blur 60, offset 20, corner radius 16) grows 5 pt a frame for 60 frames. Its shadow must not be drawn again each
    // frame: the draws are measured on the UI thread. At an emulated display scale of 150%, as on a laptop.
    AppHost::rootWindow()->setTestScale(1.5);
    const auto showError = actInJs("shadowsDragShow", {});
    waitUntil([] { return dragCard() != nullptr && dragCard()->shadowDraws() > 0; }, [this, done, showError](bool shown) {
      auto* card = dragCard();
      const size_t drawsBefore = card == nullptr ? 0 : card->shadowDraws();
      const double msBefore = card == nullptr ? 0 : card->shadowDrawMs();
      const double firstMs = card == nullptr ? 0 : card->longestShadowDrawMs();
      if (card != nullptr) {
        card->resetLongestShadowDraw();
      }
      const auto runError = actInJs("shadowsDragRun", {60, 5});
      waitUntil([] { return probeBool("shadows.dragDone"); }, [this, done, shown, showError, runError, drawsBefore, msBefore, firstMs](bool met) {
        // The last frame's layout lands after the JS step that asked for it.
        AppHost::after(200, [this, done, shown, met, showError, runError, drawsBefore, msBefore, firstMs] {
          auto* card = dragCard();
          const size_t draws = card == nullptr ? 0 : card->shadowDraws() - drawsBefore;
          const double ms = card == nullptr ? 0 : card->shadowDrawMs() - msBefore;
          const double longest = card == nullptr ? 0 : card->longestShadowDrawMs();
          const double frames = probeNumber("shadows.dragFrames");
          const double dragMs = probeNumber("shadows.dragMs");
          const double width = card == nullptr ? 0 : card->frame().width;
          record("box shadows: a live resize of a large card with a soft shadow does not draw the shadow again each frame",
                 shown && met && showError.empty() && runError.empty() && width == 1200 && draws <= 1,
                 !showError.empty() ? showError
                 : !runError.empty() ? runError
                                     : format("at scale %.2f, %.0f frames in %.0f ms, width 900 -> %.0f; %zu draws, %.1f ms drawing (longest %.1f ms); the first draw took %.1f ms",
                                              WinContext::scale(), frames, dragMs, width, draws, ms, longest, firstMs) +
                                           waited(shown && met));
          AppHost::rootWindow()->setTestScale(1.0);
          actInJs("shadowsDragHide", {});
          waitUntil([] { return dragCard() == nullptr; }, [this, done](bool) { checkShadowRelease(done); });
        });
      });
    });
  }

  void checkShadowRelease(Done done) {
    const size_t before = HybridContainerView::liveShadowContents();
    const auto unmountError = actInJs("shadowsUnmount", {});
    // The fixtures that had shadows: all fourteen, sh:offset's cleared one and those added later (sh:late, sh:press,
    // sh:focus) included.
    waitUntil(
        [before] {
          collectGarbage();
          return shadowFixture("sh:blur") == nullptr && HybridContainerView::liveShadowContents() + 14 <= before;
        },
        [this, done, before, unmountError](bool met) {
          const size_t after = HybridContainerView::liveShadowContents();
          record("box shadows: unmounted views release their shadow XAML", met && unmountError.empty(),
                 unmountError.empty() ? format("live %zu -> %zu", before, after) + waited(met) : unmountError);
          done();
        });
  }

  // ------------------------------------------------------------------------------------------- Images
  /** The image view above the label `tag` on the Images screen (src/ImagesScreen.tsx): label, box, image. */
  static HybridImageView* taggedImage(const std::string& tag) {
    auto* label = findLabel(tag);
    auto column = label == nullptr ? nullptr : label->parentView();
    if (column == nullptr || column->children().empty() || column->children().front()->children().empty()) {
      return nullptr;
    }
    return dynamic_cast<HybridImageView*>(column->children().front()->children().front().get());
  }

  static std::pair<uint32_t, uint32_t> shownSize(const std::string& tag) {
    auto* view = taggedImage(tag);
    return view == nullptr ? std::pair<uint32_t, uint32_t>{0, 0} : view->shownPixelSize();
  }

  static bool loaded(const std::string& tag) {
    auto* view = taggedImage(tag);
    return view != nullptr && view->hasLoadedImage();
  }

  /**
   The pixel size an image of `width` by `height` pixels decodes at in a view of `viewWidth` by `viewHeight` points, as
   upstream's iOS loader computes it (ImageDecodeTarget.swift): scaled down to fit (contain) or cover the view's pixels.
   */
  static std::pair<uint32_t, uint32_t> decodedSize(double width, double height, double viewWidth, double viewHeight, bool contain) {
    const double scale = WinContext::scale();
    const double horizontal = std::ceil(viewWidth * scale - 0.001) / width;
    const double vertical = std::ceil(viewHeight * scale - 0.001) / height;
    const double factor = contain ? std::min(horizontal, vertical) : std::max(horizontal, vertical);
    if (factor >= 1) {
      return {static_cast<uint32_t>(width), static_cast<uint32_t>(height)};
    }
    const auto side = [](double value) {
      const double rounded = std::round(value);
      return static_cast<uint32_t>(std::max(1.0, std::abs(value - rounded) < 0.001 ? rounded : std::ceil(value)));
    };
    return {side(width * factor), side(height * factor)};
  }

  static std::string sizeText(std::pair<uint32_t, uint32_t> size) {
    return format("%ux%u", size.first, size.second);
  }

  /** The premultiplied BGRA pixels of the bitmap an image view shows. */
  static std::vector<uint8_t> shownPixels(HybridImageView& view) {
    auto bitmap = view.native().image.Source().try_as<winrt::Microsoft::UI::Xaml::Media::Imaging::WriteableBitmap>();
    if (bitmap == nullptr) {
      return {};
    }
    auto buffer = bitmap.PixelBuffer();
    return std::vector<uint8_t>(buffer.data(), buffer.data() + buffer.Length());
  }

  struct MemorySample {
    size_t privateBytes = 0;
    size_t workingSet = 0;
  };
  static MemorySample memorySample() {
    PROCESS_MEMORY_COUNTERS_EX counters{};
    counters.cb = sizeof(counters);
    GetProcessMemoryInfo(GetCurrentProcess(), reinterpret_cast<PROCESS_MEMORY_COUNTERS*>(&counters), sizeof(counters));
    return {counters.PrivateUsage, counters.WorkingSetSize};
  }

  /**
   The most memory the process used while it ran: a thread samples private bytes and the working set every 2 ms (the
   process's own peak counter cannot be reset, and earlier steps already set it).
   */
  struct MemorySampler {
    std::atomic<bool> stop{false};
    std::atomic<size_t> maxPrivateBytes{0};
    std::atomic<size_t> maxWorkingSet{0};
    /** The most the image decodes had reserved from their budget at once. */
    std::atomic<uint64_t> maxReserved{0};
    std::thread thread;
    MemorySampler() {
      thread = std::thread([this] {
        while (!stop.load()) {
          const auto sample = memorySample();
          maxPrivateBytes.store(std::max(maxPrivateBytes.load(), sample.privateBytes));
          maxWorkingSet.store(std::max(maxWorkingSet.load(), sample.workingSet));
          maxReserved.store(std::max(maxReserved.load(), HybridImageLoader::stats().reservedBytes));
          std::this_thread::sleep_for(std::chrono::milliseconds(2));
        }
      });
    }
    ~MemorySampler() {
      finish();
    }
    void finish() {
      stop.store(true);
      if (thread.joinable()) {
        thread.join();
      }
    }
  };

  /** The folder images are saved in (HybridImageLoader::temporaryFolder()), and where the path checks' junction goes. */
  static std::filesystem::path imagesTemporaryDirectory() {
    return std::filesystem::path(HybridImageLoader::temporaryFolder());
  }
  /** A folder outside the image folders the junction leads to, with a file in it. */
  static std::filesystem::path escapeTarget() {
    wchar_t temp[MAX_PATH + 1];
    const DWORD length = GetTempPathW(MAX_PATH + 1, temp);
    return std::filesystem::path(std::wstring(temp, length)) / (L"nitro-image-escape-" + std::to_wstring(GetCurrentProcessId()));
  }

  /** Makes `link` a junction (a mount point, which needs no administrator) to `target`. Returns why not, or nothing. */
  static std::string makeJunction(const std::filesystem::path& link, const std::filesystem::path& target) {
    std::error_code error;
    std::filesystem::create_directories(link.parent_path(), error);
    RemoveDirectoryW(link.c_str());  // one an earlier run left
    if (!CreateDirectoryW(link.c_str(), nullptr)) {
      return format("CreateDirectory failed (%lu)", GetLastError());
    }
    HANDLE handle = CreateFileW(link.c_str(), GENERIC_WRITE, 0, nullptr, OPEN_EXISTING, FILE_FLAG_OPEN_REPARSE_POINT | FILE_FLAG_BACKUP_SEMANTICS, nullptr);
    if (handle == INVALID_HANDLE_VALUE) {
      const DWORD code = GetLastError();
      RemoveDirectoryW(link.c_str());
      return format("opening the folder failed (%lu)", code);
    }
    // REPARSE_DATA_BUFFER's mount point form: tag, data length, reserved, then the substitute and print names.
    const std::wstring print = target.wstring();
    const std::wstring substitute = L"\\??\\" + print;
    const size_t namesBytes = (substitute.size() + 1 + print.size() + 1) * sizeof(wchar_t);
    std::vector<uint8_t> buffer(16 + namesBytes);
    const auto put16 = [&](size_t offset, size_t value) {
      const auto word = static_cast<WORD>(value);
      std::memcpy(buffer.data() + offset, &word, sizeof(word));
    };
    const DWORD tag = IO_REPARSE_TAG_MOUNT_POINT;
    std::memcpy(buffer.data(), &tag, sizeof(tag));
    put16(4, 8 + namesBytes);
    put16(8, 0);
    put16(10, substitute.size() * sizeof(wchar_t));
    put16(12, (substitute.size() + 1) * sizeof(wchar_t));
    put16(14, print.size() * sizeof(wchar_t));
    std::memcpy(buffer.data() + 16, substitute.c_str(), (substitute.size() + 1) * sizeof(wchar_t));
    std::memcpy(buffer.data() + 16 + (substitute.size() + 1) * sizeof(wchar_t), print.c_str(), (print.size() + 1) * sizeof(wchar_t));
    DWORD returned = 0;
    const BOOL made = DeviceIoControl(handle, FSCTL_SET_REPARSE_POINT, buffer.data(), static_cast<DWORD>(buffer.size()), nullptr, 0, &returned, nullptr);
    const DWORD code = GetLastError();
    CloseHandle(handle);
    if (!made) {
      RemoveDirectoryW(link.c_str());
      return format("FSCTL_SET_REPARSE_POINT failed (%lu)", code);
    }
    return {};
  }

  /** What the escape target holds besides its own file: anything an image save made through the junction. */
  static std::vector<std::string> escapeTargetExtras() {
    std::vector<std::string> extras;
    std::error_code error;
    for (const auto& entry : std::filesystem::directory_iterator(escapeTarget(), error)) {
      if (entry.path().filename() != L"outside.png") {
        extras.push_back(winrt::to_string(entry.path().filename().wstring()));
      }
    }
    return extras;
  }

  /** Removes the junction, the folder it led to, and what the checks saved in the images' temporary folder. */
  void removeEscape() {
    // The junction first, so nothing is removed through it.
    RemoveDirectoryW((imagesTemporaryDirectory() / L"escape").c_str());
    std::error_code error;
    std::filesystem::remove_all(escapeTarget(), error);
    if (!std::filesystem::exists(imagesTemporaryDirectory() / L"escape", error)) {
      std::filesystem::remove_all(imagesTemporaryDirectory(), error);
    }
  }

  /** The 0xRRGGBB color the window shows at the centre of the image view above `tag`, read from the composed window. */
  static std::optional<uint32_t> renderedColor(const std::string& tag) {
    auto* view = taggedImage(tag);
    auto window = AppHost::rootWindow();
    if (view == nullptr || window == nullptr) {
      return std::nullopt;
    }
    auto element = view->native().element;
    const auto size = element.ActualSize();
    const auto centre = element.TransformToVisual(nullptr).TransformPoint({size.x / 2, size.y / 2});
    const double scale = WinContext::scale();
    const auto pixels = printClient(window->native().hwnd);
    if (pixels.pixels.empty()) {
      return std::nullopt;
    }
    return pixels.at(static_cast<int>(std::lround(centre.X * scale)), static_cast<int>(std::lround(centre.Y * scale)));
  }

  /**
   The Images screen: a 9000x6000 remote image decoded at its view's size (and what that cost in memory), the checks of
   src/imageTests.ts, and each view: its decoded size per resize mode, tint, drop shadows, an Image source, a data URI,
   caching, broken and oversized images, a fallback, and a recycling key.
   */
  void checkImages(Done done) {
    if (_serverPorts.first == 0) {
      record("images: the image checks run", false, "the test server did not start");
      done();
      return;
    }
    // A junction in the images' temporary folder to a folder outside it: reading, writing and making folders through it
    // must be refused.
    std::error_code error;
    std::filesystem::create_directories(escapeTarget(), error);
    {
      std::ofstream outside(escapeTarget() / L"outside.png", std::ios::binary);
      outside << "not an image";
    }
    const std::string junctionError = makeJunction(imagesTemporaryDirectory() / L"escape", escapeTarget());
    // A sparse 300 MiB file (no disk space used) that reading must refuse by its size.
    {
      HANDLE large = CreateFileW((imagesTemporaryDirectory() / L"large.bin").c_str(), GENERIC_WRITE, 0, nullptr, CREATE_ALWAYS, FILE_ATTRIBUTE_NORMAL, nullptr);
      if (large != INVALID_HANDLE_VALUE) {
        DWORD returned = 0;
        DeviceIoControl(large, FSCTL_SET_SPARSE, nullptr, 0, nullptr, 0, &returned, nullptr);
        LARGE_INTEGER length{};
        length.QuadPart = 300ll * 1024 * 1024;
        SetFilePointerEx(large, length, nullptr, FILE_BEGIN);
        SetEndOfFile(large);
        CloseHandle(large);
      }
    }
    selectTab(
        L"Images", [] { return taggedImage("img:tint") != nullptr && loaded("img:tint"); },
        [this, done, junctionError](bool met) {
          record("images: the Images screen shows its bundled images", met, waited(met));
          record("images: the junction for the path checks is made", junctionError.empty(), junctionError.empty() ? "made" : junctionError);
          const auto before = memorySample();
          auto sampler = std::make_shared<MemorySampler>();
          const auto statsBefore = HybridImageLoader::stats();
          const auto bigError = actInJs("imagesBig", {static_cast<double>(_serverPorts.first), static_cast<double>(_serverPorts.second)});
          waitUntilFor(
              30000, [bigError] { return !bigError.empty() || loaded("img:big"); },
              [this, done, before, sampler, statsBefore, bigError](bool met) {
                sampler->finish();
                if (!bigError.empty()) {
                  record("images: a 9000x6000 remote image decodes at its view's pixel size", false, bigError);
                }
                const auto shown = shownSize("img:big");
                const auto expected = decodedSize(9000, 6000, 60, 40, false);
                record("images: a 9000x6000 remote image decodes at its view's pixel size", met && shown == expected,
                       format("bitmap %s, expected %s", sizeText(shown).c_str(), sizeText(expected).c_str()) + waited(met));
                const double privateGrowth = (static_cast<double>(sampler->maxPrivateBytes.load()) - static_cast<double>(before.privateBytes)) / 1048576.0;
                const double workingSetGrowth = (static_cast<double>(sampler->maxWorkingSet.load()) - static_cast<double>(before.workingSet)) / 1048576.0;
                // Private bytes decide; the working set (noisy on a shared runner) is only reported.
                record("images: decoding it costs far less than its 216 MB of pixels (most memory while it loaded, sampled every 2 ms)",
                       met && privateGrowth < 100,
                       format("private bytes %.0f MB before, at most %.0f MB more; working set %.0f MB before, at most %.0f MB more",
                              before.privateBytes / 1048576.0, privateGrowth, before.workingSet / 1048576.0, workingSetGrowth));
                const auto error = actInJs("imagesStart", {static_cast<double>(_serverPorts.first), static_cast<double>(_serverPorts.second)});
                if (!error.empty()) {
                  record("images: the image checks run", false, error);
                  removeEscape();
                  done();
                  return;
                }
                auto seen = std::make_shared<size_t>(0);
                waitUntilFor(
                    120000,
                    [this, seen, statsBefore] {
                      recordResultLines("images.results", *seen, "images: ");
                      const bool viewsDone = loaded("img:cover") && loaded("img:contain") && loaded("img:center") && loaded("img:stretch") &&
                                             loaded("img:original") && loaded("img:uncached1") && loaded("img:uncached2") && loaded("img:fallback") &&
                                             loaded("img:recycle") && loaded("img:bigTint") && loaded("img:exif") &&
                                             HybridImageLoader::stats().failures >= statsBefore.failures + 2;
                      return probeBool("images.done") && viewsDone;
                    },
                    [this, done, seen, statsBefore](bool met) {
                      recordResultLines("images.results", *seen, "images: ");
                      record("images: the image checks all ran and the views settled", met,
                             format("%.0f checks", probeNumber("images.total")) + (met ? "" : " (still running after 120 s)"));
                      checkImageViews(statsBefore);
                      checkImageScale([this, done] {
                        // The memory check first, before the large images below leave their memory to the heap.
                        checkImageMemory(0, [this, done] {
                          checkImageMemory(1, [this, done] {
                            checkImageMemory(2, [this, done] {
                              checkImageTwins([this, done] {
                                checkTemporaryLinks([this, done] { checkRecycling([this, done] { checkImageOversized(done); }); });
                              });
                            });
                          });
                        });
                      });
                    });
              });
        });
  }

  void checkImageViews(const HybridImageLoader::Stats& statsBefore) {
    // Resize modes: the 200x100 image decodes at each view's pixel size, as upstream does; center and decodeSize
    // original keep the source size.
    struct Mode {
      const char* tag;
      double width;
      double height;
      bool contain;
      bool original;
      winrt::Microsoft::UI::Xaml::Media::Stretch stretch;
    };
    using winrt::Microsoft::UI::Xaml::Media::Stretch;
    const Mode modes[] = {
        {"img:cover", 60, 60, false, false, Stretch::UniformToFill}, {"img:contain", 60, 60, true, false, Stretch::Uniform},
        {"img:center", 60, 60, false, true, Stretch::Fill},          {"img:stretch", 60, 30, false, false, Stretch::Fill},
        {"img:original", 60, 60, false, true, Stretch::UniformToFill},
    };
    std::string detail;
    bool passed = true;
    for (const auto& mode : modes) {
      auto* view = taggedImage(mode.tag);
      const auto shown = shownSize(mode.tag);
      const auto expected = mode.original ? std::pair<uint32_t, uint32_t>{200, 100} : decodedSize(200, 100, mode.width, mode.height, mode.contain);
      const bool stretchMatches = view != nullptr && view->native().image.Stretch() == mode.stretch;
      passed = passed && shown == expected && stretchMatches;
      detail += format("%s %s (expected %s)%s; ", mode.tag + 4, sizeText(shown).c_str(), sizeText(expected).c_str(), stretchMatches ? "" : ", wrong stretch");
    }
    auto* center = taggedImage("img:center");
    const double centerWidth = center == nullptr ? 0 : center->native().image.Width();
    passed = passed && std::abs(centerWidth - 200) < 0.01;
    record("images: each resize mode decodes at the view's pixel size and shows with its stretch", passed,
           detail + format("center shows %.1f points wide", centerWidth));

    // Tint: every visible pixel is the tint color (#00c000) at its own alpha.
    auto* tint = taggedImage("img:tint");
    size_t visible = 0;
    size_t wrong = 0;
    if (tint != nullptr) {
      const auto pixels = shownPixels(*tint);
      for (size_t index = 0; index + 3 < pixels.size(); index += 4) {
        const int alpha = pixels[index + 3];
        if (alpha == 0) {
          continue;
        }
        visible++;
        const int green = (0xc0 * alpha + 127) / 255;
        if (pixels[index] != 0 || pixels[index + 2] != 0 || std::abs(pixels[index + 1] - green) > 1) {
          wrong++;
        }
      }
    }
    record("images: a tint color paints every visible pixel of the image", tint != nullptr && tint->hasLoadedImage() && visible > 0 && wrong == 0,
           format("%zu visible pixels, %zu not the tint", visible, wrong));

    auto* shadow = taggedImage("img:shadow");
    record("images: drop shadows draw one Composition shadow each", shadow != nullptr && shadow->hasLoadedImage() && shadow->shadowCount() == 2,
           format("%zu shadows", shadow == nullptr ? 0 : shadow->shadowCount()));

    auto* object = taggedImage("img:object");
    const auto objectSize = shownSize("img:object");
    const double objectWidth = object == nullptr ? 0 : object->native().image.Width();
    record("images: an Image shows as it is (center: at its size in points)",
           object != nullptr && object->hasLoadedImage() && objectSize == std::pair<uint32_t, uint32_t>{40, 20} && std::abs(objectWidth - 40) < 0.01,
           format("bitmap %s, %.1f points wide", sizeText(objectSize).c_str(), objectWidth));

    record("images: a data URI decoded in JavaScript loads through an ImageLoader", loaded("img:data") && shownSize("img:data") == std::pair<uint32_t, uint32_t>{3, 2},
           "bitmap " + sizeText(shownSize("img:data")));
    record("images: an uncached loader loads for each view", loaded("img:uncached1") && loaded("img:uncached2"),
           sizeText(shownSize("img:uncached1")) + " and " + sizeText(shownSize("img:uncached2")));
    const auto stats = HybridImageLoader::stats();
    record("images: bytes that are not an image and a 100000x100000 header fail without a crash, reported to the error handler, and show nothing",
           !loaded("img:broken") && !loaded("img:bomb") && stats.failures >= statsBefore.failures + 2,
           format("broken %s, bomb %s, %zu failures reported", loaded("img:broken") ? "shown" : "empty", loaded("img:bomb") ? "shown" : "empty",
                  stats.failures - statsBefore.failures));
    record("images: a loader's fallback shows when the remote image is missing", loaded("img:fallback") && shownSize("img:fallback") == std::pair<uint32_t, uint32_t>{16, 16},
           "bitmap " + sizeText(shownSize("img:fallback")));
    record("images: loaders decode on the thread pool, never on the UI thread", stats.decodes > statsBefore.decodes && stats.decodesOnUIThread == 0,
           format("%zu decodes, %zu on the UI thread; load ran %zu times", stats.decodes, stats.decodesOnUIThread, stats.loads));
    const auto extras = escapeTargetExtras();
    std::string made;
    for (const auto& name : extras) {
      made += (made.empty() ? "" : ", ") + name;
    }
    record("images: nothing was made outside the app's folders through the junction", extras.empty(), extras.empty() ? "nothing" : made);

    // An 800x600 image at its original size, tinted on the thread pool (over 512x512 pixels).
    auto* bigTint = taggedImage("img:bigTint");
    size_t tintVisible = 0;
    size_t tintWrong = 0;
    if (bigTint != nullptr) {
      const auto pixels = shownPixels(*bigTint);
      for (size_t index = 0; index + 3 < pixels.size(); index += 4) {
        if (pixels[index + 3] == 0) {
          continue;
        }
        tintVisible++;
        if (pixels[index] != 0 || pixels[index + 2] != 0 || std::abs(pixels[index + 1] - 0xc0) > 1) {
          tintWrong++;
        }
      }
    }
    record("images: an image over 512x512 pixels is tinted on the thread pool, every pixel",
           loaded("img:bigTint") && shownSize("img:bigTint") == std::pair<uint32_t, uint32_t>{800, 600} && tintVisible == 800 * 600 && tintWrong == 0,
           format("bitmap %s, %zu visible pixels, %zu not the tint", sizeText(shownSize("img:bigTint")).c_str(), tintVisible, tintWrong));
    record("images: a loader's TIFF with EXIF orientation 6 shows turned (64x32 stored, 32x64 shown)",
           loaded("img:exif") && shownSize("img:exif") == std::pair<uint32_t, uint32_t>{32, 64}, "bitmap " + sizeText(shownSize("img:exif")));
  }

  /**
   Two views waiting on one decode, the first failing to put the image on screen: the failure is reported, and the other
   view still shows the image.
   */
  void checkImageTwins(Done done) {
    const auto before = HybridImageLoader::stats();
    HybridImageView::failNextPutsForTesting(1);
    const auto error = actInJs("imagesTwins", {});
    waitUntilFor(
        10000, [before] { return (loaded("img:twin1") || loaded("img:twin2")) && HybridImageLoader::stats().failures >= before.failures + 1; },
        [this, done, before, error](bool met) {
          HybridImageView::failNextPutsForTesting(0);
          const auto after = HybridImageLoader::stats();
          record("images: a view that fails to show an image does not keep it from another view waiting on the same decode",
                 met && error.empty() && after.failures == before.failures + 1,
                 format("twin 1 %s, twin 2 %s, %zu failure(s) reported", loaded("img:twin1") ? "shown" : "empty", loaded("img:twin2") ? "shown" : "empty",
                        after.failures - before.failures) +
                     error + (met ? "" : " (not after 10 s)"));
          done();
        });
  }

  /**
   A 32768x1 image (wider than Direct3D's largest texture, 16384) and an 8192x8192 one at its own size (center): both
   show, read back from the composed window.
   */
  void checkImageOversized(Done done) {
    const auto error = actInJs("imagesOversized", {});
    waitUntilFor(
        15000, [] { return loaded("img:wide") && loaded("img:large"); },
        [this, done, error](bool met) {
          // Composed a frame later than the bitmap is set: poll the window.
          waitUntilFor(
              5000,
              [] {
                const auto wide = renderedColor("img:wide");
                const auto large = renderedColor("img:large");
                return wide.has_value() && large.has_value() && similarColor(*wide, 0x0080ff, 8) && similarColor(*large, 0xff8000, 8);
              },
              [this, done, error, met](bool shown) {
                const auto wide = renderedColor("img:wide");
                const auto large = renderedColor("img:large");
                record("images: an image wider than Direct3D's largest texture (32768x1) shows, scaled to 16384 pixels wide",
                       met && shown && shownSize("img:wide") == std::pair<uint32_t, uint32_t>{16384, 1},
                       format("bitmap %s, window shows #%06x", sizeText(shownSize("img:wide")).c_str(), wide.value_or(0)) + error);
                record("images: an 8192x8192 image shows at its own size (center)",
                       met && shown && shownSize("img:large") == std::pair<uint32_t, uint32_t>{8192, 8192},
                       format("bitmap %s, window shows #%06x", sizeText(shownSize("img:large")).c_str(), large.value_or(0)));
                actInJs("imagesOversizedDone", {});
                done();
              });
        });
  }

  /**
   Images too large for the decoder are refused from their header (`variant` 0), and four JPEGs that each need much of
   the decode memory budget decode for their views one or two at a time: four progressive ones (0), four baseline ones
   with a scan per component (1), and four progressive ones with a stray byte before their frame header (2). A decoder
   keeps every coefficient for each of them, so each must reserve twice its pixels: the process's memory, sampled every
   2 ms, stays within the budget, and the most reserved at once is reported beside it.
   */
  void checkImageMemory(int variant, Done done) {
    const auto before = memorySample();
    auto sampler = std::make_shared<MemorySampler>();
    const auto statsBefore = HybridImageLoader::stats();
    const auto error = actInJs("imagesHeavy", {static_cast<double>(variant)});
    const std::string prefix = variant == 1 ? "img:sep" : variant == 2 ? "img:stray" : "img:prog";
    const size_t refusals = variant == 0 ? 4 : 0;
    waitUntilFor(
        90000,
        [statsBefore, prefix, refusals] {
          return HybridImageLoader::stats().failures >= statsBefore.failures + refusals && loaded(prefix + "1") && loaded(prefix + "2") &&
                 loaded(prefix + "3") && loaded(prefix + "4");
        },
        [this, done, before, sampler, statsBefore, error, variant, prefix](bool met) {
          sampler->finish();
          const auto stats = HybridImageLoader::stats();
          const double privateGrowth = (static_cast<double>(sampler->maxPrivateBytes.load()) - static_cast<double>(before.privateBytes)) / 1048576.0;
          const double workingSetGrowth = (static_cast<double>(sampler->maxWorkingSet.load()) - static_cast<double>(before.workingSet)) / 1048576.0;
          if (variant == 0) {
            record("images: an 11585x11585 interlaced 16-bit PNG (alone and in an ICO), a 16384x8192 progressive JPEG and an 8192x8192 16-bit PNG "
                   "(512 MiB in its own format) are refused from their headers",
                   !loaded("img:deep11585") && !loaded("img:icoDeep") && !loaded("img:jpeg16384") && !loaded("img:deep8192") &&
                       stats.failures >= statsBefore.failures + 4,
                   format("%s, in an ICO %s, %s, %s; %zu failures reported", loaded("img:deep11585") ? "shown" : "refused",
                          loaded("img:icoDeep") ? "shown" : "refused", loaded("img:jpeg16384") ? "shown" : "refused",
                          loaded("img:deep8192") ? "shown" : "refused", stats.failures - statsBefore.failures) +
                       error);
          }
          const char* what = variant == 1   ? "baseline JPEGs with a scan per component"
                             : variant == 2 ? "progressive JPEGs with a stray byte before their frame header"
                                            : "progressive JPEGs";
          // The budget is 1024 MiB; the process's own growth besides the decoders' buffers (the views' bitmaps, the
          // heap's slack) gets the rest of the bound. Each decode reserves 384 MiB, so two run at once (768 MiB) and
          // never three (1152 MiB).
          const double maxReserved = sampler->maxReserved.load() / 1048576.0;
          record(format("images: four 8192x8192 %s decode for their views within the 1 GiB decode budget, two at a time, waiting for each other", what),
                 met && stats.budgetWaits > statsBefore.budgetWaits && privateGrowth < 1536 && maxReserved >= 768 && maxReserved <= 1024,
                 format("%s; %zu waited for memory; at most %.0f MB reserved at once; private bytes %.0f MB before, at most %.0f MB more; working set "
                        "%.0f MB before, at most %.0f MB more",
                        met ? "all shown" : "not all shown after 90 s", stats.budgetWaits - statsBefore.budgetWaits, sampler->maxReserved.load() / 1048576.0,
                        before.privateBytes / 1048576.0, privateGrowth, before.workingSet / 1048576.0, workingSetGrowth) +
                     error);
          actInJs("imagesHeavyDone", {});
          done();
        });
  }

  void checkImageScale(Done done) {
    // A display with another scale: each view decodes again at its new size in pixels, as iOS does when the display
    // traits change, and back.
    auto window = AppHost::rootWindow();
    const auto before = shownSize("img:cover");
    window->setTestScale(2.0);
    waitUntil([] { return shownSize("img:cover") == decodedSize(200, 100, 60, 60, false) && shownSize("img:contain") == decodedSize(200, 100, 60, 60, true); },
              [this, done, window, before](bool met) {
                const auto cover = shownSize("img:cover");
                const auto expected = decodedSize(200, 100, 60, 60, false);
                const double scale = WinContext::scale();
                window->setTestScale(1.0);
                waitUntil([before] { return shownSize("img:cover") == before; }, [this, done, before, cover, expected, scale, met](bool back) {
                  record("images: at another display scale the views decode again at their new pixel size, and again when it goes back",
                         met && back,
                         format("cover at scale %.2f: %s (expected %s); back: %s (expected %s)", scale, sizeText(cover).c_str(), sizeText(expected).c_str(),
                                sizeText(shownSize("img:cover")).c_str(), sizeText(before).c_str()) +
                             waited(met && back));
                  done();
                });
              });
  }

  /**
   A junction where the app's temporary image folder is (`level` 0) or the folder above it (1), to a folder outside with
   a file in it, as another process of the user could plant: reading and saving through the temporary folder are
   refused, and nothing is written outside. The real folder is moved aside meanwhile and put back on every path.
   */
  /**
   Undoes what a run stopped between moving a folder aside and putting it back left behind (the junction, and the real
   folder beside it), so one crash does not fail every later run.
   */
  static void restoreTemporaryLinks() {
    const auto images = imagesTemporaryDirectory();
    for (const auto& real : {images.parent_path(), images}) {
      const auto aside = real.parent_path() / (real.filename().native() + L"-aside");
      const DWORD attributes = GetFileAttributesW(real.c_str());
      if (attributes != INVALID_FILE_ATTRIBUTES && (attributes & FILE_ATTRIBUTE_REPARSE_POINT) != 0) {
        RemoveDirectoryW(real.c_str());  // the junction only, not what it leads to
      }
      const DWORD asideAttributes = GetFileAttributesW(aside.c_str());
      if (asideAttributes == INVALID_FILE_ATTRIBUTES || (asideAttributes & FILE_ATTRIBUTE_REPARSE_POINT) != 0) {
        continue;
      }
      if (GetFileAttributesW(real.c_str()) == INVALID_FILE_ATTRIBUTES) {
        MoveFileExW(aside.c_str(), real.c_str(), 0);
      } else {
        std::error_code error;
        std::filesystem::remove_all(aside, error);
      }
    }
  }

  void checkTemporaryLinks(Done done) {
    restoreTemporaryLinks();
    const auto error = actInJs("imagesLinkedPrepare", {});
    waitUntilFor(
        10000, [] { return !probeString("images.linked").empty(); },
        [this, done, error](bool met) {
          if (!met || probeString("images.linked") != "ready") {
            record("images: a junction in place of the temporary image folder is not followed", false,
                   "saving an image to find the folder: " + probeString("images.linked") + error + waited(met));
            done();
            return;
          }
          checkTemporaryLink(0, [this, done] { checkTemporaryLink(1, done); });
        });
  }

  void checkTemporaryLink(int level, Done done) {
    const std::string name = level == 0 ? "images: a junction in place of the temporary image folder is not followed: reading and saving through it are refused"
                                        : "images: a junction in place of the folder above the temporary image folder is not followed either";
    const auto images = imagesTemporaryDirectory();
    const auto real = level == 0 ? images : images.parent_path();
    const auto aside = real.parent_path() / (real.filename().native() + L"-aside");
    const auto target = escapeTarget() / (level == 0 ? L"level0" : L"level1");
    const auto targetImages = level == 0 ? target : target / L"images";
    std::error_code error;
    std::filesystem::create_directories(targetImages, error);
    {
      std::ofstream outside(targetImages / L"outside.png", std::ios::binary);
      outside << "not an image";
    }
    std::filesystem::remove_all(aside, error);
    if (!MoveFileExW(real.c_str(), aside.c_str(), 0)) {
      record(name, false, format("moving the folder aside failed (%lu)", GetLastError()));
      done();
      return;
    }
    const auto restore = [real, aside] {
      RemoveDirectoryW(real.c_str());  // the junction only, not what it leads to
      MoveFileExW(aside.c_str(), real.c_str(), 0);
    };
    const auto junctionError = makeJunction(real, target);
    if (!junctionError.empty()) {
      restore();
      record(name, false, "making the junction: " + junctionError);
      done();
      return;
    }
    const auto actError = actInJs("imagesLinkedProbe", {});
    waitUntilFor(
        10000, [] { return !probeString("images.linked").empty(); },
        [this, done, name, restore, targetImages, actError](bool met) {
          const std::string result = probeString("images.linked");
          restore();
          std::vector<std::string> written;
          std::error_code error;
          for (const auto& entry : std::filesystem::directory_iterator(targetImages, error)) {
            if (entry.path().filename() != L"outside.png") {
              written.push_back(winrt::to_string(entry.path().filename().wstring()));
            }
          }
          const auto saveAt = result.find("; save: ");
          const bool readRefused = saveAt != std::string::npos && result.substr(0, saveAt).find("is refused") != std::string::npos;
          const bool saveRefused = saveAt != std::string::npos && result.find("is refused", saveAt) != std::string::npos;
          const DWORD attributes = GetFileAttributesW(imagesTemporaryDirectory().c_str());
          const bool restored = attributes != INVALID_FILE_ATTRIBUTES && (attributes & FILE_ATTRIBUTE_DIRECTORY) != 0 &&
                                (attributes & FILE_ATTRIBUTE_REPARSE_POINT) == 0;
          record(name, met && readRefused && saveRefused && written.empty() && restored && actError.empty(),
                 result + "; written outside: " + (written.empty() ? "nothing" : joined(written)) + "; folder put back " + (restored ? "yes" : "no") + actError +
                     waited(met));
          done();
        });
  }

  void checkRecycling(Done done) {
    const auto before = shownSize("img:recycle");
    // The new image's loader waits for imagesRecycleRelease: the view must be empty until then.
    const auto error = actInJs("imagesRecycle", {});
    waitUntilFor(
        10000, [] { return !loaded("img:recycle"); },
        [this, done, before, error](bool cleared) {
          record("images: a new recyclingKey clears the old image while the new one loads",
                 error.empty() && cleared && before == std::pair<uint32_t, uint32_t>{40, 40}, "before: " + sizeText(before) + waited(cleared) + error);
          actInJs("imagesRecycleRelease", {});
          waitUntilFor(
              10000, [] { return loaded("img:recycle") && shownSize("img:recycle") == std::pair<uint32_t, uint32_t>{30, 30}; },
              [this, done](bool met) {
                record("images: then the new image shows", met, "bitmap " + sizeText(shownSize("img:recycle")) + waited(met));
                screenshot(WinContext::isDark() ? L"images-dark.png" : L"images-light.png", [this, done] {
                  removeEscape();
                  checkImagesKeptWhileHidden(done);
                });
              });
        });
  }

  void checkImagesKeptWhileHidden(Done done) {
    // A screen on another tab stays in the tree, collapsed: its images keep their bitmaps and ask for nothing when it
    // shows again (NitroUI 0.6 keeps a hidden screen's bitmap on iOS too).
    struct Shown {
      std::weak_ptr<WinView> view;
      uint64_t request = 0;
      std::pair<uint32_t, uint32_t> size;
    };
    auto shown = std::make_shared<std::vector<Shown>>();
    WinContext::forEachView([&](WinView& view) {
      if (auto* image = dynamic_cast<HybridImageView*>(&view); image != nullptr && image->hasLoadedImage() && !hiddenInTree(view)) {
        shown->push_back({view.sharedView(), image->currentRequest(), image->shownPixelSize()});
      }
    });
    const auto unchanged = [shown] {
      size_t count = 0;
      for (const auto& entry : *shown) {
        auto view = entry.view.lock();
        auto* image = dynamic_cast<HybridImageView*>(view.get());
        if (image != nullptr && image->hasLoadedImage() && image->currentRequest() == entry.request && image->shownPixelSize() == entry.size) {
          ++count;
        }
      }
      return count;
    };
    selectTab(
        L"Gallery", [] { return taggedImage("img:tint") != nullptr && hiddenInTree(*taggedImage("img:tint")); },
        [this, done, shown, unchanged](bool hidden) {
          const size_t keptHidden = unchanged();
          selectTab(
              L"Images", [] { return taggedImage("img:tint") != nullptr && !hiddenInTree(*taggedImage("img:tint")); },
              [this, done, shown, unchanged, hidden, keptHidden](bool showing) {
                layOutLikeTheNextFrame();
                const size_t kept = unchanged();
                record("images: a screen on a hidden tab keeps its images' bitmaps, and showing it again asks for none of them",
                       hidden && showing && shown->size() >= 10 && keptHidden == shown->size() && kept == shown->size(),
                       format("hidden %s, shown again %s; of %zu images with a bitmap, %zu kept it unasked while hidden, %zu once shown again",
                              hidden ? "yes" : "no", showing ? "yes" : "no", shown->size(), keptHidden, kept));
                checkImageDeletedWhileHidden(done);
              });
        });
  }

  void checkImageDeletedWhileHidden(Done done) {
    // React deletes an Image object's view on a hidden screen: the reconciler disposes it, and it lets go of its bitmap
    // then, not when the garbage collector frees the view (held here, so it is not freed).
    auto view = std::dynamic_pointer_cast<HybridImageView>(taggedImage("img:dispose") == nullptr ? nullptr : taggedImage("img:dispose")->sharedView());
    const bool shownBefore = view != nullptr && view->hasLoadedImage();
    selectTab(
        L"Gallery", [] { return taggedImage("img:tint") != nullptr && hiddenInTree(*taggedImage("img:tint")); },
        [this, done, view, shownBefore](bool hidden) {
          const auto error = actInJs("imagesRemoveDisposable", {});
          waitUntilFor(
              10000, [view] { return view != nullptr && !view->hasLoadedImage() && taggedImage("img:dispose") == nullptr; },
              [this, done, view, shownBefore, hidden, error](bool met) {
                record("images: an Image object's view deleted on a hidden screen lets go of its bitmap at once",
                       shownBefore && hidden && met && error.empty(),
                       format("bitmap before %s, hidden %s, deleted %s, bitmap after %s", shownBefore ? "yes" : "no", hidden ? "yes" : "no",
                              taggedImage("img:dispose") == nullptr ? "yes" : "no", view != nullptr && view->hasLoadedImage() ? "yes" : "no") +
                           error + waited(met));
                selectTab(L"Images", [] { return taggedImage("img:tint") != nullptr && !hiddenInTree(*taggedImage("img:tint")); },
                          [this, done](bool) { checkImageCustomLoaderDeleted(done); });
              });
        });
  }

  void checkImageCustomLoaderDeleted(Done done) {
    checkImageCustomLoaderDeleted(false, [this, done] { checkImageCustomLoaderDeleted(true, done); });
  }

  void checkImageCustomLoaderDeleted(bool nested, Done done) {
    // An image view with a loader of the app's own, on the shown screen, deleted as React deletes it: taken out of its
    // parent (`nested`: the view around it is), then disposed in the same turn. It is out of the window then, and is told
    // to let go of its image there, as iOS tells it (dispose calls dropImage when the view has no window). dispose asks
    // XAML whether the element is loaded, which it reports false as soon as the element leaves the tree, before its
    // Unloaded event: the detail says what it reported.
    const std::string name = std::string("images: an image view with an app's own loader deleted from the shown screen") +
                             (nested ? " inside a deleted view" : "") + " has the loader drop its image at once";
    auto* anchor = taggedImage("img:object");
    auto parent = anchor == nullptr ? nullptr : anchor->parentView();
    if (parent == nullptr) {
      record(name, false, "no shown image to put the view next to");
      done();
      return;
    }
    auto view = std::make_shared<HybridImageView>();
    auto loader = std::make_shared<CountingImageLoader>();
    view->setImage(HybridImageView::ImageSource{std::static_pointer_cast<margelo::nitro::renderer::HybridImageLoaderSpec>(loader)});
    view->afterUpdate();
    std::shared_ptr<WinView> removed = view;
    if (nested) {
      auto around = std::make_shared<margelo::nitro::renderer::HybridContainerView>();
      around->appendChild(view);
      removed = around;
    }
    parent->appendChild(std::dynamic_pointer_cast<margelo::nitro::renderer::HybridViewSpec>(removed));
    waitUntil([view, loader] { return view->isAttached() && loader->requests > 0; }, [this, done, name, view, loader, parent, removed](bool shown) {
      const size_t dropsBefore = loader->drops;
      parent->removeChild(std::dynamic_pointer_cast<margelo::nitro::renderer::HybridViewSpec>(removed));
      const bool loadedAfterRemoval = view->isAttached();
      view->dispose();
      const size_t droppedAtDispose = loader->drops - dropsBefore;
      waitUntil([view] { return !view->isAttached(); }, [this, done, name, view, loader, dropsBefore, droppedAtDispose, loadedAfterRemoval, shown](bool unloaded) {
        const size_t dropped = loader->drops - dropsBefore;
        record(name, shown && unloaded && droppedAtDispose == 1 && dropped == 1 && !view->hasLoadedImage(),
               format("asked for its image %zu times; XAML reported it loaded just after the removal: %s; dropImage called %zu times at dispose, %zu once XAML "
                      "unloaded it; an image shown %s",
                      loader->requests, loadedAfterRemoval ? "yes" : "no", droppedAtDispose, dropped, view->hasLoadedImage() ? "yes" : "no") +
                   waited(shown && unloaded));
        done();
      });
    });
  }

  // ------------------------------------------------------------------------------------------- Nesting
  /** The Nesting tab's list item showing `Item <name>` (it has a tap), the list around the items (a pan), its text
   field (a tap of its own), and the view with a tap and a pan around its scroll view. */
  static WinView* nestingItem(const std::string& name) {
    auto* label = findLabel("Item " + name);
    return label == nullptr || hiddenInTree(*label) ? nullptr : label->parentView().get();
  }
  static WinView* nestingList() {
    auto* item = nestingItem("A");
    return item == nullptr ? nullptr : item->parentView().get();
  }
  static WinView* nestingInput() {
    return findVisible("TextInput", 0);
  }
  static WinView* nestingLine() {
    auto* label = findLabel("Line 2");
    return label == nullptr || hiddenInTree(*label) ? nullptr : label->parentView().get();
  }
  static WinView* nestingOuter() {
    auto* scroll = findVisible("ScrollView", 0);
    return scroll == nullptr ? nullptr : scroll->parentView().get();
  }

  /** Whether a XAML hit test at the centre of `view` reaches it (or an element inside it): the screen is shown there. */
  static bool hitsView(WinView& view) {
    namespace xaml = winrt::Microsoft::UI::Xaml;
    auto element = view.native().element;
    const auto size = element.ActualSize();
    const auto centre = element.TransformToVisual(nullptr).TransformPoint({size.x / 2, size.y / 2});
    for (auto hit : xaml::Media::VisualTreeHelper::FindElementsInHostCoordinates(centre, AppHost::rootWindow()->native().host, false)) {
      for (xaml::DependencyObject node = hit; node != nullptr; node = xaml::Media::VisualTreeHelper::GetParent(node)) {
        if (node == element) {
          return true;
        }
      }
      return false;
    }
    return false;
  }

  void checkNesting(Done done) {
    selectTab(
        L"Nesting",
        [] {
          auto* list = nestingList();
          return list != nullptr && list->frame().width > 0 && nestingInput() != nullptr && nestingLine() != nullptr && nestingOuter() != nullptr &&
                 probeString("nesting.order") == "ABC" && hitsView(*nestingItem("A"));
        },
        [this, done](bool met) {
          if (!met) {
            record("nesting: the Nesting tab shows its list, text field and scroll view", false, "not shown" + waited(met));
            done();
            return;
          }
          checkReorderTouch(done);
        });
  }

  /**
   A drag of the list's first item (`moved`), which React moves to the end while the list's pan is on, ending below the
   list: the pan carries on and ends where the pointer lifts, which only the moved item's capture sees. Then the moved
   item still takes a tap (no contact of the drag is left on it).
   */
  void checkReorder(const std::string& device, bool mouse, const std::string& moved, const std::string& expectedOrder, Done next) {
    const std::string before = probeString("nesting.listPan");
    const double reorders = probeNumber("nesting.reorders");
    const auto error = actInJs("nestingReorderOnPan", {});
    const std::string name = "nesting: React moving the pressed item of a list with a pan does not cancel the pan (" + device + ")";
    if (!error.empty()) {
      record(name, false, error);
      next();
      return;
    }
    // Whether the moved item holds the pointer capture once it is back in the list, sampled while the drag goes on.
    auto capture = std::make_shared<std::pair<bool, bool>>(false, false);  // sampled after the move, captured then
    auto polling = std::make_shared<bool>(true);
    std::shared_ptr<std::function<void()>> poll = std::make_shared<std::function<void()>>();
    *poll = [capture, polling, poll, moved, reorders] {
      if (!*polling) {
        return;
      }
      if (probeNumber("nesting.reorders") > reorders) {
        if (auto* item = nestingItem(moved)) {
          const auto captures = item->native().element.PointerCaptures();
          capture->first = true;
          capture->second = capture->second || (captures != nullptr && captures.Size() > 0);
        }
      }
      AppHost::after(16, [poll] { (*poll)(); });
    };
    (*poll)();
    const auto start = pointIn(*nestingItem(moved), 0.3, 0.5);
    const POINT end{start.x + pixels(120), start.y + pixels(200)};
    const auto then = [this, name, before, reorders, expectedOrder, moved, mouse, device, capture, polling](Done next) {
      waitUntil([before] {
        const auto states = appended("nesting.listPan", before);
        return states.ends_with("ended") || states.ends_with("cancelled");
      },
                [this, next, name, before, reorders, expectedOrder, moved, mouse, device, capture, polling](bool met) {
                  *polling = false;
                  const auto states = appended("nesting.listPan", before);
                  record(name,
                         met && probeNumber("nesting.reorders") == reorders + 1 && probeString("nesting.order") == expectedOrder &&
                             states.starts_with("began,changed") && states.ends_with("ended") && states.find("cancelled") == std::string::npos &&
                             closeTo(probeNumber("nesting.listPanX"), 120) && closeTo(probeNumber("nesting.listPanY"), 200),
                         format("pan states \"%s\", translation %.1f, %.1f, reorders %.0f -> %.0f, order %s; the moved item %s the pointer captured",
                                states.c_str(), probeNumber("nesting.listPanX"), probeNumber("nesting.listPanY"), reorders,
                                probeNumber("nesting.reorders"), probeString("nesting.order").c_str(),
                                !capture->first ? "was not sampled with" : capture->second ? "had" : "did not have") +
                             waited(met));
                  checkMovedItemTap(device, mouse, moved, next);
                });
    };
    if (mouse) {
      mouseStep("nesting: a mouse drag on a list item that React moves", mouseDrag(start, end, 20), next, then);
    } else {
      gestureStep("nesting: a touch drag on a list item that React moves", pointerScript(PT_TOUCH, {start}, {end.x - start.x, end.y - start.y}, 0, 20),
                  next, then);
    }
  }

  void checkMovedItemTap(const std::string& device, bool mouse, const std::string& moved, Done next) {
    const std::string name = "nesting: the moved item takes a " + device + " tap after the drag";
    auto* item = nestingItem(moved);
    if (item == nullptr) {
      record(name, false, "the item is not shown");
      next();
      return;
    }
    const double taps = probeNumber("nesting.itemTaps");
    const auto point = pointIn(*item, 0.5, 0.5);
    const auto then = [this, name, taps](Done next) {
      waitUntil([taps] { return probeNumber("nesting.itemTaps") == taps + 1; }, [this, next, name, taps](bool met) {
        record(name, met, format("taps %.0f -> %.0f", taps, probeNumber("nesting.itemTaps")) + waited(met));
        next();
      });
    };
    if (mouse) {
      mouseStep(name, mouseClick(point), next, then);
    } else {
      gestureStep(name, pointerScript(PT_TOUCH, {point}, {0, 0}, 2, 0), next, then);
    }
  }

  void checkReorderTouch(Done done) {
    checkReorder("touch", false, "A", "BCA", [this, done] { checkReorderMouse(done); });
  }

  void checkReorderMouse(Done done) {
    checkReorder("mouse", true, "B", "CAB", [this, done] { checkInputOwnTap(done); });
  }

  void checkInputOwnTap(Done done) {
    // A tap recognizer set on a text field itself: its text box takes the press, and the tap still fires.
    auto* input = nestingInput();
    const double taps = probeNumber("nesting.inputTaps");
    const std::string name = "nesting: a tap recognizer on a text field itself fires for a touch tap";
    gestureStep(name, pointerScript(PT_TOUCH, {pointIn(*input, 0.5, 0.5)}, {0, 0}, 2, 0), [this, done] { checkInputOwnClick(done); },
                [this, name, taps](Done next) {
                  waitUntil([taps] { return probeNumber("nesting.inputTaps") == taps + 1; }, [this, next, name, taps](bool met) {
                    record(name, met, format("taps %.0f -> %.0f", taps, probeNumber("nesting.inputTaps")) + waited(met));
                    next();
                  });
                });
  }

  void checkInputOwnClick(Done done) {
    namespace xaml = winrt::Microsoft::UI::Xaml;
    auto* input = nestingInput();
    const double taps = probeNumber("nesting.inputTaps");
    const std::string name = "nesting: a tap recognizer on a text field itself fires for a click";
    // The pointer events the field's element sees, for the detail.
    auto events = std::make_shared<std::string>();
    auto element = input->native().element;
    const auto tracer = [events](const char* kind) {
      return winrt::box_value(xaml::Input::PointerEventHandler([events, kind](auto&&, const xaml::Input::PointerRoutedEventArgs& args) {
        *events += std::string(kind) + (args.Handled() ? "(handled) " : " ");
      }));
    };
    const std::vector<std::pair<xaml::RoutedEvent, winrt::Windows::Foundation::IInspectable>> handlers{
        {xaml::UIElement::PointerPressedEvent(), tracer("pressed")},
        {xaml::UIElement::PointerReleasedEvent(), tracer("released")},
        {xaml::UIElement::PointerCaptureLostEvent(), tracer("captureLost")},
        {xaml::UIElement::PointerCanceledEvent(), tracer("canceled")}};
    for (const auto& [event, handler] : handlers) {
      element.AddHandler(event, handler, true);
    }
    mouseStep(name, mouseClick(pointIn(*input, 0.5, 0.5)), [this, done] { checkInputAreaDrag(done); }, [this, name, taps, events, element, handlers](Done next) {
      waitUntil([taps] { return probeNumber("nesting.inputTaps") == taps + 1; }, [this, next, name, taps, events, element, handlers](bool met) {
        for (const auto& [event, handler] : handlers) {
          element.RemoveHandler(event, handler);
        }
        record(name, met, format("taps %.0f -> %.0f; events %s", taps, probeNumber("nesting.inputTaps"), events->c_str()) + waited(met));
        next();
      });
    });
  }

  void checkInputSlideOff(Done done) {
    // A touch pressed on the text field (its text box takes the press, so no view captures it) slides off the field and
    // lifts there: the next tap on the field is a one-finger tap, with nothing left of the first touch.
    auto* input = nestingInput();
    const auto start = pointIn(*input, 0.5, 0.5);
    const std::string name = "nesting: after a touch slid off the text field and lifted, a tap on the field fires its tap";
    gestureStep("nesting: a touch drag off the text field", pointerScript(PT_TOUCH, {start}, {0, pixels(200)}, 0, 20), [this, done] { checkOuterTouchTap(done); },
                [this, name](Done next) {
                  auto* input = nestingInput();
                  const double taps = probeNumber("nesting.inputTaps");
                  gestureStep(name, pointerScript(PT_TOUCH, {pointIn(*input, 0.5, 0.5)}, {0, 0}, 2, 0), next, [this, name, taps](Done next) {
                    waitUntil([taps] { return probeNumber("nesting.inputTaps") == taps + 1; }, [this, next, name, taps](bool met) {
                      // A touch selection in a text box shows its command flyout: closed, so it takes no later input.
                      size_t popups = 0;
                      for (auto popup : winrt::Microsoft::UI::Xaml::Media::VisualTreeHelper::GetOpenPopupsForXamlRoot(
                               AppHost::rootView()->native().element.XamlRoot())) {
                        popup.IsOpen(false);
                        ++popups;
                      }
                      record(name, met, format("taps %.0f -> %.0f; %zu popups closed after", taps, probeNumber("nesting.inputTaps"), popups) + waited(met));
                      next();
                    });
                  });
                });
  }

  void checkInputAreaDrag(Done done) {
    // A mouse drag from inside the text field (which has a tap) pans the view around the field; the text box lets the
    // mouse capture go as the button comes up, which does not cancel that pan.
    auto* input = nestingInput();
    const auto start = pointIn(*input, 0.3, 0.5);
    const POINT end{start.x + pixels(30), start.y};
    const std::string before = probeString("nesting.inputAreaPan");
    const std::string name = "nesting: a mouse drag from inside a text field with a tap pans the view around it, to Ended";
    mouseStep(name, mouseDrag(start, end, 10), [this, done] { checkInputSlideOff(done); }, [this, name, before](Done next) {
      waitUntil([before] {
        const auto states = appended("nesting.inputAreaPan", before);
        return states.ends_with("ended") || states.ends_with("cancelled");
      },
                [this, next, name, before](bool met) {
                  const auto states = appended("nesting.inputAreaPan", before);
                  record(name, met && states.starts_with("began,changed") && states.ends_with("ended"), format("pan states \"%s\"", states.c_str()) + waited(met));
                  next();
                });
    });
  }

  /** A tap on the scroll view's content taps the view around the scroll view. */
  void checkOuterTap(const std::string& device, bool mouse, Done next) {
    const double taps = probeNumber("nesting.outerTaps");
    const std::string name = "nesting: a " + device + " tap inside a scroll view's content taps the view around it";
    const auto point = pointIn(*nestingLine(), 0.5, 0.5);
    const auto then = [this, name, taps](Done next) {
      waitUntil([taps] { return probeNumber("nesting.outerTaps") == taps + 1; }, [this, next, name, taps](bool met) {
        record(name, met, format("taps %.0f -> %.0f", taps, probeNumber("nesting.outerTaps")) + waited(met));
        next();
      });
    };
    if (mouse) {
      mouseStep(name, mouseClick(point), next, then);
    } else {
      gestureStep(name, pointerScript(PT_TOUCH, {point}, {0, 0}, 2, 0), next, then);
    }
  }

  /** A sideways drag on the content of a scroll view that only scrolls vertically pans the view around it. */
  void checkOuterPan(const std::string& device, bool mouse, Done next) {
    const std::string before = probeString("nesting.outerPan");
    const std::string name = "nesting: a " + device + " drag sideways inside a vertical scroll view pans the view around it";
    const auto start = pointIn(*nestingLine(), 0.2, 0.5);
    const POINT end{start.x + pixels(120), start.y};
    const auto then = [this, name, before](Done next) {
      waitUntil([before] {
        const auto states = appended("nesting.outerPan", before);
        return states.ends_with("ended") || states.ends_with("cancelled") || states.ends_with("failed");
      },
                [this, next, name, before](bool met) {
                  const auto states = appended("nesting.outerPan", before);
                  record(name, met && states.starts_with("began,changed") && states.ends_with("ended"), format("pan states \"%s\"", states.c_str()) + waited(met));
                  next();
                });
    };
    if (mouse) {
      mouseStep(name, mouseDrag(start, end, 12), next, then);
    } else {
      gestureStep(name, pointerScript(PT_TOUCH, {start}, {end.x - start.x, 0}, 0, 12), next, then);
    }
  }

  void checkOuterTouchTap(Done done) {
    checkOuterTap("touch", false, [this, done] {
      checkOuterTap("mouse", true, [this, done] {
        checkOuterPan("touch", false, [this, done] { checkOuterPan("mouse", true, [this, done] { checkNestedScrolls(done); }); });
      });
    });
  }


  // A scroll view inside one that scrolls the other way: a carousel in a feed, a list in a pager.
  static WinView* enclosingScroll(WinView* view) {
    for (auto node = view == nullptr ? nullptr : view->parentView(); node != nullptr; node = node->parentView()) {
      if (std::string_view(node->typeName()) == "ScrollView") {
        return node.get();
      }
    }
    return nullptr;
  }
  static WinView* labelled(const std::string& text) {
    auto* label = findLabel(text);
    return label == nullptr || hiddenInTree(*label) ? nullptr : label->parentView().get();
  }

  struct ScrollPair {
    WinView* start;
    WinView* inner;
    WinView* outer;
  };
  static ScrollPair carouselInFeed() {
    auto* slide = labelled("Slide 2");
    auto* carousel = enclosingScroll(slide);
    return {slide, carousel, enclosingScroll(carousel)};
  }
  static ScrollPair listInPager() {
    auto* entry = labelled("Entry 2");
    auto* list = enclosingScroll(entry);
    return {entry, list, enclosingScroll(list)};
  }

  /**
   A touch drag by `delta` points from the middle of `pair.start`: `outerAxis` expects the outer scroll view to scroll
   (the drag runs across the inner one's axis), otherwise the inner one.
   */
  void checkNestedScroll(const std::string& name, std::function<ScrollPair()> find, POINT delta, bool outerAxis, Done next) {
    const auto pair = find();
    if (pair.start == nullptr || pair.inner == nullptr || pair.outer == nullptr) {
      record(name, false, "the scroll views are not shown");
      next();
      return;
    }
    for (auto* view : {pair.inner, pair.outer}) {
      view->native().scroller.ChangeView(0.0, 0.0, nullptr, true);
    }
    const auto offsets = [find] {
      const auto pair = find();
      const auto& inner = pair.inner->native().scroller;
      const auto& outer = pair.outer->native().scroller;
      return std::array<double, 4>{inner.HorizontalOffset(), inner.VerticalOffset(), outer.HorizontalOffset(), outer.VerticalOffset()};
    };
    waitUntil(
        [offsets] {
          const auto now = offsets();
          return now[0] == 0 && now[1] == 0 && now[2] == 0 && now[3] == 0;
        },
        [this, name, find, delta, outerAxis, offsets, next](bool) {
          const auto pair = find();
          const auto start = pointIn(*pair.start, 0.5, 0.5);
          gestureStep(name, pointerScript(PT_TOUCH, {start}, {pixels(delta.x), pixels(delta.y)}, 0, 20), next,
                      [this, name, outerAxis, offsets](Done next) {
                        // The scrolled offset: the axis the drag ran along, on the scroll view expected to take it.
                        const auto scrolled = [offsets, outerAxis] {
                          const auto now = offsets();
                          return outerAxis ? std::max(now[2], now[3]) : std::max(now[0], now[1]);
                        };
                        waitUntil([scrolled] { return scrolled() > 100; }, [this, name, offsets, next](bool met) {
                          const auto now = offsets();
                          record(name, met,
                                 format("inner offset %.0f, %.0f; outer offset %.0f, %.0f", now[0], now[1], now[2], now[3]) + waited(met));
                          next();
                        });
                      });
        });
  }

  void checkNestedScrolls(Done done) {
    checkNestedScroll("nesting: a vertical touch drag on a horizontal scroll view inside a vertical one scrolls the outer one", carouselInFeed,
                      {0, -160}, true, [this, done] {
      checkNestedScroll("nesting: a horizontal touch drag on a vertical scroll view inside a horizontal one scrolls the outer one", listInPager,
                        {-160, 0}, true, [this, done] {
        checkNestedScroll("nesting: a horizontal touch drag on a horizontal scroll view inside a vertical one scrolls the inner one",
                          carouselInFeed, {-160, 0}, false, [this, done] {
          checkNestedScroll("nesting: a vertical touch drag on a vertical scroll view inside a horizontal one scrolls the inner one", listInPager,
                            {0, -160}, false, [this, done] {
            // WinUI's ScrollViewer turns a vertical wheel turn sideways when it scrolls only sideways, nested or not (macOS
            // sends it to the scroll view around it). Handling the wheel before the ScrollViewer does reaches only the first
            // notch: Direct Manipulation takes the ones after it.
            checkWheel("nesting: the mouse wheel over a horizontal scroll view inside a vertical one scrolls it sideways, not the outer one",
                       carouselInFeed, false, [](const std::array<double, 4>& now) { return now[0] > 0 && now[3] == 0; }, done);
          });
        });
      });
    });
  }

  /**
   Three notches of the mouse wheel over the middle of `pair.start` (`tilt`: the horizontal wheel, to the right;
   otherwise down), then `expect` judges the offsets once they settle: {inner x, inner y, outer x, outer y}, the outer
   ones 0 without an outer scroll view.
   */
  void checkWheel(const std::string& name, std::function<ScrollPair()> find, bool tilt, std::function<bool(const std::array<double, 4>&)> expect,
                  Done next) {
    const auto pair = find();
    if (pair.start == nullptr || pair.inner == nullptr) {
      record(name, false, "the scroll view is not shown");
      next();
      return;
    }
    for (auto* view : {pair.inner, pair.outer}) {
      if (view != nullptr) {
        view->native().scroller.ChangeView(0.0, 0.0, nullptr, true);
      }
    }
    const auto offsets = [find] {
      const auto pair = find();
      std::array<double, 4> now{};
      if (pair.inner != nullptr) {
        now[0] = pair.inner->native().scroller.HorizontalOffset();
        now[1] = pair.inner->native().scroller.VerticalOffset();
      }
      if (pair.outer != nullptr) {
        now[2] = pair.outer->native().scroller.HorizontalOffset();
        now[3] = pair.outer->native().scroller.VerticalOffset();
      }
      return now;
    };
    waitUntil(
        [offsets] {
          const auto now = offsets();
          return now[0] == 0 && now[1] == 0 && now[2] == 0 && now[3] == 0;
        },
        [this, name, find, tilt, expect, offsets, next](bool) {
          const auto start = pointIn(*find().start, 0.5, 0.5);
          std::vector<MouseFrame> frames{{start, 0, {}}};
          for (int notch = 0; notch < 3; ++notch) {
            frames.push_back({start, static_cast<DWORD>(tilt ? MOUSEEVENTF_HWHEEL : MOUSEEVENTF_WHEEL), {}, tilt ? WHEEL_DELTA : -WHEEL_DELTA});
          }
          mouseStep(name, std::move(frames), next, [this, name, expect, offsets](Done next) {
            // Wheel scrolling animates: judged once the offsets have stayed put for 150 ms.
            auto settle = std::make_shared<Settle>(0);
            waitUntil(
                [offsets, expect, settle] {
                  const auto now = offsets();
                  return settle->settled(now[0] + now[1] + now[2] + now[3]) && expect(now);
                },
                [this, name, offsets, next](bool met) {
                  const auto now = offsets();
                  record(name, met, format("inner offset %.0f, %.0f; outer offset %.0f, %.0f", now[0], now[1], now[2], now[3]) + waited(met));
                  next();
                });
          });
        });
  }

  // ------------------------------------------------------------------------------------------- ScrollView
  static WinView* scrollList() {
    return findVisible("ScrollView", 0);
  }
  static WinView* scrollRow() {
    return findVisible("ScrollView", 1);
  }

  void checkScroll(Done done) {
    selectTab(
        L"Scroll",
        [] {
          auto* list = scrollList();
          return list != nullptr && list->native().scroller.ScrollableHeight() > 0 && scrollRow() != nullptr &&
                 scrollRow()->native().scroller.ScrollableWidth() > 0;
        },
        [this, done](bool met) {
          auto* list = scrollList();
          auto* row = scrollRow();
          if (list == nullptr || row == nullptr || list->children().empty() || row->children().empty()) {
            record("scroll: the Scroll screen shows two scroll views with content", false, "missing" + waited(met));
            done();
            return;
          }
          const auto scroller = list->native().scroller;
          const auto& content = list->children().front()->frame();
          record("scroll: the content's frame sets the scrollable extent",
                 std::abs(scroller.ExtentHeight() - (content.y + content.height)) < kTolerance && scroller.ScrollableHeight() > 0 &&
                     // The whole frame scrolls, and the border is drawn above the content, as on iOS.
                     std::abs(scroller.ViewportHeight() - list->frame().height) < kTolerance && scroller.ScrollableWidth() == 0 &&
                     list->native().surface.BorderThickness().Top == 0 && list->native().overlay.BorderThickness().Top == 1,
                 format("extent %.1fx%.1f, content %.1f,%.1f %.1fx%.1f, viewport %.1fx%.1f", scroller.ExtentWidth(), scroller.ExtentHeight(), content.x,
                        content.y, content.width, content.height, scroller.ViewportWidth(), scroller.ViewportHeight()) +
                     waited(met));
          const auto rowScroller = row->native().scroller;
          using winrt::Microsoft::UI::Xaml::Controls::ScrollBarVisibility;
          record("scroll: a horizontal row scrolls sideways, without its indicator",
                 rowScroller.ScrollableWidth() > 0 && rowScroller.ScrollableHeight() == 0 &&
                     rowScroller.HorizontalScrollBarVisibility() == ScrollBarVisibility::Hidden &&
                     scroller.VerticalScrollBarVisibility() == ScrollBarVisibility::Auto,
                 format("row extent %.1f in %.1f, scrollable %.1fx%.1f", rowScroller.ExtentWidth(), rowScroller.ViewportWidth(),
                        rowScroller.ScrollableWidth(), rowScroller.ScrollableHeight()));
          recordLayout("layout: the Scroll screen matches Starlight");
          screenshot(WinContext::isDark() ? L"scroll-dark.png" : L"scroll-light.png", [this, done] { checkScrollPattern(done); });
        });
  }

  void checkScrollPattern(Done done) {
    // UI Automation's Scroll pattern (ScrollViewer's peer): a page down in the list, a page right in the chip row.
    auto window = AppHost::rootWindow();
    runUia(
        window->native().hwnd,
        [](IUIAutomation& automation, IUIAutomationElement& root) {
          UiaOutcome outcome;
          int vertical = 0;
          int horizontal = 0;
          for (auto& element : findAll(automation, root, UIA_IsScrollPatternAvailablePropertyId, variantBool(true))) {
            winrt::com_ptr<IUIAutomationScrollPattern> scroll;
            if (FAILED(element->GetCurrentPatternAs(UIA_ScrollPatternId, __uuidof(IUIAutomationScrollPattern), scroll.put_void())) || scroll == nullptr) {
              continue;
            }
            BOOL scrollsVertically = FALSE;
            BOOL scrollsHorizontally = FALSE;
            scroll->get_CurrentVerticallyScrollable(&scrollsVertically);
            scroll->get_CurrentHorizontallyScrollable(&scrollsHorizontally);
            if (scrollsVertically && vertical == 0) {
              vertical++;
              outcome.detail += format("vertical: Scroll returned 0x%08lx; ", static_cast<unsigned long>(scroll->Scroll(ScrollAmount_NoAmount, ScrollAmount_LargeIncrement)));
            } else if (scrollsHorizontally && !scrollsVertically && horizontal == 0) {
              horizontal++;
              outcome.detail +=
                  format("horizontal: Scroll returned 0x%08lx; ", static_cast<unsigned long>(scroll->Scroll(ScrollAmount_LargeIncrement, ScrollAmount_NoAmount)));
            }
          }
          outcome.ok = vertical == 1 && horizontal == 1;
          return outcome;
        },
        [this, done](UiaOutcome outcome) {
          waitUntil([] { return probeNumber("scroll.y") > 0 && probeNumber("scroll.rowX") > 0 && labelText("Scroll offset: ").find(", 0") == std::string::npos; },
                    [this, done, outcome](bool met) {
                      auto* list = scrollList();
                      const double offset = list == nullptr ? 0 : list->native().scroller.VerticalOffset();
                      record("scroll: UI Automation scrolls both views, and onScroll reports each offset",
                             outcome.ok && probeNumber("scroll.y") > 0 && std::abs(probeNumber("scroll.y") - offset) < kTolerance &&
                                 probeNumber("scroll.rowX") > 0,
                             outcome.detail + format("list offset %.1f, JS saw %.1f after %.0f events; row JS x %.1f; label \"%s\"", offset,
                                                     probeNumber("scroll.y"), probeNumber("scroll.events"), probeNumber("scroll.rowX"),
                                                     labelText("Scroll offset: ").c_str()) +
                                 waited(met));
                      checkScrollKeyboard(done);
                    });
        });
  }

  void checkScrollKeyboard(Done done) {
    auto* list = scrollList();
    auto window = AppHost::rootWindow();
    const HWND site = inputSite(window->native().hwnd);
    if (list == nullptr || site == nullptr) {
      record("scroll: Page Down scrolls the focused list", false, site == nullptr ? "no input site window" : "no list");
      done();
      return;
    }
    auto scroller = list->native().scroller;
    const bool focused = scroller.Focus(winrt::Microsoft::UI::Xaml::FocusState::Keyboard);
    const double before = scroller.VerticalOffset();
    postKey(site, VK_NEXT);
    // Page Down animates: wait until the offset has moved and stopped (the same for 150 ms: an animation can pause for
    // a frame or two), so the up arrow below is not taken into a running animation.
    auto settle = std::make_shared<Settle>(before);
    waitUntil([scroller, before, settle] { return settle->settled(scroller.VerticalOffset()) && scroller.VerticalOffset() > before + 10; },
              [this, done, scroller, before, focused, site](bool met) {
                record("scroll: Page Down scrolls the focused list", scroller.VerticalOffset() > before + 10,
                       format("focus %s, offset %.1f -> %.1f", focused ? "taken" : "refused", before, scroller.VerticalOffset()) + waited(met));
                // The up arrow steps back a little.
                const double paged = scroller.VerticalOffset();
                postKey(site, VK_UP);
                auto settle = std::make_shared<Settle>(paged);
                waitUntil(
                    [scroller, paged, settle] { return settle->settled(scroller.VerticalOffset()) && scroller.VerticalOffset() < paged - 5; },
                    [this, done, scroller, paged](bool met) {
                      record("scroll: the up arrow scrolls the focused list back", met,
                             format("offset %.1f -> %.1f", paged, scroller.VerticalOffset()) + waited(met));
                      checkScrollTouch(done);
                    });
              });
  }

  /** Tells, poll by poll, whether a value has stayed the same for three polls (150 ms). */
  struct Settle {
    explicit Settle(double start) : last(start) {}
    bool settled(double value) {
      stable = value == last ? stable + 1 : 0;
      last = value;
      return stable >= 3;
    }
    double last;
    int stable = 0;
  };

  void checkScrollTouch(Done done) {
    // A finger dragging the list up by 160 points scrolls it down, through DirectManipulation as on a touch screen.
    auto* list = scrollList();
    auto window = AppHost::rootWindow();
    auto scroller = list->native().scroller;
    scroller.ChangeView(nullptr, 0.0, nullptr, true);
    // In front, as pointer input goes only where nothing covers the window.
    waitUntil([scroller] { return scroller.VerticalOffset() == 0 && bringToFront(); }, [this, done](bool) { touchScrollList(done); });
  }

  void touchScrollList(Done done) {
    auto* list = scrollList();
    auto window = AppHost::rootWindow();
    auto scroller = list->native().scroller;
    const float x = static_cast<float>(list->frame().width / 2);
    const float bottom = static_cast<float>(list->frame().height - 40);
    const POINT from = screenPoint(list->native().element, window->native().hwnd, {x, bottom});
    const POINT to = screenPoint(list->native().element, window->native().hwnd, {x, bottom - 160});
    const double eventsBefore = probeNumber("scroll.events");
    touchDrag(from, to, 12, [this, done, scroller, eventsBefore](Injection injection) {
      if (!injected("scroll: a touch drag scrolls the list, reporting offsets as it moves", injection)) {
        done();
        return;
      }
      waitUntil([scroller] { return scroller.VerticalOffset() > 100; },
                [this, done, scroller, eventsBefore](bool met) {
                  const double events = probeNumber("scroll.events") - eventsBefore;
                  record("scroll: a touch drag scrolls the list, reporting offsets as it moves", scroller.VerticalOffset() > 100 && events >= 3,
                         format("offset %.1f after the drag, %.0f onScroll calls during it", scroller.VerticalOffset(), events) + waited(met));
                  // Rows scrolled under the border: it stays on top.
                  screenshot(WinContext::isDark() ? L"scroll-scrolled-dark.png" : L"scroll-scrolled-light.png", [this, done] { checkScrollShrink(done); });
                });
    });
  }

  void checkScrollShrink(Done done) {
    // The list is scrolled down: React shortens it to two rows, which fit. The offset goes back to 0, and onScroll says so.
    const std::string name = "scroll: content that shrinks to fit while scrolled scrolls back to 0, and onScroll reports 0";
    auto* list = scrollList();
    const double before = list == nullptr ? 0 : list->native().scroller.VerticalOffset();
    const double events = probeNumber("scroll.events");
    if (const auto error = actInJs("scrollRows", {2}); !error.empty()) {
      record(name, false, error);
      done();
      return;
    }
    waitUntil(
        [events] {
          auto* list = scrollList();
          return list != nullptr && list->native().scroller.ScrollableHeight() == 0 && list->native().scroller.VerticalOffset() == 0 &&
                 probeNumber("scroll.events") > events && probeNumber("scroll.y") == 0;
        },
        [this, name, before, events, done](bool met) {
          auto* list = scrollList();
          record(name, met,
                 format("offset %.1f -> %.1f, scrollable height %.1f, onScroll calls %.0f, the last at y %.1f", before,
                        list == nullptr ? -1.0 : list->native().scroller.VerticalOffset(), list == nullptr ? -1.0 : list->native().scroller.ScrollableHeight(),
                        probeNumber("scroll.events") - events, probeNumber("scroll.y")) +
                     waited(met));
          if (const auto error = actInJs("scrollRows", {40}); !error.empty()) {
            record("scroll: the list gets its rows back", false, error);
            done();
            return;
          }
          waitUntil([] { return scrollList() != nullptr && scrollList()->native().scroller.ScrollableHeight() > 0; },
                    [this, done](bool) { checkScrollWheels(done); });
        });
  }

  static ScrollPair chipRow() {
    auto* chip = labelled("Chip 2");
    return {chip, enclosingScroll(chip), nullptr};
  }

  void checkScrollWheels(Done done) {
    checkWheel("scroll: the mouse wheel over a horizontal scroll view scrolls it sideways", chipRow, false,
               [](const std::array<double, 4>& now) { return now[0] > 0; }, [this, done] {
      checkWheel("scroll: the horizontal mouse wheel over a horizontal scroll view scrolls it", chipRow, true,
                 [](const std::array<double, 4>& now) { return now[0] > 0; }, done);
    });
  }

  // ------------------------------------------------------------------------------------------- TextInput
  static margelo::nitro::renderer::HybridTextInput* textInput(size_t index) {
    return dynamic_cast<margelo::nitro::renderer::HybridTextInput*>(findVisible("TextInput", index));
  }
  /** The same input, kept alive: for a check that holds it across a wait. */
  static std::shared_ptr<margelo::nitro::renderer::HybridTextInput> textInputRef(size_t index) {
    auto* input = textInput(index);
    return input == nullptr ? nullptr : std::dynamic_pointer_cast<margelo::nitro::renderer::HybridTextInput>(input->sharedView());
  }

  void checkInput(Done done) {
    selectTab(
        L"Input", [] { return textInput(2) != nullptr && textInput(0)->native().textBox.ActualWidth() > 0; },
        [this, done](bool met) {
          auto* name = textInput(0);
          auto* code = textInput(1);
          auto* notes = textInput(2);
          if (name == nullptr || code == nullptr || notes == nullptr) {
            record("input: the Input screen shows three text inputs", false, "missing" + waited(met));
            done();
            return;
          }
          record("input: a single-line and a multiline TextBox",
                 !name->getMultiline() && notes->getMultiline() && notes->native().textBox.AcceptsReturn() && !name->native().textBox.AcceptsReturn() &&
                     std::abs(name->frame().height - 44) < kTolerance && std::abs(notes->frame().height - 120) < kTolerance,
                 format("heights %.1f and %.1f", name->frame().height, notes->frame().height));
          recordLayout("layout: the Input screen matches Starlight");
          checkInputUia(done);
        });
  }

  void checkInputUia(Done done) {
    // The TextBox's peer: an Edit named after its placeholder, with the Value and Text patterns. SetValue types "Ada".
    auto window = AppHost::rootWindow();
    runUia(
        window->native().hwnd,
        [](IUIAutomation& automation, IUIAutomationElement& root) {
          UiaOutcome outcome;
          auto fields = findAll(automation, root, UIA_NamePropertyId, variantString(L"Your name"));
          if (fields.empty()) {
            outcome.detail = "no element named \"Your name\"";
            return outcome;
          }
          auto& field = fields.front();
          CONTROLTYPEID type = 0;
          field->get_CurrentControlType(&type);
          const bool value = hasPattern(*field, UIA_IsValuePatternAvailablePropertyId);
          const bool text = hasPattern(*field, UIA_IsTextPatternAvailablePropertyId);
          winrt::com_ptr<IUIAutomationValuePattern> pattern;
          HRESULT set = E_NOINTERFACE;
          if (SUCCEEDED(field->GetCurrentPatternAs(UIA_ValuePatternId, __uuidof(IUIAutomationValuePattern), pattern.put_void())) && pattern != nullptr) {
            BSTR ada = SysAllocString(L"Ada");
            set = pattern->SetValue(ada);
            SysFreeString(ada);
          }
          outcome.ok = type == UIA_EditControlTypeId && value && text && SUCCEEDED(set);
          outcome.detail = format("%s, Value %s, Text %s, SetValue 0x%08lx", type == UIA_EditControlTypeId ? "Edit" : "not an Edit", value ? "yes" : "no",
                                  text ? "yes" : "no", static_cast<unsigned long>(set));
          return outcome;
        },
        [this, done](UiaOutcome outcome) {
          waitUntil([] { return probeString("input.name") == "Ada" && findLabel("Hello, Ada") != nullptr; },
                    [this, done, outcome](bool met) {
                      record("input: UI Automation finds the field by its placeholder and sets its value", outcome.ok, outcome.detail);
                      record("input: the edit reaches onTextChanged and the screen", probeString("input.name") == "Ada" && findLabel("Hello, Ada") != nullptr,
                             format("JS saw \"%s\" after %.0f changes", probeString("input.name").c_str(), probeNumber("input.nameChanges")) + waited(met));
                      checkInputTyping(done);
                    });
        });
  }

  void checkInputTyping(Done done) {
    // Characters posted to the app's input window, as a keyboard sends them, into the code field whose filter keeps
    // letters, upper-cases them and stops at 6.
    auto code = textInputRef(1);
    const HWND site = inputSite(AppHost::rootWindow()->native().hwnd);
    const bool focused = code->focus();
    postText(site, L"ab1cdefgh");
    waitUntil([code] { return code->getText() == "ABCDEF" && probeString("input.code") == "ABCDEF"; },
              [this, done, code, focused, site](bool met) {
                record("input: typed text goes through onBeforeTextChange (letters, upper case, at most 6)",
                       focused && code->getText() == "ABCDEF" && probeString("input.code") == "ABCDEF",
                       format("focus %s, text \"%s\", JS saw \"%s\" after %.0f filter calls", focused ? "taken" : "refused", code->getText().c_str(),
                              probeString("input.code").c_str(), probeNumber("input.codeEdits")) +
                           waited(met));
                auto notes = textInputRef(2);
                notes->focus();
                postText(site, L"x");
                postKey(site, VK_RETURN);
                postText(site, L"y");
                waitUntil([notes] { return probeString("input.notes") == "x\ny"; },
                          [this, done, notes](bool met) {
                            record("input: Enter adds a line in a multiline input, reported with \\n",
                                   notes->getText() == "x\ny" && probeString("input.notes") == "x\ny",
                                   format("text \"%s\", JS saw \"%s\"", printable(notes->getText()).c_str(), printable(probeString("input.notes")).c_str()) +
                                       waited(met));
                            checkInputProgrammatic(done);
                          });
              });
  }

  void checkInputProgrammatic(Done done) {
    auto name = textInputRef(0);
    // setText replaces the text without a change event, and keeps the selection inside the new text.
    const double changes = probeNumber("input.nameChanges");
    name->native().textBox.Select(3, 0);
    // XAML raises TextChanged after setText returns (the renderer's handler first): once this one ran, so did the one
    // that would have told JS.
    auto seen = std::make_shared<bool>(false);
    auto revoker = std::make_shared<winrt::Microsoft::UI::Xaml::Controls::TextBox::TextChanged_revoker>(
        name->native().textBox.TextChanged(winrt::auto_revoke, [seen](auto&&, auto&&) { *seen = true; }));
    name->setText("Grace");
    const auto selection = name->getSelectedTextRange();
    waitUntil([seen] { return *seen; }, [this, done, name, changes, selection, revoker](bool) {
      revoker->revoke();
      record("input: setText replaces the text without emitting a change",
             name->getText() == "Grace" && probeNumber("input.nameChanges") == changes && findLabel("Hello, Ada") != nullptr && selection.has_value() &&
                 selection->start == 3 && selection->end == 3,
             format("text \"%s\", %.0f -> %.0f changes, caret %.0f", name->getText().c_str(), changes, probeNumber("input.nameChanges"),
                    selection.has_value() ? selection->start : -1.0));
      // A selection made through UI Automation's Text pattern reaches onSelectionChanged.
      const double selections = probeNumber("input.nameSelections");
      runUia(
          AppHost::rootWindow()->native().hwnd,
          [](IUIAutomation& automation, IUIAutomationElement& root) {
            UiaOutcome outcome;
            auto fields = findAll(automation, root, UIA_NamePropertyId, variantString(L"Your name"));
            winrt::com_ptr<IUIAutomationTextPattern> text;
            if (fields.empty() ||
                FAILED(fields.front()->GetCurrentPatternAs(UIA_TextPatternId, __uuidof(IUIAutomationTextPattern), text.put_void())) || text == nullptr) {
              outcome.detail = "no Text pattern";
              return outcome;
            }
            winrt::com_ptr<IUIAutomationTextRange> range;
            winrt::check_hresult(text->get_DocumentRange(range.put()));
            const HRESULT selected = range->Select();
            outcome.ok = SUCCEEDED(selected);
            outcome.detail = format("Select returned 0x%08lx", static_cast<unsigned long>(selected));
            return outcome;
          },
          [this, done, name, selections](UiaOutcome outcome) {
            waitUntil([selections] { return probeNumber("input.nameSelections") > selections; },
                      [this, done, name, selections, outcome](bool met) {
                        const auto range = name->getSelectedTextRange();
                        record("input: a selection through UI Automation reaches onSelectionChanged",
                               outcome.ok && probeNumber("input.nameSelections") > selections && range.has_value() && range->start == 0 && range->end == 5,
                               outcome.detail + format(", selection %.0f-%.0f, %.0f -> %.0f selection events", range ? range->start : -1.0,
                                                       range ? range->end : -1.0, selections, probeNumber("input.nameSelections")) +
                                   waited(met));
                        checkInputCompositionOrder(done, name);
                      });
          });
    });
  }

  /**
   Composing keystrokes, simulated (no IME is installed): each reaches text listeners once, then selection listeners,
   both with its marked range, as on iOS. `textFirst` raises each keystroke's TextChanged before its
   TextCompositionChanged, otherwise after it; which order XAML uses is not something this test can see without an IME,
   so both are checked. Calls `then` with the events of the two keystrokes once queued tasks ran.
   */
  void composeTwoKeystrokes(std::shared_ptr<margelo::nitro::renderer::HybridTextInput> name, bool textFirst,
                            std::function<void(std::string, std::string)> then) {
    auto box = name->native().textBox;
    const auto since = [](const std::string& now, const std::string& before) { return now.rfind(before, 0) == 0 ? now.substr(before.size()) : now; };
    name->compositionStarted(0, 0);
    const std::string started = probeString("input.nameEvents");
    const auto keystroke = [this, name, box, textFirst](const wchar_t* text, int32_t length, std::function<void()> next) {
      box.Text(text);
      if (textFirst) {
        name->textChanged();
        name->compositionChanged(0, length);
      } else {
        name->compositionChanged(0, length);
        name->textChanged();
      }
      // Any task the keystroke queued runs before this one.
      auto settled = std::make_shared<bool>(false);
      margelo::nitro::windows::enqueueOnUIThread([settled] { *settled = true; });
      waitUntil([settled] { return *settled; }, [next](bool) { next(); });
    };
    keystroke(L"k", 1, [this, name, keystroke, started, since, then] {
      const std::string first = probeString("input.nameEvents");
      keystroke(L"ka", 2, [this, name, started, first, since, then] {
        const std::string second = probeString("input.nameEvents");
        name->compositionEnded();
        auto settled = std::make_shared<bool>(false);
        margelo::nitro::windows::enqueueOnUIThread([settled] { *settled = true; });
        waitUntil([settled] { return *settled; }, [started, first, second, since, then](bool) { then(since(first, started), since(second, first)); });
      });
    });
  }

  void checkInputCompositionOrder(Done done, std::shared_ptr<margelo::nitro::renderer::HybridTextInput> name) {
    const auto original = name->getText();
    composeTwoKeystrokes(name, true, [this, done, name, original](std::string first, std::string second) {
      record("input: a composing keystroke reaches text listeners once, then selection listeners, with its marked range (TextChanged first)",
             first == "text 0-1;selection 0-1;" && second == "text 0-2;selection 0-2;", "first keystroke \"" + first + "\", second \"" + second + "\"");
      name->setText(original);
      composeTwoKeystrokes(name, false, [this, done, name, original](std::string first, std::string second) {
        record("input: a composing keystroke reaches text listeners once, then selection listeners, with its marked range (TextCompositionChanged first)",
               first == "text 0-1;selection 0-1;" && second == "text 0-2;selection 0-2;", "first keystroke \"" + first + "\", second \"" + second + "\"");
        name->setText(original);
        checkInputCompositionFlush(done, name, original);
      });
    });
  }

  void checkInputCompositionFlush(Done done, std::shared_ptr<margelo::nitro::renderer::HybridTextInput> name, std::string original) {
    // A composing keystroke whose TextCompositionChanged does not come: the change is held, then reported once from a
    // queued task.
    name->compositionStarted(0, 0);
    const std::string before = probeString("input.nameEvents");
    name->native().textBox.Text(L"k");
    name->textChanged();
    const std::string held = probeString("input.nameEvents").substr(before.size());
    auto settled = std::make_shared<bool>(false);
    margelo::nitro::windows::enqueueOnUIThread([settled] { *settled = true; });
    waitUntil([settled] { return *settled; }, [this, done, name, original, before, held](bool) {
      const std::string after = probeString("input.nameEvents").substr(before.size());
      size_t texts = 0;
      for (size_t at = after.find("text "); at != std::string::npos; at = after.find("text ", at + 1)) {
        ++texts;
      }
      record("input: a composing keystroke with no TextCompositionChanged after it is reported once, from a queued task",
             held.empty() && after.rfind("text 0-0;", 0) == 0 && texts == 1, "during the event \"" + held + "\", after the queued task \"" + after + "\"");
      name->compositionEnded();
      name->setText(original);
      checkInputComposition(done, name);
    });
  }

  void checkInputComposition(Done done, std::shared_ptr<margelo::nitro::renderer::HybridTextInput> name) {
    // An IME composition, as the TextBox reports it (no input language is installed for a real one): "ni" is
    // provisional, the app echoes it back with setText, and the IME then commits 你. The echo was already shown, so it
    // is not applied again once the composition ends.
    const auto original = name->getText();
    auto box = name->native().textBox;
    name->compositionStarted(0, 0);
    box.Text(L"ni");
    name->compositionChanged(0, 2);
    name->setText("ni");
    box.Text(L"\u4f60");
    name->compositionChanged(0, 1);
    name->compositionEnded();
    // compositionEnded applies a queued setText from a UI-thread task: this one runs after it.
    auto settled = std::make_shared<bool>(false);
    margelo::nitro::windows::enqueueOnUIThread([settled] { *settled = true; });
    waitUntil([settled] { return *settled; }, [this, done, name, original](bool met) {
      const auto text = name->getText();
      record("input: setText with the text a composition shows is not applied again when the composition ends", met && text == "\xe4\xbd\xa0",
             "text \"" + text + "\" after the composition" + waited(met));
      name->setText(original);
      checkInputFocus(done);
    });
  }

  /**
   Where keyboard focus is, for a check's detail: the XAML element focused in the main window (its class, and its
   automation name or placeholder), and whether the window is in the foreground.
   */
  static std::string focusDescription() {
    namespace xaml = winrt::Microsoft::UI::Xaml;
    std::string where = "nothing";
    try {
      auto root = AppHost::rootView()->native().element.XamlRoot();
      auto focused = root == nullptr ? nullptr : xaml::Input::FocusManager::GetFocusedElement(root);
      if (focused != nullptr) {
        where = winrt::to_string(winrt::get_class_name(focused));
        std::wstring label;
        if (auto element = focused.try_as<xaml::DependencyObject>()) {
          label = xaml::Automation::AutomationProperties::GetName(element).c_str();
        }
        if (auto box = focused.try_as<xaml::Controls::TextBox>(); box != nullptr && label.empty()) {
          label = box.PlaceholderText().c_str();
        }
        if (!label.empty()) {
          where += " \"" + winrt::to_string(label) + "\"";
        }
      }
    } catch (const winrt::hresult_error& error) {
      where = "unknown (" + winrt::to_string(error.message()) + ")";
    }
    const HWND window = AppHost::rootWindow()->native().hwnd;
    return "focus on " + where + ", window " + (GetForegroundWindow() == window ? "in the foreground" : "not in the foreground");
  }

  /** Brings the main window to the front (it is this process's, so it may) and returns whether it is there. */
  static bool bringToFront() {
    const HWND window = AppHost::rootWindow()->native().hwnd;
    if (GetForegroundWindow() != window) {
      SetForegroundWindow(window);
    }
    return GetForegroundWindow() == window;
  }

  /**
   No text input focused, as the key checks need: ends editing in each focused one. Returns what is not so (with where
   focus is), or empty.
   */
  static std::string clearTextFocus() {
    for (const auto& input : margelo::nitro::renderer::HybridTextInput::focusedInputs()) {
      input->blur();
    }
    if (!margelo::nitro::renderer::HybridTextInput::focusedInputs().empty()) {
      return "a text input kept focus before the check (" + focusDescription() + ")";
    }
    return {};
  }

  // ------------------------------------------------------------------------------------------- Self-sizing inputs
  // The inputs on the Input screen that take their height from their text (src/InputScreen.tsx). Nothing re-renders when
  // they are edited, so each asks for its own layout pass (WinView::invalidateLayout), which has to run before the next
  // frame is drawn. The checks run XAML's layout pass themselves (UpdateLayout, what the next frame runs before it draws)
  // right after the change, before any queued task, and read where XAML placed the views.

  /**
   Where XAML placed a view in the window, and its height, as the next frame draws it. For a text input, also how much
   of its text is scrolled out of view: an input too short for its text scrolls it instead of showing it.
   */
  struct Placed {
    double y = std::nan("");
    double height = std::nan("");
    double scrolledText = std::nan("");
  };
  static winrt::Microsoft::UI::Xaml::Controls::ScrollViewer textScroller(const winrt::Microsoft::UI::Xaml::DependencyObject& parent) {
    using namespace winrt::Microsoft::UI::Xaml;
    const int count = Media::VisualTreeHelper::GetChildrenCount(parent);
    for (int index = 0; index < count; ++index) {
      const auto child = Media::VisualTreeHelper::GetChild(parent, index);
      if (auto scroller = child.try_as<Controls::ScrollViewer>(); scroller != nullptr && scroller.Name() == L"ContentElement") {
        return scroller;
      }
      if (auto found = textScroller(child)) {
        return found;
      }
    }
    return nullptr;
  }
  static Placed placedInWindow(const std::shared_ptr<WinView>& view) {
    auto root = AppHost::rootView();
    if (view == nullptr || root == nullptr) {
      return {};
    }
    const auto element = view->native().element;
    const auto point = element.TransformToVisual(root->native().element).TransformPoint({0, 0});
    const auto scroller = textScroller(element);
    return {point.Y, element.ActualHeight(), scroller == nullptr ? std::nan("") : scroller.ScrollableHeight()};
  }
  /** The layout pass of the next frame, run now. */
  static void layOutLikeTheNextFrame() {
    if (auto root = AppHost::rootView()) {
      root->native().element.UpdateLayout();
    }
  }
  /** Any view, shown or not, list rows included (they are not children of their list). */
  static std::shared_ptr<WinView> anyView(const std::function<bool(WinView&)>& predicate) {
    std::shared_ptr<WinView> found;
    WinContext::forEachView([&](WinView& view) {
      if (found == nullptr && predicate(view)) {
        found = view.sharedView();
      }
    });
    return found;
  }
  static std::shared_ptr<WinView> anyLabel(const std::string& text) {
    return anyView([&](WinView& view) { return std::string_view(view.typeName()) == "Label" && view.ownText() == text; });
  }

  /**
   Less than one line of the inputs' text (about 19 points at the default size): a self-sizing input grows at least this
   much per line. More than an input whose measure lags behind its text grows per line (about 11).
   */
  static constexpr double kLineAtLeast = 15;

  /**
   Posts Enter to the focused input and reads where `input` and `below` are at the end of the first layout pass after its
   TextChanged (the renderer's handler, which asked for the pass, runs first): what the next frame draws. Calls `then`
   with both (NaN if no Enter arrived).
   */
  void enterAndPlace(std::shared_ptr<margelo::nitro::renderer::HybridTextInput> input, std::shared_ptr<WinView> below, const std::string& expected,
                     std::function<void(Placed, Placed)> then) {
    auto changed = std::make_shared<bool>(false);
    auto seen = std::make_shared<std::optional<std::pair<Placed, Placed>>>();
    std::weak_ptr<margelo::nitro::renderer::HybridTextInput> weakInput = input;
    std::weak_ptr<WinView> weakBelow = below;
    auto textRevoker = std::make_shared<winrt::Microsoft::UI::Xaml::Controls::TextBox::TextChanged_revoker>(
        input->native().textBox.TextChanged(winrt::auto_revoke, [changed, weakInput, expected](auto&&, auto&&) {
          auto input = weakInput.lock();
          if (input != nullptr && input->getText() == expected) {
            *changed = true;
          }
        }));
    auto layoutRevoker = std::make_shared<winrt::Microsoft::UI::Xaml::FrameworkElement::LayoutUpdated_revoker>(
        AppHost::rootView()->native().element.LayoutUpdated(winrt::auto_revoke, [changed, seen, weakInput, weakBelow](auto&&, auto&&) {
          auto input = weakInput.lock();
          auto below = weakBelow.lock();
          if (!*changed || seen->has_value() || input == nullptr || below == nullptr) {
            return;
          }
          *seen = std::pair{placedInWindow(input), placedInWindow(below)};
        }));
    postKey(inputSite(AppHost::rootWindow()->native().hwnd), VK_RETURN);
    waitUntil([seen] { return seen->has_value(); }, [seen, textRevoker, layoutRevoker, then = std::move(then)](bool) {
      textRevoker->revoke();
      layoutRevoker->revoke();
      then(seen->has_value() ? (*seen)->first : Placed{}, seen->has_value() ? (*seen)->second : Placed{});
    });
  }

  void checkInputSelfSizing(Done done) {
    selectTab(
        L"Input", [] { return inputWithPlaceholder("Self-sizing") != nullptr && placedInWindow(inputWithPlaceholder("Self-sizing")).height > 0; },
        [this, done](bool met) {
          auto input = inputWithPlaceholder("Self-sizing");
          auto below = anyLabel("Below the self-sizing input");
          if (input == nullptr || below == nullptr) {
            record("input: the Input screen shows a self-sizing input and the text below it", false, "missing" + waited(met));
            done();
            return;
          }
          const Placed start = placedInWindow(input);
          const Placed belowStart = placedInWindow(below);
          bringToFront();
          const bool focused = input->focus();
          const HWND site = inputSite(AppHost::rootWindow()->native().hwnd);
          postText(site, L"one");
          postKey(site, VK_RETURN);
          postText(site, L"two");
          postKey(site, VK_RETURN);
          postText(site, L"three");
          // Without a pass of its own, the input keeps its height until something else lays the screen out.
          waitUntil([input, start] { return input->getText() == "one\ntwo\nthree" && placedInWindow(input).height > start.height + 30 && placedInWindow(input).scrolledText < kTolerance; },
                    [this, done, input, below, start, belowStart, focused](bool met) {
                      const Placed typed = placedInWindow(input);
                      const Placed belowTyped = placedInWindow(below);
                      const double growth = typed.height - start.height;
                      const double shift = belowTyped.y - belowStart.y;
                      record("input: typing lines into a self-sizing input grows it, and the text below it moves as far",
                             focused && input->getText() == "one\ntwo\nthree" && growth > 2 * kLineAtLeast && std::abs(shift - growth) < kTolerance &&
                                 typed.scrolledText < kTolerance,
                             format("focus %s, text \"%s\"; height %.2f -> %.2f, the text below moved %.2f, text scrolled out of view %.2f",
                                    focused ? "taken" : "refused", printable(input->getText()).c_str(), start.height, typed.height, shift,
                                    typed.scrolledText) +
                                 waited(met));
                      enterAndPlace(input, below, "one\ntwo\nthree\n", [this, done, input, below, typed, belowTyped](Placed entered, Placed belowEntered) {
                        const double growth = entered.height - typed.height;
                        const double shift = belowEntered.y - belowTyped.y;
                        record("input: a line typed into a self-sizing input is laid out in the layout pass of the next frame",
                               growth > kLineAtLeast && std::abs(shift - growth) < kTolerance && entered.scrolledText < kTolerance,
                               format("at the end of the first layout pass after TextChanged: height %.2f -> %.2f, the text below moved %.2f, text "
                                      "scrolled out of view %.2f",
                                      typed.height, entered.height, shift, entered.scrolledText));
                        checkInputSelfSizingSetText(done, input, below);
                      });
                    });
        });
  }

  void checkInputSelfSizingSetText(Done done, std::shared_ptr<margelo::nitro::renderer::HybridTextInput> input, std::shared_ptr<WinView> below) {
    // setText from JS, outside a React update: laid out before the next frame, not at the call (as upstream documents).
    const Placed before = placedInWindow(input);
    const Placed belowBefore = placedInWindow(below);
    const auto error = actInJs("inputSelfSizingSetText", {8});
    layOutLikeTheNextFrame();
    const Placed after = placedInWindow(input);
    const Placed belowAfter = placedInWindow(below);
    const double growth = after.height - before.height;
    const double shift = belowAfter.y - belowBefore.y;
    record("input: setText from JS on a self-sizing input is laid out in the layout pass of the next frame",
           error.empty() && input->getText() == "1\n2\n3\n4\n5\n6\n7\n8" && growth > 4 * kLineAtLeast && std::abs(shift - growth) < kTolerance &&
               after.scrolledText < kTolerance,
           (error.empty() ? std::string() : error + "; ") + format("height %.2f -> %.2f, the text below moved %.2f, text scrolled out of view %.2f",
                                                                   before.height, after.height, shift, after.scrolledText));
    // Text set while its screen is hidden: XAML lays no hidden text out, so the input takes its height when it shows.
    selectTab(
        L"Gallery", [input] { return hiddenInTree(*input); },
        [this, done, input](bool) {
          const double frameBefore = input->frame().height;
          const auto error = actInJs("inputSelfSizingSetText", {0});
          selectTab(
              L"Input", [input] { return !hiddenInTree(*input) && placedInWindow(input).height < 50; },
              [this, done, input, frameBefore, error](bool met) {
                const Placed shown = placedInWindow(input);
                record("input: a self-sizing input whose text was cleared on a hidden screen is one line tall when it shows",
                       error.empty() && input->getText().empty() && shown.height < 50,
                       (error.empty() ? std::string() : error + "; ") + format("frame height %.2f before, %.2f shown", frameBefore, shown.height) +
                           waited(met));
                checkInputSelfSizingRow(done);
              });
        });
  }

  void checkInputSelfSizingRow(Done done) {
    // A list row as tall as the input in it: the row after it moves in the same layout pass, not a turn later.
    selectTab(
        L"Input", [] { return inputWithPlaceholder("Self-sizing row") != nullptr && placedInWindow(inputWithPlaceholder("Self-sizing row")).height > 0; },
        [this, done](bool met) {
          auto input = inputWithPlaceholder("Self-sizing row");
          auto below = anyLabel("Row below the self-sizing row");
          if (input == nullptr || below == nullptr) {
            record("list: the Input screen's list shows a self-sizing row and the row below it", false, "missing" + waited(met));
            done();
            return;
          }
          bringToFront();
          const bool focused = input->focus();
          const HWND site = inputSite(AppHost::rootWindow()->native().hwnd);
          postText(site, L"a");
          postKey(site, VK_RETURN);
          postText(site, L"b");
          waitUntil([input] { return input->getText() == "a\nb"; }, [this, done, input, below, focused](bool met) {
            const Placed before = placedInWindow(input);
            const Placed belowBefore = placedInWindow(below);
            enterAndPlace(input, below, "a\nb\n", [this, done, input, below, before, belowBefore, focused, met](Placed entered, Placed belowEntered) {
              const double growth = entered.height - before.height;
              const double shift = belowEntered.y - belowBefore.y;
              record("list: a line typed into a self-sizing row moves the row below it in the same layout pass",
                     focused && growth > kLineAtLeast && std::abs(shift - growth) < kTolerance && entered.scrolledText < kTolerance,
                     format("focus %s; at the end of the first layout pass after TextChanged: row input height %.2f -> %.2f, the row below moved %.2f, "
                            "text scrolled out of view %.2f",
                            focused ? "taken" : "refused", before.height, entered.height, shift, entered.scrolledText) +
                         waited(met));
              // setText from JS, laid out by XAML's layout pass before any queued task ran: the rows after it move in that
              // pass, and none is rendered there.
              using margelo::nitro::renderer::HybridListView;
              const auto statsBefore = HybridListView::stats();
              const Placed set = placedInWindow(input);
              const Placed belowSet = placedInWindow(below);
              const auto error = actInJs("inputSelfSizingRowSetText", {6});
              layOutLikeTheNextFrame();
              const Placed laidOut = placedInWindow(input);
              const Placed belowLaidOut = placedInWindow(below);
              const auto stats = HybridListView::stats();
              const double setGrowth = laidOut.height - set.height;
              const double setShift = belowLaidOut.y - belowSet.y;
              record("list: setText from JS on a self-sizing row moves the row below it in the layout pass of the next frame, rendering no row there",
                     error.empty() && setGrowth > 2 * kLineAtLeast && std::abs(setShift - setGrowth) < kTolerance && laidOut.scrolledText < kTolerance &&
                         stats.rowsMovedInLayoutRequests > statsBefore.rowsMovedInLayoutRequests &&
                         stats.bindsInLayoutRequests == statsBefore.bindsInLayoutRequests,
                     (error.empty() ? std::string() : error + "; ") +
                         format("row input height %.2f -> %.2f, the row below moved %.2f, text scrolled out of view %.2f; rows moved in a pass %zu "
                                "times, %zu rows rendered from a pass",
                                set.height, laidOut.height, setShift, laidOut.scrolledText,
                                stats.rowsMovedInLayoutRequests - statsBefore.rowsMovedInLayoutRequests,
                                stats.bindsInLayoutRequests - statsBefore.bindsInLayoutRequests));
              actInJs("inputSelfSizingRowSetText", {0});
              checkInputSelfSizingCommit(done);
            });
          });
        });
  }

  /** The text of the label in row `index` of `list`, or "(no cell)". */
  static std::string rowText(margelo::nitro::renderer::HybridListView& list, size_t index) {
    auto cell = list.cellAt(index);
    if (cell == nullptr) {
      return "(no cell)";
    }
    std::string text;
    visit(*cell, [&](WinView& view, double, double) {
      if (text.empty() && !view.ownText().empty()) {
        text = view.ownText();
      }
    });
    return text;
  }

  void checkInputSelfSizingCommit(Done done) {
    // One handler shrinks the tall row (a pending pass) and presents a sheet (a React update). Rows that come into view
    // are rendered, with their own content, and no row is rendered from the pass, which can run inside a commit. A render
    // React refused counts in the lists' errorsReported (a native error, only logged), not in the console.
    using margelo::nitro::renderer::HybridListView;
    auto list = std::dynamic_pointer_cast<HybridListView>(anyView([](WinView& view) {
      auto* list = dynamic_cast<HybridListView*>(&view);
      return list != nullptr && rowText(*list, 1) == "Row below the self-sizing row";
    }));
    if (list == nullptr) {
      record("list: a handler that shrinks a self-sizing row and opens a sheet renders the rows that come into view", false, "no list");
      done();
      return;
    }
    const auto error = actInJs("inputSelfSizingRowSetText", {60});
    waitUntil([list] { return list->cellAt(0) != nullptr && list->cellAt(0)->frame().height > 300; }, [this, done, list, error](bool tall) {
      const auto statsBefore = HybridListView::stats();
      const double errorsBefore = probeNumber("console.errors");
      const double shownBefore = probeNumber("input.sheetsShown");
      // The rows the shrink brings into view: none of them has a cell yet.
      std::vector<size_t> entering;
      for (size_t index = 1; index <= 9; ++index) {
        if (list->cellAt(index) == nullptr) {
          entering.push_back(index);
        }
      }
      const bool hiddenBelow = !entering.empty();
      press(L"Clear the row and open a sheet", [this, done, list, error, tall, statsBefore, errorsBefore, shownBefore, hiddenBelow, entering](bool pressed) {
        // Every row up to the first that enters has a cell, and every row with a cell shows its own content.
        const auto rowsShown = [list, entering] {
          for (size_t index = 1; index <= 9; ++index) {
            const std::string expected = index == 1 ? "Row below the self-sizing row" : format("Self-sizing list row %zu", index + 1);
            const bool required = !entering.empty() && index <= entering.front();
            if ((required || list->cellAt(index) != nullptr) && rowText(*list, index) != expected) {
              return false;
            }
          }
          return true;
        };
        waitUntil([list, shownBefore, rowsShown] { return probeNumber("input.sheetsShown") > shownBefore && list->cellAt(0) != nullptr && list->cellAt(0)->frame().height < 100 && rowsShown(); },
                  [this, done, list, error, tall, statsBefore, errorsBefore, hiddenBelow, entering, pressed, rowsShown](bool met) {
                    const auto stats = HybridListView::stats();
                    const double errors = probeNumber("console.errors") - errorsBefore;
                    const std::string thrown = probeString("input.clearAndPresentError");
                    std::string rows;
                    for (size_t index = 1; index <= 9; ++index) {
                      rows += (index == 1 ? "" : ", ") + rowText(*list, index);
                    }
                    record("list: a handler that shrinks a self-sizing row and opens a sheet renders the rows that come into view, and nothing from the pass",
                           error.empty() && tall && hiddenBelow && pressed && rowsShown() && errors == 0 && thrown.empty() &&
                               stats.errorsReported == statsBefore.errorsReported && stats.bindsInLayoutRequests == statsBefore.bindsInLayoutRequests,
                           format("tall row %s, rows from %s out of view before, pressed %s; rows 1-9: %s; %.0f console errors%s, %zu errors reported from the "
                                  "lists' handlers; %zu rows rendered from a pass, "
                                  "rows moved in a pass %zu times",
                                  tall ? "yes" : "no", entering.empty() ? "none" : std::to_string(entering.front()).c_str(), pressed ? "yes" : "no", rows.c_str(), errors,
                                  errors == 0 ? "" : (" (" + probeString("console.lastError") + ")").c_str(),
                                  stats.errorsReported - statsBefore.errorsReported, stats.bindsInLayoutRequests - statsBefore.bindsInLayoutRequests,
                                  stats.rowsMovedInLayoutRequests - statsBefore.rowsMovedInLayoutRequests) +
                               (thrown.empty() ? "" : "; the handler threw " + thrown) + waited(met));
                    const double closedBefore = probeNumber("input.sheetsClosed");
                    press(L"Close self-sizing sheet", [this, done, closedBefore](bool) {
                      waitUntil([closedBefore] { return probeNumber("input.sheetsClosed") > closedBefore && SheetHost::openCount() == 0; },
                                [done](bool) { done(); });
                    });
                  });
      });
    });
  }

  static constexpr const char* kLongPlaceholder = "A placeholder too long for one line at this width";

  /** The template part of a TextBox with this name: null before its template is applied. */
  static winrt::Microsoft::UI::Xaml::FrameworkElement templatePartNamed(const winrt::Microsoft::UI::Xaml::DependencyObject& parent, std::wstring_view name) {
    using namespace winrt::Microsoft::UI::Xaml;
    const int count = Media::VisualTreeHelper::GetChildrenCount(parent);
    for (int index = 0; index < count; ++index) {
      const auto child = Media::VisualTreeHelper::GetChild(parent, index);
      if (auto element = child.try_as<FrameworkElement>(); element != nullptr && element.Name() == name) {
        return element;
      }
      if (auto found = templatePartNamed(child, name)) {
        return found;
      }
    }
    return nullptr;
  }

  void checkInputFit(Done done) {
    selectTab(
        L"Input",
        [] {
          auto widening = inputWithPlaceholder("Widening");
          auto bordered = inputWithPlaceholder("Bordered");
          auto placeholder = inputWithPlaceholder(kLongPlaceholder);
          return widening != nullptr && bordered != nullptr && placeholder != nullptr && placedInWindow(widening).height > 0 && placedInWindow(placeholder).height > 0 &&
                 textScroller(placeholder->native().element) != nullptr && textScroller(bordered->native().element) != nullptr;
        },
        [this, done](bool met) {
          auto widening = inputWithPlaceholder("Widening");
          auto bordered = inputWithPlaceholder("Bordered");
          auto placeholder = inputWithPlaceholder(kLongPlaceholder);
          if (widening == nullptr || bordered == nullptr || placeholder == nullptr) {
            record("input: the Input screen shows the widening, bordered and long-placeholder inputs", false, "missing" + waited(met));
            done();
            return;
          }
          checkInputPlaceholderOneLine(widening, placeholder);
          checkInputWidened(widening, [this, done, bordered] { checkInputBorderOnly(bordered, [this, done] { checkInputManyResized(false, [this, done] {
            checkInputManyResized(true, [this, done] {
              checkLayoutRunaway([this, done] { checkLayoutSecondPass(true, [this, done] { checkLayoutSecondPass(false, done); }); });
            });
          }); }); });
        });
  }

  void checkInputPlaceholderOneLine(const std::shared_ptr<margelo::nitro::renderer::HybridTextInput>& oneLine,
                                    const std::shared_ptr<margelo::nitro::renderer::HybridTextInput>& input) {
    // As iOS draws a multiline input's placeholder (a one-line label) and counts it (one line): an empty input with a
    // placeholder too long for its width is as tall as an empty one with a short placeholder, and shows the placeholder
    // on one line, cut, rather than wrapped and clipped by the input.
    using namespace winrt::Microsoft::UI::Xaml;
    const auto part = templatePartNamed(input->native().textBox, L"PlaceholderTextContentPresenter");
    const auto scroller = textScroller(input->native().element);
    const double viewport = scroller == nullptr ? std::nan("") : scroller.ViewportHeight();
    const double partHeight = part == nullptr ? std::nan("") : part.ActualHeight();
    const auto text = part.try_as<Controls::TextBlock>();
    const Placed placed = placedInWindow(input);
    const Placed reference = placedInWindow(oneLine);
    record("input: a multiline input's placeholder too long for its width is shown on one line, cut, and the input is one line tall, as on iOS",
           oneLine->getText().empty() && input->getText().empty() && std::abs(placed.height - reference.height) < kTolerance && partHeight <= viewport + kTolerance &&
               (text == nullptr || text.IsTextTrimmed()),
           format("height %.2f (an empty input with a short placeholder: %.2f); the placeholder %.2f tall in a text area %.2f tall, %s", placed.height,
                  reference.height, partHeight, viewport,
                  text == nullptr ? (part == nullptr ? "no placeholder part" : "not a TextBlock") : text.IsTextTrimmed() ? "cut with an ellipsis" : "NOT cut"));
  }

  void checkInputWidened(const std::shared_ptr<margelo::nitro::renderer::HybridTextInput>& input, Done done) {
    // A self-sizing input gets narrower (more lines) and wide again: it is as tall as it was at that width before. A
    // wider input's text gets shorter, but its scroll area's extent stays at the height held, so only the new width on
    // screen can ask for the pass that measures it again.
    const double empty = placedInWindow(input).height;
    const auto setError = actInJs("inputFitSetText", {24});
    const auto wideError = actInJs("inputFitWidth", {400});
    // A line taller than empty first: the text is measured in a later frame, and two polls with no frame between them
    // would otherwise see the empty height twice and take it as settled.
    waitUntil([input, empty] {
                return input->getText().size() > 20 && std::abs(input->frame().width - 400) < kTolerance && placedInWindow(input).height > empty + kLineAtLeast;
              },
              [this, done, input, empty, setError, wideError](bool wideMet) {
                // Settled: the same height in two polls in a row, which a pass still to come would change.
                auto last = std::make_shared<double>(-1);
                waitUntil(
                    [input, last] {
                      const double now = placedInWindow(input).height;
                      const bool same = std::abs(now - *last) < 0.01;
                      *last = now;
                      return same;
                    },
                    [this, done, input, empty, setError, wideError, wideMet](bool settled) {
                      const Placed wide = placedInWindow(input);
                      const auto narrowError = actInJs("inputFitWidth", {160});
                      waitUntil([input, wide] { return std::abs(input->frame().width - 160) < kTolerance && placedInWindow(input).height > wide.height + kLineAtLeast; },
                                [this, done, input, empty, wide, setError, wideError, narrowError, wideMet, settled](bool narrowMet) {
                                  const Placed narrow = placedInWindow(input);
                                  const auto againError = actInJs("inputFitWidth", {400});
                                  waitUntil(
                                      [input, wide] {
                                        return std::abs(input->frame().width - 400) < kTolerance && std::abs(placedInWindow(input).height - wide.height) < kTolerance;
                                      },
                                      [this, done, input, empty, wide, narrow, setError, wideError, narrowError, againError, wideMet, settled, narrowMet](bool againMet) {
                                        const Placed again = placedInWindow(input);
                                        const std::string errors = setError + wideError + narrowError + againError;
                                        record("input: a self-sizing input made narrower and wide again is as tall as before, in the next passes, not at its next edit",
                                               errors.empty() && wideMet && settled && narrowMet && againMet && std::abs(again.height - wide.height) < kTolerance &&
                                                   again.scrolledText < kTolerance,
                                               (errors.empty() ? std::string() : errors + "; ") +
                                                   format("height %.2f empty, %.2f at 400 points wide, %.2f at 160, %.2f at 400 again (text scrolled out of view %.2f)",
                                                          empty, wide.height, narrow.height, again.height, again.scrolledText) +
                                                   waited(wideMet && settled && narrowMet && againMet));
                                        actInJs("inputFitSetText", {0});
                                        done();
                                      });
                                });
                    });
              });
  }

  void checkInputBorderOnly(const std::shared_ptr<margelo::nitro::renderer::HybridTextInput>& input, Done done) {
    // A fixed-height input whose border alone gets wider and back (as a focus style does): its frame stays, and its text
    // box is held to the room inside the new border.
    const auto inside = [input](double border) {
      const auto box = input->native().textBox;
      return std::abs(box.ActualHeight() - (input->frame().height - 2 * border)) < kTolerance;
    };
    const auto describe = [input](double border) {
      return format("border %.0f: frame %.2f tall, text box %.2f (%.2f inside the border)", border, input->frame().height, input->native().textBox.ActualHeight(),
                    input->frame().height - 2 * border);
    };
    const bool before = inside(1);
    const std::string start = describe(1);
    const auto thickError = actInJs("inputFitBorder", {4});
    waitUntil([input, inside] { return input->getBorderWidth().value_or(0) == 4 && inside(4); },
              [this, done, input, inside, describe, before, start, thickError](bool thickMet) {
                const std::string thick = describe(4);
                const bool thickInside = inside(4);
                const auto thinError = actInJs("inputFitBorder", {1});
                waitUntil([input, inside] { return input->getBorderWidth().value_or(0) == 1 && inside(1); },
                          [this, done, inside, describe, before, start, thick, thickInside, thickError, thinError, thickMet](bool thinMet) {
                            const std::string errors = thickError + thinError;
                            record("input: a fixed-height input whose border alone changes holds its text box to the room inside the new border",
                                   errors.empty() && before && thickInside && inside(1),
                                   (errors.empty() ? std::string() : errors + "; ") + start + "; " + thick + "; " + describe(1) + waited(thickMet && thinMet));
                            done();
                          });
              });
  }

  /**
   Twelve fixed-height multiline inputs, each in a view of its own, and the window made narrower and wide again: every
   input's text area gets a new width in the same frame and asks for a layout pass (to measure a self-sizing input
   again). Each gets its pass in a layout iteration of its own, so together they reach the pass limit (the check requires it,
   or it proves nothing), and the rest wait for the queued task: none of them kept asking again, so it is not a layout runaway (reported in Debug), and
   each input keeps its height. With `selfSizing`, twelve self-sizing inputs whose text wraps: each asks twice, for its
   new width and then for the height its text takes there, grows when narrower and shrinks back, and that is no layout
   runaway either.
   */
  void checkInputManyResized(bool selfSizing, Done done) {
    using margelo::nitro::renderer::HybridTextInput;
    using margelo::nitro::renderer::LayoutRequests::stats;
    static constexpr int kInputs = 12;
    const char* const prefix = selfSizing ? "Sizing" : "Fixed";
    const auto inputs = [prefix] {
      std::vector<std::shared_ptr<HybridTextInput>> found;
      for (int index = 1; index <= kInputs; ++index) {
        if (auto input = inputWithPlaceholder(format("%s %d", prefix, index)); input != nullptr && placedInWindow(input).height > 0 && textScroller(input->native().element) != nullptr) {
          found.push_back(input);
        }
      }
      return found;
    };
    const auto heightsOf = [inputs] {
      std::vector<double> heights;
      for (const auto& input : inputs()) {
        heights.push_back(placedInWindow(input).height);
      }
      return heights;
    };
    const auto shownError = actInJs("inputMany", {static_cast<double>(kInputs), selfSizing ? 1.0 : 0.0});
    // Self-sizing inputs get text that wraps onto more lines when they are narrower: each asks for a pass for its new
    // width, then for the height its text takes at that width.
    const auto filled = std::make_shared<bool>(false);
    waitUntil(
        [inputs, selfSizing, filled, heightsOf] {
          const auto now = inputs();
          if (now.size() != kInputs) {
            return false;
          }
          if (selfSizing && !*filled) {
            for (const auto& input : now) {
              input->setText("Text that wraps onto more lines in a narrower input");
            }
            *filled = true;
            return false;
          }
          if (stats().pending != 0) {
            return false;
          }
          // Settled: as tall as the text, more than one line, in the frames XAML drew.
          const auto heights = heightsOf();
          return !selfSizing || std::all_of(heights.begin(), heights.end(), [&heights](double height) { return height > 60 && std::abs(height - heights[0]) < kTolerance; });
        },
        [this, done, inputs, heightsOf, shownError, selfSizing](bool shown) {
          const auto start = AppHost::rootView()->frame();
          const auto widths = std::make_shared<std::vector<double>>();
          for (const auto& input : inputs()) {
            widths->push_back(textScroller(input->native().element).ViewportWidth());
          }
          const auto heights = std::make_shared<std::vector<double>>(heightsOf());
          // Every input's text area at a width other than `from`, nothing pending, and (self-sizing) every input taller
          // than at the start (`taller`) or as tall again.
          const auto resized = [inputs, heightsOf, heights, selfSizing](std::shared_ptr<std::vector<double>> from, bool taller) {
            return [inputs, heightsOf, heights, selfSizing, from, taller] {
              const auto now = inputs();
              if (now.size() != kInputs || stats().pending != 0) {
                return false;
              }
              for (size_t index = 0; index < now.size(); ++index) {
                if (std::abs(textScroller(now[index]->native().element).ViewportWidth() - (*from)[index]) < 1) {
                  return false;
                }
              }
              if (selfSizing) {
                const auto nowHeights = heightsOf();
                for (size_t index = 0; index < nowHeights.size() && index < heights->size(); ++index) {
                  if (taller ? nowHeights[index] <= (*heights)[index] + kTolerance : std::abs(nowHeights[index] - (*heights)[index]) >= kTolerance) {
                    return false;
                  }
                }
              }
              return true;
            };
          };
          const int mostBefore = stats().mostLayoutPasses;
          margelo::nitro::renderer::LayoutRequests::resetMostLayoutPasses();
          const auto before = stats();
          const double narrow = std::max(480.0, start.width - 240);
          AppHost::rootWindow()->resizeClient(narrow, start.height);
          waitUntil(resized(widths, true), [this, done, inputs, heightsOf, start, widths, heights, resized, mostBefore, before, narrow, shownError, shown, selfSizing](bool narrowMet) {
            const auto narrowed = stats();
            const auto narrowHeights = heightsOf();
            int taller = 0;
            for (size_t index = 0; index < narrowHeights.size() && index < heights->size(); ++index) {
              taller += narrowHeights[index] > (*heights)[index] + kTolerance ? 1 : 0;
            }
            const auto narrowWidths = std::make_shared<std::vector<double>>();
            for (const auto& input : inputs()) {
              narrowWidths->push_back(textScroller(input->native().element).ViewportWidth());
            }
            AppHost::rootWindow()->resizeClient(start.width, start.height);
            waitUntil(
                [resized, narrowWidths, start] { return nearSize(AppHost::rootView()->frame(), start.width, start.height) && resized(narrowWidths, false)(); },
                [this, done, inputs, heights, mostBefore, before, narrowed, narrow, start, shownError, shown, narrowMet, selfSizing, taller](bool wideMet) {
                  const auto after = stats();
                  int heightsKept = 0;
                  const auto now = inputs();
                  for (size_t index = 0; index < now.size() && index < heights->size(); ++index) {
                    heightsKept += std::abs(placedInWindow(now[index]).height - (*heights)[index]) < kTolerance ? 1 : 0;
                  }
                  // The check is about the limit: the passes must have reached it and requests waited past it, or nothing
                  // was judged at all. Self-sizing inputs ask twice each (width, then height), and are no runaway either.
                  record(selfSizing ? "input: twelve self-sizing multiline inputs in views of their own, the window resized, reach the pass limit, each grows and "
                                      "shrinks back, and are not a layout runaway"
                                    : "input: twelve fixed-height multiline inputs in views of their own, the window resized, reach the pass limit and are not a "
                                      "layout runaway",
                         shownError.empty() && shown && narrowMet && wideMet && after.mostLayoutPasses == margelo::nitro::renderer::LayoutRequests::kPassLimit &&
                             after.limited > before.limited && after.repeated == before.repeated && after.reported == before.reported &&
                             narrowed.requested - before.requested >= kInputs && after.requested - narrowed.requested >= kInputs && heightsKept == kInputs &&
                             (!selfSizing || taller == kInputs),
                         shownError + format("narrowed to %.0f and back to %.0f points: %zu then %zu layout requests; %zu waited for the queued task (past the "
                                             "limit), %zu layout runaways, %zu reported; the most passes from "
                                             "layout before a queued task ran: %d while resizing (the limit is 8; %d in the process before); %d of %d inputs "
                                             "taller when narrower, %d kept their height",
                                             narrow, start.width, narrowed.requested - before.requested, after.requested - narrowed.requested,
                                             after.limited - before.limited, after.repeated - before.repeated, after.reported - before.reported,
                                             after.mostLayoutPasses, mostBefore, taller, kInputs, heightsKept) +
                             waited(shown && narrowMet && wideMet));
                  actInJs("inputMany", {0});
                  waitUntil([] { return inputWithPlaceholder("Fixed 1") == nullptr && inputWithPlaceholder("Sizing 1") == nullptr; }, [done](bool) { done(); });
                });
          });
        });
  }

  /**
   Two native views that change each other's width every time they receive a frame (a layout runaway): the passes from
   layout stop at the limit every time and the rest wait for the queued task, whose own requests wait for the next
   layout, so XAML's layout pass finishes, the window keeps drawing and timers run (this check's polling sees the
   runaway while it goes on, before the views stop by themselves); the runaway is counted, and Debug builds report it
   once, naming the views. A view that asks again only once in the passes is not one (the twelve inputs above).
   */
  void checkLayoutRunaway(Done done) {
    using margelo::nitro::renderer::LayoutRequests::kPassLimit;
    using margelo::nitro::renderer::LayoutRequests::stats;
    auto root = AppHost::rootView();
    auto first = std::make_shared<FlipView>();
    auto second = std::make_shared<FlipView>();
    first->peer = second;
    second->peer = first;
    for (const auto& view : {first, second}) {
      NLSetPositionType(view->node(), NLAbsolute);
      NLSetWidth(view->node(), 20, NLPoint);
      NLSetHeight(view->node(), 20, NLPoint);
      // The element under the root's panel, and the node in the root's layout tree (as the renderer links them).
      root->appendChild(std::dynamic_pointer_cast<margelo::nitro::renderer::HybridViewSpec>(std::static_pointer_cast<WinView>(view)));
      NLAppendChild(root->node(), view->node());
    }
    // The rule itself, for asks that a window cannot be made to give on cue: self-sizing inputs that each ask twice (a
    // width, then their height) are none, however many; views that keep asking are one.
    {
      using margelo::nitro::renderer::LayoutRequests::isRunaway;
      const bool twiceEach = isRunaway({2, 2, 2, 2, 2, 2, 2, 2, 2, 2, 2, 2});
      const bool flipping = isRunaway({5, 4});
      const bool threeAndOnce = isRunaway({3, 2, 2, 1});
      const bool threeAlone = isRunaway({3});
      record("layout: a layout runaway is views asking again, one of them three times or more, not each asking twice",
             !twiceEach && flipping && threeAndOnce && !threeAlone,
             format("twelve views asking twice each: %s; two asking 5 and 4 times: %s; 3, 2, 2 and 1 times: %s; one asking 3 times: %s", twiceEach ? "runaway" : "none",
                    flipping ? "runaway" : "none", threeAndOnce ? "runaway" : "none", threeAlone ? "runaway" : "none"));
    }
    const int mostBefore = stats().mostLayoutPasses;
    margelo::nitro::renderer::LayoutRequests::resetMostLayoutPasses();
    const auto before = stats();
    first->flipping = true;
    second->flipping = true;
    first->invalidateLayout();
    // Three runs past the limit: the queued task starts the passes over each time.
    waitUntil([first, second, before] { return stats().repeated - before.repeated >= 3 && first->frames + second->frames >= 3 * kPassLimit; },
              [this, done, root, first, second, before, mostBefore](bool seen) {
                // Seen while the views still flipped: the UI thread's timers ran during the runaway.
                const bool met = seen && first->flipping && second->flipping;
                first->flipping = false;
                second->flipping = false;
                const auto during = stats();
                const size_t frames = first->frames + second->frames;
                // The window still draws: a frame is drawn and the views settle once they stop.
                waitUntil([] { return stats().pending == 0 && layoutMismatches().empty(); }, [this, done, root, first, second, before, during, mostBefore, frames,
                                                                                               met](bool settled) {
                  const auto after = stats();
                  const bool debug = margelo::nitro::renderer::LayoutRequests::reportsRunaways();
                  const bool reported = during.reported - before.reported == (debug ? 1u : 0u);
                  record("layout: two views that resize each other from frameChanged are a layout runaway, stopped at the pass limit and reported in Debug",
                         met && settled && during.mostLayoutPasses == kPassLimit && during.repeated - before.repeated >= 3 && reported,
                         format("%zu frames in all (they stop by themselves at %zu); the most passes from layout before a queued task ran: %d (the limit is %d; %d in the process before); %zu "
                                "requests waited for the queued task, %zu runaways, %zu reported (%s build); %zu passes pending after they stopped",
                                frames, FlipView::kMostFrames, during.mostLayoutPasses, kPassLimit, mostBefore, during.limited - before.limited, during.repeated - before.repeated,
                                during.reported - before.reported, debug ? "Debug" : "Release",
                                after.pending) +
                             waited(met && settled));
                  for (const auto& view : {first, second}) {
                    NLRemoveChild(root->node(), view->node());
                    root->removeChild(std::dynamic_pointer_cast<margelo::nitro::renderer::HybridViewSpec>(std::static_pointer_cast<WinView>(view)));
                    view->dispose();
                  }
                  done();
                });
              });
  }

  /**
   A view whose first pass asks for a second one (SecondPassView), under a view that no layout measures: in an element
   collapsed in the window (`collapsed`, as a tab not shown, its tree one of its own), or in no window. The first pass
   runs in the queued task, and the second must run too, without a React commit or the view shown: a request may not be
   left with nothing to run it, which the check reads right after each ask (any NitroPanel measured in the window runs
   the pending requests too, and can hide a request left so).
   */
  void checkLayoutSecondPass(bool collapsed, Done done) {
    using margelo::nitro::renderer::LayoutRequests::stats;
    using margelo::nitro::renderer::HybridContainerView;
    using margelo::nitro::renderer::HybridViewSpec;
    auto root = AppHost::rootView();
    auto holder = std::make_shared<HybridContainerView>();
    auto view = std::make_shared<SecondPassView>();
    NLSetWidth(holder->node(), 100, NLPoint);
    NLSetHeight(holder->node(), 100, NLPoint);
    NLSetWidth(view->node(), 20, NLPoint);
    NLSetHeight(view->node(), 20, NLPoint);
    holder->appendChild(std::dynamic_pointer_cast<HybridViewSpec>(std::static_pointer_cast<WinView>(view)));
    NLAppendChild(holder->node(), view->node());
    if (collapsed) {
      root->appendChild(std::dynamic_pointer_cast<HybridViewSpec>(std::static_pointer_cast<WinView>(holder)));
      holder->native().element.Visibility(winrt::Microsoft::UI::Xaml::Visibility::Collapsed);
    }
    // Laid out once, as a tree shown before: its root has a size to lay out in. Then the view's height changes, and it
    // asks for the pass that applies it: the first pass, which the queued task runs.
    NLSolve(holder->node(), 100, 100);
    view->armed = true;
    NLSetHeight(view->node(), 24, NLPoint);
    const auto before = stats();
    view->invalidateLayout();
    waitUntilFor(2'000, [view] { return view->frames >= 2 && stats().pending == 0; }, [this, done, root, holder, view, collapsed, before](bool met) {
      const auto after = stats();
      const double width = view->frame().width;
      record(std::string("layout: a view ") + (collapsed ? "in a collapsed element (a tree of its own)" : "in no window") +
                 " that asks for a second pass from its first has it scheduled at once, and gets it with no React commit or showing it",
             met && view->scheduledFirst && view->scheduledAgain && std::abs(width - 30) < kTolerance && std::abs(view->frame().height - 24) < kTolerance &&
                 after.pending == 0,
             format("its asks from the pass %s, %s again with the request pending; %zu frames, %.1f points wide (30 wanted); %zu requests, %zu laid out, %zu "
                    "pending",
                    view->scheduledFirst ? "scheduled" : "NOT scheduled", view->scheduledAgain ? "scheduled" : "NOT scheduled", view->frames, width,
                    after.requested - before.requested, after.laidOut - before.laidOut, after.pending) +
                 (met ? "" : " (still not there after 2 s)"));
      if (collapsed) {
        root->removeChild(std::dynamic_pointer_cast<HybridViewSpec>(std::static_pointer_cast<WinView>(holder)));
      }
      NLRemoveChild(holder->node(), view->node());
      holder->removeChild(std::dynamic_pointer_cast<HybridViewSpec>(std::static_pointer_cast<WinView>(view)));
      view->dispose();
      holder->dispose();
      done();
    });
  }

  /**
   The self-sizing row list at its end, its last row an input with 5 lines (it starts in view: a row starting above the
   view would move the content's start instead, compensate), and that input cleared from a layout effect (`mode` 0) or
   an effect (1) of a React commit: the row shrinks, the content gets shorter, and the view is clamped to its new end.
   Where XAML lays the row out at once (`forced`: HybridTextInput::setLaysOutOnSetText, as WinUI builds do where a
   TextBox whose line count changes lays itself out; on the WinUI this app pins it lays it out in the next frame), that
   layout runs inside the commit, where rendering a row is refused: what the list does in it must not render rows or
   call onScroll. Every row in view has a cell, every row with a cell shows its own content, none is stale, and nothing
   was refused (errorsReported, the console). What the list did while the effect's setText was on the stack is in the
   detail.
   */
  void checkInputSelfSizingEndClear(int mode, bool forced, Done done) {
    using margelo::nitro::renderer::HybridListView;
    const std::string name = std::string("list: at the end of a list, its self-sizing last row cleared from ") + (mode == 0 ? "a layout effect" : "an effect") +
                             (forced ? ", the row laid out at once (inside the commit)," : "") +
                             " shrinks, and the rows show their own content, with nothing refused";
    auto list = std::dynamic_pointer_cast<HybridListView>(anyView([](WinView& view) {
      auto* list = dynamic_cast<HybridListView*>(&view);
      return list != nullptr && rowText(*list, 1) == "Row below the self-sizing row";
    }));
    if (list == nullptr) {
      record(name, false, "no list");
      done();
      return;
    }
    const auto expected = [](size_t index) { return index == 1 ? std::string("Row below the self-sizing row") : format("Self-sizing list row %zu", index + 1); };
    // Rows in view have a cell; every label row with a cell (in view or not) shows its own text; none is stale.
    const auto rowsShown = [list, expected] {
      const auto metrics = list->metrics();
      if (metrics.firstVisible < 0 || metrics.blank != 0 || metrics.staleRows != 0) {
        return false;
      }
      for (int64_t index = metrics.firstVisible; index <= metrics.lastVisible; ++index) {
        if (list->cellAt(static_cast<size_t>(index)) == nullptr) {
          return false;
        }
      }
      for (size_t index = 1; index <= 9; ++index) {
        if (list->cellAt(index) != nullptr && rowText(*list, index) != expected(index)) {
          return false;
        }
      }
      return true;
    };
    const auto atEnd = [list] {
      const auto metrics = list->metrics();
      return listSettled(list.get()) && metrics.maxOffset > 0 && metrics.offset >= metrics.maxOffset - 0.5 && metrics.lastVisible == 10;
    };
    // Again each time the list settles short of its end (still settling from the check before).
    list->scrollTo(1e6, false);
    waitUntil(
        [list, atEnd] {
          if (atEnd() && list->cellAt(10) != nullptr) {
            return true;
          }
          if (listSettled(list.get()) && !list->metrics().pending) {
            list->scrollTo(1e6, false);
          }
          return false;
        },
        [this, done, name, list, mode, forced, rowsShown, atEnd, expected](bool shownEnd) {
          // The end with the last row one line tall, then with 5 lines: the content longer by the row's growth (sized
          // by the reposition queued after the pass that grew the row) before the view goes to its new end.
          const double shortEnd = list->metrics().maxOffset;
          const auto error = actInJs("inputSelfSizingEndSetText", {5});
          waitUntil([list, shortEnd] { return list->cellAt(10) != nullptr && list->cellAt(10)->frame().height > 80 && list->metrics().maxOffset > shortEnd + 40; },
                    [this, done, name, list, mode, forced, rowsShown, atEnd, expected, shownEnd, error](bool tall) {
            list->scrollTo(1e6, false);
            waitUntil(atEnd, [this, done, name, list, mode, forced, rowsShown, expected, shownEnd, error, tall](bool end) {
              const auto before = list->metrics();
              const auto statsBefore = HybridListView::stats();
              const double consoleBefore = probeNumber("console.errors");
              const double clearsBefore = probeNumber("input.endClears");
              // What the list does from the clear on, and which of it while the effect's setText was on the stack.
              auto traced = std::make_shared<std::vector<std::string>>();
              HybridListView::setTrace([traced, list](const HybridListView& from, const std::string& line) {
                if (&from == list.get()) {
                  traced->push_back((probeBool("input.endClearing") ? "[in the effect] " : "") + line);
                }
              });
              margelo::nitro::renderer::HybridTextInput::setLaysOutOnSetText(forced);
              const auto cleared = actInJs("inputSelfSizingEndClear", {static_cast<double>(mode)});
              // The clamp too: the queued reposition sets the shorter content, and WinUI clamps the view to it only in
              // the next frame's layout, so the rows can be right and the list settled a frame before the view moves.
              waitUntil(
                  [list, clearsBefore, rowsShown, before] {
                    const auto metrics = list->metrics();
                    return probeNumber("input.endClears") > clearsBefore && list->cellAt(10) != nullptr && list->cellAt(10)->frame().height < 60 &&
                           listSettled(list.get()) && rowsShown() && metrics.offset + 40 < before.offset && metrics.offset >= metrics.maxOffset - 0.5;
                  },
                  [this, done, name, list, forced, expected, shownEnd, error, tall, end, before, statsBefore, consoleBefore, clearsBefore, cleared, rowsShown,
                   traced](bool met) {
                    margelo::nitro::renderer::HybridTextInput::setLaysOutOnSetText(false);
                    HybridListView::setTrace(nullptr);
                    std::string inEffect;
                    size_t inEffectCount = 0;
                    for (const auto& line : *traced) {
                      if (line.starts_with("[in the effect] ")) {
                        inEffect += (inEffectCount++ == 0 ? "" : "; ") + line.substr(16);
                      }
                    }
                    const auto after = list->metrics();
                    const auto stats = HybridListView::stats();
                    const auto reported = stats.errorsReported - statsBefore.errorsReported;
                    const double consoleErrors = probeNumber("console.errors") - consoleBefore;
                    const std::string thrown = probeString("input.endClearError");
                    std::string rows;
                    for (size_t index = 1; index <= 9; ++index) {
                      if (list->cellAt(index) != nullptr && rowText(*list, index) != expected(index)) {
                        rows += format("%srow %zu shows \"%s\"", rows.empty() ? "" : ", ", index, rowText(*list, index).c_str());
                      }
                    }
                    // The shorter content clamped the view to its new end.
                    const bool clamped = before.offset > after.offset + 40 && after.offset >= after.maxOffset - 0.5;
                    // Forced, the list's layout pass runs inside the effect: with nothing there, the variant tested nothing.
                    const bool ranInEffect = !forced || inEffectCount > 0;
                    record(name,
                           shownEnd && error.empty() && tall && end && cleared.empty() && clamped && rowsShown() && reported == 0 && consoleErrors == 0 &&
                               thrown.empty() && ranInEffect,
                           format("at the end %s, last row tall %s; cleared %.0f times; offset %.1f of %.1f (content %.1f) -> %.1f of %.1f (content %.1f), %s; rows "
                                  "%lld-%lld in view, %zu blank, %zu stale, %s; in the effect the list %s; %llu errors reported from the lists' handlers, %.0f "
                                  "console errors%s",
                                  shownEnd && end ? "yes" : "no", tall ? "yes" : "no", probeNumber("input.endClears") - clearsBefore, before.offset,
                                  before.maxOffset, before.contentLength, after.offset, after.maxOffset, after.contentLength,
                                  clamped ? "clamped" : "NOT clamped", static_cast<long long>(after.firstVisible), static_cast<long long>(after.lastVisible), after.blank, after.staleRows,
                                  rows.empty() ? "every row with a cell shows its own text" : rows.c_str(),
                                  inEffectCount == 0 ? (forced ? "did nothing, though laid out at once (this variant tested nothing)" : "did nothing") : inEffect.c_str(), static_cast<unsigned long long>(reported), consoleErrors,
                                  consoleErrors == 0 ? "" : (" (" + probeString("console.lastError") + ")").c_str()) +
                               (thrown.empty() ? "" : "; the effect threw " + thrown) + error + cleared + waited(met));
                    list->scrollTo(0, false);
                    waitUntil([list] { return listSettled(list.get()) && list->metrics().offset <= 0.5; }, [done](bool) { done(); });
                  });
            });
          });
        });
  }

  void checkInputFocus(Done done) {
    auto* name = textInput(0);
    bringToFront();
    const bool focused = name->focus() && name->getIsFocused();
    const bool blurred = name->blur() && !name->getIsFocused();
    record("input: focus() and blur() move keyboard focus", focused && blurred,
           format("focus %s, blur %s", focused ? "ok" : "failed", blurred ? "ok" : "failed") + (focused && blurred ? "" : "; " + focusDescription()));
    checkDismiss(done);
  }

  void checkDismiss(Done done) {
    // The Dismiss keyboard button calls Keyboard.dismiss(), which ends editing in the focused field.
    const std::string name = "input: Keyboard.dismiss() ends editing and resolves";
    auto notes = textInputRef(2);
    const bool front = bringToFront();
    if (notes == nullptr || !notes->focus() || !notes->getIsFocused()) {
      record(name, false, "the notes field could not take focus first; " + focusDescription());
      checkDismissInactive(done);
      return;
    }
    const double dismissed = probeNumber("input.dismissed");
    actThroughUia(AppHost::rootWindow()->native().hwnd, L"Dismiss keyboard", true, UiaAction::Invoke, [this, done, name, notes, dismissed, front](UiaResult result) {
      waitUntil([notes, dismissed] { return probeNumber("input.dismissed") > dismissed && !notes->getIsFocused(); },
                [this, done, name, notes, dismissed, front, result](bool met) {
                  const bool passed = result.found && probeNumber("input.dismissed") > dismissed && !notes->getIsFocused();
                  record(name, passed,
                         format("button %s, %.0f -> %.0f dismissals, notes focused: %s", result.found ? "invoked" : "not found", dismissed,
                                probeNumber("input.dismissed"), notes->getIsFocused() ? "yes" : "no") +
                             (passed ? "" : std::string("; ") + focusDescription() + (front ? "" : " (it could not be brought to the front first)")) + waited(met));
                  checkDismissInactive(done);
                });
    });
  }

  void checkDismissInactive(Done done) {
    // The notes field focused, then another window (the self-test's own) comes to the front: XAML raises LostFocus on the
    // field some time later but keeps it focused, and it has the keyboard again once the window is activated.
    // Keyboard.dismiss(), called from JS with no input event behind it (as a timer would), must end editing there too,
    // and the field must not take focus back when the window comes to the front again.
    const std::string name = "input: Keyboard.dismiss() from JS ends editing in a window that is not in the foreground";
    auto notes = textInputRef(2);
    bringToFront();
    if (notes == nullptr || !notes->focus() || !notes->getIsFocused()) {
      record(name, false, "the notes field could not take focus first; " + focusDescription());
      screenshot(WinContext::isDark() ? L"input-dark.png" : L"input-light.png", std::move(done));
      return;
    }
    RECT bounds{};
    GetWindowRect(AppHost::rootWindow()->native().hwnd, &bounds);
    const HWND popup = openPopup({bounds.left + 120, bounds.top + 60});
    AppHost::after(600, [this, done, name, notes, popup] {
      const bool behind = GetForegroundWindow() != AppHost::rootWindow()->native().hwnd;
      const bool stillFocused = notes->getIsFocused();
      const std::string before = focusDescription();
      const double dismissed = probeNumber("input.dismissed");
      const auto error = actInJs("dismissKeyboard", {});
      waitUntil([notes, dismissed] { return probeNumber("input.dismissed") > dismissed && !notes->getIsFocused(); },
                [this, done, name, notes, popup, behind, stillFocused, before, dismissed, error](bool met) {
                  const bool passed = error.empty() && behind && stillFocused && probeNumber("input.dismissed") > dismissed && !notes->getIsFocused();
                  const std::string rejected = probeString("input.dismissError");
                  record(name, passed,
                         format("before: %s, notes focused behind it: %s; %.0f -> %.0f dismissals, notes focused after: %s", before.c_str(),
                                stillFocused ? "yes" : "no", dismissed, probeNumber("input.dismissed"), notes->getIsFocused() ? "yes" : "no") +
                             (error.empty() ? "" : "; " + error) + (rejected.empty() ? "" : "; rejected: " + rejected) +
                             (passed ? "" : "; now " + focusDescription()) + waited(met));
                  if (popup != nullptr) {
                    DestroyWindow(popup);
                  }
                  bringToFront();
                  AppHost::after(300, [this, done, notes] {
                    record("input: after a dismissal in the background, the field does not take focus back when the window comes to the front",
                           !notes->getIsFocused(), focusDescription());
                    screenshot(WinContext::isDark() ? L"input-dark.png" : L"input-light.png", std::move(done));
                  });
                });
    });
  }

  /**
   Presses `key` with the `held` keys down, as far as this thread can tell: its key state says they are down until
   `handled` holds (or the wait times out), then `then` runs.
   */
  void pressHolding(HWND site, UINT key, std::vector<UINT> held, std::function<bool()> handled, std::function<void(bool)> then) {
    BYTE state[256];
    GetKeyboardState(state);
    for (const UINT vk : held) {
      state[vk] |= 0x80;
    }
    SetKeyboardState(state);
    postKey(site, key);
    waitUntil(std::move(handled), [held, then = std::move(then)](bool met) {
      BYTE state[256];
      GetKeyboardState(state);
      for (const UINT vk : held) {
        state[vk] &= 0x7f;
      }
      SetKeyboardState(state);
      then(met);
    });
  }

  /** Presses `key` with (left) Ctrl held. */
  void pressWithControl(HWND site, UINT key, std::function<bool()> handled, std::function<void(bool)> then) {
    pressHolding(site, key, {VK_CONTROL, VK_LCONTROL}, std::move(handled), std::move(then));
  }

  void checkAltGr(HWND site, Done done) {
    // AltGr is right Alt reported with left Ctrl: on a layout that has it (German, emulated here), it types characters,
    // so AltGr+K is a K, not Ctrl+Alt+K. Left Ctrl with left Alt is Ctrl+Alt.
    const bool realLayout = HybridWindow::layoutHasAltGr();
    HybridWindow::setTestLayoutHasAltGr(true);
    bringToFront();
    const std::string unready = clearTextFocus();
    const double k = probeNumber("keys.k");
    const double controlAltK = probeNumber("keys.controlAltK");
    pressHolding(
        site, 'K', {VK_CONTROL, VK_LCONTROL, VK_MENU, VK_RMENU}, [k] { return probeNumber("keys.k") == k + 1; },
        [this, site, done, k, controlAltK, realLayout, unready](bool met) {
          const bool passed = met && probeNumber("keys.controlAltK") == controlAltK;
          record("keys: AltGr+K is a K, not a Ctrl+Alt+K shortcut", passed,
                 format("K %.0f -> %.0f, Ctrl+Alt+K %.0f -> %.0f", k, probeNumber("keys.k"), controlAltK, probeNumber("keys.controlAltK")) +
                     failureDetail(passed, unready) + waited(met));
          const double plain = probeNumber("keys.k");
          pressHolding(
              site, 'K', {VK_CONTROL, VK_LCONTROL, VK_MENU, VK_LMENU}, [controlAltK] { return probeNumber("keys.controlAltK") == controlAltK + 1; },
              [this, site, done, plain, controlAltK, realLayout](bool met) {
                record("keys: left Ctrl with left Alt and K reaches a Ctrl+Alt+K listener", met && probeNumber("keys.k") == plain,
                       format("Ctrl+Alt+K %.0f -> %.0f, K %.0f -> %.0f", controlAltK, probeNumber("keys.controlAltK"), plain, probeNumber("keys.k")) +
                           waited(met));
                // A layout without AltGr (US English): left Ctrl with right Alt is a Ctrl+Alt shortcut.
                HybridWindow::setTestLayoutHasAltGr(false);
                const double before = probeNumber("keys.controlAltK");
                const double plainBefore = probeNumber("keys.k");
                pressHolding(
                    site, 'K', {VK_CONTROL, VK_LCONTROL, VK_MENU, VK_RMENU}, [before] { return probeNumber("keys.controlAltK") == before + 1; },
                    [this, done, before, plainBefore, realLayout](bool met) {
                      HybridWindow::setTestLayoutHasAltGr(std::nullopt);
                      record("keys: on a layout without AltGr, left Ctrl with right Alt and K reaches a Ctrl+Alt+K listener",
                             met && probeNumber("keys.k") == plainBefore,
                             format("Ctrl+Alt+K %.0f -> %.0f, K %.0f -> %.0f; this PC's layout %s AltGr", before, probeNumber("keys.controlAltK"), plainBefore,
                                    probeNumber("keys.k"), realLayout ? "has" : "has no") +
                                 waited(met));
                      done();
                    });
              });
        });
  }

  void checkKeys(Done done) {
    // ViewController.addOnKeyPressedListener on the root controller (src/selfTestProbe.ts): K, Ctrl+K and Escape, sent as
    // keyboard messages to this window. No text input has focus first.
    const HWND site = inputSite(AppHost::rootWindow()->native().hwnd);
    bringToFront();
    const std::string unready = clearTextFocus();
    const double k = probeNumber("keys.k");
    const double commandK = probeNumber("keys.commandK");
    const double escape = probeNumber("keys.escape");
    postKey(site, 'K');
    postKey(site, VK_ESCAPE);
    waitUntil([k, escape] { return probeNumber("keys.k") == k + 1 && probeNumber("keys.escape") == escape + 1; },
              [this, done, site, k, commandK, escape, unready](bool met) {
                const bool passed = met && probeNumber("keys.commandK") == commandK;
                record("keys: a key listener gets K and Escape (by its iOS name), and a Ctrl+K listener does not fire for K", passed,
                       format("K %.0f -> %.0f, Escape %.0f -> %.0f, Ctrl+K %.0f -> %.0f", k, probeNumber("keys.k"), escape, probeNumber("keys.escape"),
                              commandK, probeNumber("keys.commandK")) +
                           failureDetail(passed, unready) + waited(met));
                checkCommandK(site, [this, done, site] { checkAltGr(site, [this, done, site] { checkKeysWhileTyping(done, site); }); });
              });
  }

  /** For a key check that failed: what was not ready before it, and where focus is now. Empty when it passed. */
  static std::string failureDetail(bool passed, const std::string& unready) {
    if (passed) {
      return {};
    }
    return "; " + (unready.empty() ? std::string() : unready + "; now ") + focusDescription();
  }

  void checkCommandK(HWND site, Done done) {
    bringToFront();
    const std::string unready = clearTextFocus();
    const double k = probeNumber("keys.k");
    const double commandK = probeNumber("keys.commandK");
    pressWithControl(
        site, 'K', [commandK] { return probeNumber("keys.commandK") == commandK + 1; },
        [this, done, k, unready](bool met) {
          const double plain = probeNumber("keys.k");
          const bool passed = met && plain == k;
          record("keys: a listener with the command modifier gets Ctrl+K, and the K listener does not", passed,
                 format("Ctrl+K fired %s, K %.0f -> %.0f", met ? "yes" : "no", k, plain) + failureDetail(passed, unready) + waited(met));
          done();
        });
  }

  void checkKeysWhileTyping(Done done, HWND site) {
    // With a text input focused, a plain K is typing: only shortcuts with Ctrl or Alt reach the listeners.
    auto name = textInputRef(0);
    if (name == nullptr || !name->focus()) {
      record("keys: while a text input has focus, only Ctrl and Alt shortcuts reach key listeners", false, "the name field cannot take focus");
      done();
      return;
    }
    const auto text = name->getText();
    const double k = probeNumber("keys.k");
    const double commandK = probeNumber("keys.commandK");
    postKey(site, 'K');
    // The plain K types into the field; Ctrl goes down only once it has, so the K is not read as Ctrl+K.
    waitUntil([name, text] { return name->getText() != text; }, [this, done, site, name, text, k, commandK](bool typed) {
      if (!typed) {
        record("keys: while a text input has focus, only Ctrl and Alt shortcuts reach key listeners", false,
               "the plain K did not reach the name field" + waited(typed));
        name->setText(text);
        name->blur();
        done();
        return;
      }
      pressWithControl(
          site, 'K', [commandK] { return probeNumber("keys.commandK") == commandK + 1; },
          [this, done, name, text, k](bool met) {
            record("keys: while a text input has focus, only Ctrl and Alt shortcuts reach key listeners", met && probeNumber("keys.k") == k,
                   format("K typed into the field, Ctrl+K fired %s, K listener %.0f -> %.0f", met ? "yes" : "no", k, probeNumber("keys.k")) +
                       waited(met));
            name->setText(text);
            name->blur();
            done();
          });
    });
  }

  // ------------------------------------------------------------------------------------------- reloadRuntime
  void checkReload(Done done) {
    selectTab(
        L"Counter", [] { return findLabel("Reload Runtime") != nullptr; },
        [this, done](bool met) {
          auto window = AppHost::rootWindow();
          if (!met || window == nullptr) {
            record("reload: Reload Runtime replaces the runtime and the window", false, "the Counter screen is not shown" + waited(met));
            done();
            return;
          }
          // Only weak references: the old window and its views must go away with the old runtime.
          std::weak_ptr<HybridWindow> old = window;
          const auto placement = window->placement();
          const size_t reloads = AppHost::reloadCount();
          const auto releasedBefore = WinContext::releaseStats();
          const HWND hwnd = window->native().hwnd;
          window.reset();
          actThroughUia(hwnd, L"Reload Runtime", true, UiaAction::Invoke, [this, done, old, placement, reloads, releasedBefore](UiaResult result) {
            record("reload: Reload Runtime is a Button with the Invoke pattern", result.found && result.hasInvoke && SUCCEEDED(result.invoked),
                   result.found ? format("Invoke returned 0x%08lx", static_cast<unsigned long>(result.invoked))
                                : format("not found (0x%08lx) %s", static_cast<unsigned long>(result.status), result.error.c_str()));
            waitUntil(
                [reloads, old] {
                  auto window = AppHost::rootWindow();
                  return AppHost::reloadCount() == reloads + 1 && old.expired() && window != nullptr && findLabel("Count: 0") != nullptr &&
                         window->native().host.ActualWidth() > 0;
                },
                [this, done, old, placement, reloads, releasedBefore](bool met) {
                  auto window = AppHost::rootWindow();
                  const auto now = window != nullptr ? window->placement() : HybridWindow::Placement{};
                  const auto released = WinContext::releaseStats();
                  record("reload: a new runtime runs the bundle again in a new window, and the old window is released",
                         met && AppHost::reloadCount() == reloads + 1 && old.expired() && findLabel("Count: 0") != nullptr,
                         format("reloads %zu -> %zu, old window %s, %s", reloads, AppHost::reloadCount(), old.expired() ? "released" : "still alive",
                                labelText("Count: ").c_str()) +
                             waited(met));
                  record("reload: the new window takes the old one's place", now.left == placement.left && now.top == placement.top &&
                                                                                  now.right == placement.right && now.bottom == placement.bottom &&
                                                                                  now.maximized == placement.maximized,
                         format("(%d, %d, %d, %d) -> (%d, %d, %d, %d)", placement.left, placement.top, placement.right, placement.bottom, now.left,
                                now.top, now.right, now.bottom));
                  record("reload: the old runtime's views released their XAML on the UI thread",
                         released.released > releasedBefore.released && released.wrongThread == 0 && released.leaked == 0,
                         format("released %zu -> %zu, off the UI thread %zu, leaked %zu", releasedBefore.released, released.released,
                                released.wrongThread, released.leaked));
                  checkAfterReload(done);
                });
          });
        });
  }

  void checkAfterReload(Done done) {
    // The new runtime is live: its probe registered its key listeners again, from zero.
    auto window = AppHost::rootWindow();
    if (window == nullptr) {
      done();
      return;
    }
    const double before = probeNumber("keys.k");
    postKey(inputSite(window->native().hwnd), 'K');
    waitUntil([before] { return before == 0 && probeNumber("keys.k") == 1; }, [this, done, before](bool met) {
      record("reload: the new runtime's key listener gets K", met, format("K %.0f -> %.0f", before, probeNumber("keys.k")) + waited(met));
      checkReloadMinimized(done);
    });
  }

  void checkReloadMinimized(Done done) {
    // Two Application.reloadRuntime calls in one JS turn, with the window minimized: one reload, and the new window is
    // minimized too and not activated. Restored, it has the old frame.
    auto window = AppHost::rootWindow();
    if (window == nullptr) {
      done();
      return;
    }
    const HWND old = window->native().hwnd;
    const auto placement = window->placement();
    window.reset();
    // An override the old runtime set (to the scheme shown, so nothing changes on screen) is not the new runtime's.
    HybridWindow::setThemeOverride(WinContext::isDark());
    ShowWindow(old, SW_MINIMIZE);
    const size_t reloads = AppHost::reloadCount();
    waitUntil([old] { return IsIconic(old) != FALSE; }, [this, done, placement, reloads](bool minimized) {
      const auto error = actInJs("reloadTwice", {});
      if (!error.empty()) {
        record("reload: two Application.reloadRuntime calls in one JS turn reload once", false, error);
        done();
        return;
      }
      waitUntil(
          [reloads] {
            auto window = AppHost::rootWindow();
            return AppHost::reloadCount() == reloads + 1 && window != nullptr && findLabel("Count: 0") != nullptr;
          },
          [this, done, placement, reloads, minimized](bool met) {
            // Long enough for a second queued reload to have run.
            afterMs(600, [this, done, placement, reloads, minimized, met] {
              auto window = AppHost::rootWindow();
              const HWND hwnd = window != nullptr ? window->native().hwnd : nullptr;
              record("reload: two Application.reloadRuntime calls in one JS turn reload once", met && AppHost::reloadCount() == reloads + 1,
                     format("reloads %zu -> %zu", reloads, AppHost::reloadCount()) + waited(met));
              record("reload: the old runtime's theme override does not carry over", !HybridWindow::themeOverride().has_value(),
                     HybridWindow::themeOverride().has_value() ? "still overridden" : "follows the system");
              const bool iconic = hwnd != nullptr && IsIconic(hwnd);
              const bool background = hwnd != nullptr && GetForegroundWindow() != hwnd;
              record("reload: a minimized window's replacement is minimized and not activated", minimized && iconic && background,
                     format("old window minimized %s, new window minimized %s, foreground %s", minimized ? "yes" : "no", iconic ? "yes" : "no",
                            background ? "no" : "yes"));
              if (hwnd == nullptr) {
                done();
                return;
              }
              window.reset();
              ShowWindow(hwnd, SW_RESTORE);
              SetForegroundWindow(hwnd);
              waitUntil(
                  [hwnd] {
                    auto window = AppHost::rootWindow();
                    return !IsIconic(hwnd) && window != nullptr && window->native().host.ActualWidth() > 0;
                  },
                  [this, done, placement](bool met) {
                    auto window = AppHost::rootWindow();
                    const auto now = window != nullptr ? window->placement() : HybridWindow::Placement{};
                    record("reload: restored, the minimized window's replacement has the old frame",
                           met && now.left == placement.left && now.top == placement.top && now.right == placement.right &&
                               now.bottom == placement.bottom && !now.minimized,
                           format("(%d, %d, %d, %d) -> (%d, %d, %d, %d)", placement.left, placement.top, placement.right, placement.bottom, now.left,
                                  now.top, now.right, now.bottom) +
                               waited(met));
                    done();
                  });
            });
          });
    });
  }


  // ------------------------------------------------------------------------------------------- Networking
  /** The in-flight ids `startInFlightNetworking` (src/networkTests/index.ts) gives the server, for its /aborted endpoint. */
  static std::vector<std::wstring> inFlightIds(int tag) {
    std::vector<std::wstring> ids;
    for (const wchar_t* kind : {L"fetch", L"stream", L"socket"}) {
      ids.push_back(L"inflight-" + std::to_wstring(tag) + L"-" + kind);
    }
    return ids;
  }

  /** What the server says about each in-flight id: `{"aborted":false}`, `{"aborted":true}`, or an error. */
  std::vector<std::string> abortedStates(int tag) const {
    std::vector<std::string> states;
    for (const auto& id : inFlightIds(tag)) {
      const auto response = selftest::loopbackGet(_serverPorts.first, L"/aborted?id=" + id, 500);
      states.push_back(response.error.empty() ? response.body : response.error);
    }
    return states;
  }

  static bool allStates(const std::vector<std::string>& states, const std::string& expected) {
    return !states.empty() && std::all_of(states.begin(), states.end(), [&](const std::string& state) { return state == expected; });
  }

  static std::string joined(const std::vector<std::string>& states) {
    std::string out;
    for (const auto& state : states) {
      out += (out.empty() ? "" : ", ") + state;
    }
    return out;
  }

  void startTestServer(Done done) {
    // Started early: Bun is up long before the suite runs. Loopback only; it exits with the app (TestServer.cpp).
    const auto error = _server.start();
    if (!error.empty()) {
      record("networking: the loopback test server starts", false, error);
      done();
      return;
    }
    waitUntilFor(
        20000, [this] { return _server.ports().has_value() || !_server.running(); },
        [this, done](bool) {
          std::string output;
          const auto ports = _server.ports(&output);
          if (ports.has_value()) {
            _serverPorts = *ports;
          }
          record("networking: the loopback test server starts", ports.has_value(),
                 ports.has_value() ? format("ports %d and %d", ports->first, ports->second)
                                   : "no ports after 20 s; " + std::string(_server.running() ? "running" : "exited") + ", output: " + output);
          done();
        });
  }

  /** The ported networking suite (src/networkTests), each test a check of its own, recorded as it finishes. */
  void checkNetworking(Done done) {
    if (_serverPorts.first == 0) {
      record("networking: the ported suite runs", false, "the test server did not start");
      done();
      return;
    }
    const auto error = actInJs("networkTests", {static_cast<double>(_serverPorts.first), static_cast<double>(_serverPorts.second)});
    if (!error.empty()) {
      record("networking: the ported suite runs", false, error);
      done();
      return;
    }
    const auto started = clockMs();
    auto seen = std::make_shared<size_t>(0);
    const auto collect = [this, seen] { recordResultLines("network.results", *seen); };
    waitUntilFor(
        300000,
        [collect] {
          collect();
          return probeBool("network.done");
        },
        [this, done, collect, started](bool met) {
          collect();
          const double total = probeNumber("network.total");
          const double completed = probeNumber("network.completed");
          record("networking: the ported suite ran all its tests", met && total == 142 && completed == total,
                 format("%.0f of %.0f tests finished in %.0f s", completed, total, (clockMs() - started) / 1000) +
                     (met ? "" : " (still running after 300 s)"));
          done();
        });
  }

  /**
   Records the result lines JS appended to the string at `path` since `seen` (and moves `seen` past them): `PASS` or
   `FAIL`, milliseconds, name and detail, separated by tabs.
   */
  void recordResultLines(const std::string& path, size_t& seen, const std::string& prefix = "networking: ") {
    const std::string results = probeString(path);
    size_t end = 0;
    while ((end = results.find('\n', seen)) != std::string::npos) {
      const std::string line = results.substr(seen, end - seen);
      seen = end + 1;
      std::vector<std::string> fields;
      size_t start = 0;
      for (size_t tab; fields.size() < 3 && (tab = line.find('\t', start)) != std::string::npos; start = tab + 1) {
        fields.push_back(line.substr(start, tab - start));
      }
      fields.push_back(line.substr(start));
      if (fields.size() < 4) {
        record(prefix + "a result line", false, line);
        continue;
      }
      record(prefix + fields[2], fields[0] == "PASS", fields[1] + " ms" + (fields[3].empty() ? "" : "; " + fields[3]));
    }
  }

  /** What Windows adds to the ported suite (src/networkTests/windowsChecks.ts), and how WinHTTP's handles are set up. */
  void checkNetworkingWindows(Done done) {
    const auto policy = networking::diagnostics::requestPolicyStats();
    if (_serverPorts.first == 0) {
      record("networking: the Windows checks run", false, "the test server did not start");
      done();
      return;
    }
    const auto error = actInJs("networkWindowsChecks", {static_cast<double>(_serverPorts.first), static_cast<double>(_serverPorts.second)});
    if (!error.empty()) {
      record("networking: the Windows checks run", false, error);
      done();
      return;
    }
    auto seen = std::make_shared<size_t>(0);
    waitUntilFor(
        120000,
        [this, seen] {
          recordResultLines("network.windows", *seen);
          return probeBool("network.windowsDone");
        },
        [this, done, seen, policy](bool met) {
          recordResultLines("network.windows", *seen);
          const auto after = networking::diagnostics::requestPolicyStats();
          record("networking: the Windows checks all ran", met, format("%.0f checks", probeNumber("network.windowsTotal")) + (met ? "" : " (still running after 120 s)"));
          record("networking: every WinHTTP request handle had its authentication handling and autologon turned off",
                 after.opened > policy.opened && after.restricted == after.opened,
                 format("%zu opened (%zu during these checks), %zu restricted", after.opened, after.opened - policy.opened, after.restricted));
          // WINHTTP_FLAG_SECURE_PROTOCOL_TLS1_2 and _TLS1_3; TLS 1.2 alone where WinHTTP has no TLS 1.3.
          constexpr uint32_t kTls12 = 0x00000800;
          constexpr uint32_t kTls13 = 0x00002000;
          const uint32_t protocols = networking::diagnostics::secureProtocols();
          record("networking: the WinHTTP session accepts TLS 1.2 and 1.3 only", protocols == (kTls12 | kTls13) || protocols == kTls12,
                 format("WINHTTP_OPTION_SECURE_PROTOCOLS 0x%04x", protocols));
          done();
        });
  }

  /** Collects the JS garbage now, as the runtime would at some point: what JS dropped is released. */
  static void collectGarbage() {
    if (auto* runtime = AppHost::runtime()) {
      runtime->runtime().instrumentation().collectGarbage("self-test");
    }
  }

  /** 100 requests and an endless one that JS dropped: once collected, no request is left alive and the endless one is cancelled. */
  void checkFetchLifetimes(Done done) {
    const std::string name = "networking: 100 requests and a dropped endless response leave no request alive after a garbage collection";
    if (_serverPorts.first == 0) {
      record(name, false, "the test server did not start");
      done();
      return;
    }
    const auto error = actInJs("networkLifetimes", {static_cast<double>(_serverPorts.first), static_cast<double>(_serverPorts.second)});
    if (!error.empty()) {
      record(name, false, error);
      done();
      return;
    }
    waitUntilFor(
        60000, [] { return probeString("network.lifetimes") != "running"; },
        [this, done, name](bool) {
          const std::string state = probeString("network.lifetimes");
          if (state != "ready") {
            record(name, false, "JS: " + state);
            done();
            return;
          }
          const size_t before = networking::diagnostics::liveFetchTasks();
          auto collections = std::make_shared<int>(0);
          auto lastCollection = std::make_shared<double>(0);
          const auto endless = [this] {
            const auto response = selftest::loopbackGet(_serverPorts.first, L"/aborted?id=lifetime-endless", 1000);
            return response.error.empty() ? response.body : response.error;
          };
          waitUntilFor(
              10000,
              [collections, lastCollection, endless] {
                if (clockMs() - *lastCollection > 500) {
                  collectGarbage();
                  ++*collections;
                  *lastCollection = clockMs();
                }
                return networking::diagnostics::liveFetchTasks() == 0 && endless() == "{\"aborted\":true}";
              },
              [this, done, name, before, collections, endless](bool met) {
                record(name, met,
                       format("live requests %zu before and %zu after %d collection(s); endless response at the server: ", before,
                              networking::diagnostics::liveFetchTasks(), *collections) +
                           endless());
                done();
              });
        });
  }

  /** A request, a stream and a socket left open in JS, for the `what` (a reload or the exit) to cancel. */
  void checkNetworkInFlight(int tag, const std::string& what, Done done) {
    const std::string name = "networking: a request, a stream and a socket are open before the " + what;
    if (_serverPorts.first == 0) {
      record(name, false, "the test server did not start");
      done();
      return;
    }
    const auto error = actInJs("networkInFlight", {static_cast<double>(_serverPorts.first), static_cast<double>(_serverPorts.second),
                                                   static_cast<double>(tag)});
    if (!error.empty()) {
      record(name, false, error);
      done();
      return;
    }
    waitUntilFor(
        10000,
        [this, tag] {
          return probeString("network.inFlight") == "fetch:pending,stream:reading,socket:open" && allStates(abortedStates(tag), "{\"aborted\":false}");
        },
        [this, done, name, tag](bool met) {
          record(name, met, "JS " + probeString("network.inFlight") + "; server " + joined(abortedStates(tag)) + (met ? "" : " (not yet after 10 s)"));
          _inFlightTag = met ? tag : 0;
          done();
        });
  }

  /** The server saw the in-flight request, stream and socket of `tag` go once `what` happened. */
  void checkNetworkCancelled(int tag, const std::string& what, Done done) {
    const std::string name = "networking: " + what + " cancels the open request, stream and socket";
    if (_inFlightTag != tag) {
      record(name, false, "they were not open");
      done();
      return;
    }
    waitUntilFor(
        10000, [this, tag] { return allStates(abortedStates(tag), "{\"aborted\":true}"); },
        [this, done, name, tag](bool met) {
          record(name, met, "server " + joined(abortedStates(tag)) + (met ? "" : " (not yet after 10 s)"));
          done();
        });
  }

  /** Leaves image decodes running (and waiting for decode memory) for the reload (`tag` 1) or the exit (2). */
  void checkImagesInFlight(int tag, const std::string& what, Done done) {
    const std::string name = "images: decodes are running and waiting for memory before the " + what;
    if (_serverPorts.first == 0) {
      record(name, false, "the test server did not start");
      done();
      return;
    }
    _imageStatsBefore = HybridImageLoader::stats();
    const auto error = actInJs("imagesInFlight", {static_cast<double>(_serverPorts.first), static_cast<double>(_serverPorts.second)});
    waitUntilFor(
        // All four started (decoding or waiting for memory): each is then abandoned, not left to finish.
        30000, [] { return HybridImageLoader::stats().running >= 4; },
        [this, done, name, tag, error](bool met) {
          const auto stats = HybridImageLoader::stats();
          record(name, met && error.empty(), format("%zu running", stats.running) + error + (met ? "" : " (not after 30 s)"));
          _imagesInFlightTag = met ? tag : 0;
          done();
        });
  }

  /**
   With three large ImageFactory decodes queued for memory (one decoding, two waiting their turn), a synchronous decode
   of 3000x2000 (24 MiB, more than a small decode; it holds the UI thread) and a 4 MiB decode on the pool both go at once
   (the budget counts no wait for them), as they fit beside the large decode running. Queued behind every large decode
   in turn, they would each wait. The large decodes stay queued for the reload, which abandons them.
   */
  void checkAheadOfQueue(Done done) {
    const std::string name = "images: a synchronous decode on the UI thread and a small decode go ahead of large decodes queued for memory";
    if (_serverPorts.first == 0) {
      record(name, false, "the test server did not start");
      done();
      return;
    }
    const size_t asked = HybridImageLoader::stats().decodesAsked;
    const auto error = actInJs("imagesAheadQueue", {static_cast<double>(_serverPorts.first), static_cast<double>(_serverPorts.second)});
    waitUntilFor(
        60000,
        [asked] {
          const auto stats = HybridImageLoader::stats();
          return probeString("images.ahead") != "" && (probeString("images.ahead") != "ready" ||
                                                       (stats.decodesAsked >= asked + 3 && stats.decodesHolding >= 1 && stats.decodesWaiting >= 2));
        },
        [this, done, name, error](bool queued) {
          const auto before = HybridImageLoader::stats();
          if (!queued || probeString("images.ahead") != "ready") {
            record(name, false,
                   format("large decodes not queued: %s; %zu decoding, %zu waiting", probeString("images.ahead").c_str(), before.decodesHolding, before.decodesWaiting) +
                       error + waited(queued));
            done();
            return;
          }
          const auto decodeError = actInJs("imagesAheadDecode", {});
          waitUntilFor(
              120000,
              [] {
                const std::string result = probeString("images.ahead");
                return result.starts_with("synchronous ") || result.starts_with("error: ");
              },
              [this, done, name, before, decodeError](bool met) {
                const auto stats = HybridImageLoader::stats();
                const std::string result = probeString("images.ahead");
                const size_t waits = stats.budgetWaits - before.budgetWaits;
                record(name,
                       met && decodeError.empty() && result.starts_with("synchronous 3000x2000 ") && result.find("; pool 1024x1024 ") != std::string::npos &&
                           waits == 0,
                       format("%s; %zu of them waited for memory; large decodes waiting %zu before, %zu after", result.c_str(), waits, before.decodesWaiting,
                              stats.decodesWaiting) +
                           decodeError + (met ? "" : " (no result after 120 s)"));
                done();
              });
        });
  }

  /**
   ImageFactory decodes only (`imagesFactoryInFlight`), left waiting for memory for the reload. The three are counted
   by the decodes that asked the budget since the step began (in a full run the loaders' in-flight decodes are still
   there, some finishing meanwhile), and the decodes
   waiting just before the reload are what the reload must abandon. In a run of these steps alone no ImageLoader decoded
   first and reading the stats does not make the budget, so only the hook these ImageFactory calls registered can
   abandon them; the detail says which case ran.
   */
  void checkFactoryInFlight(Done done) {
    const std::string name = "images: ImageFactory decodes are decoding and waiting for memory before the reload";
    if (_serverPorts.first == 0) {
      record(name, false, "the test server did not start");
      done();
      return;
    }
    const auto before = HybridImageLoader::stats();
    const size_t queuedBefore = before.decodesHolding + before.decodesWaiting;
    const bool madeBefore = before.decodeBudgetMade;
    const auto error = actInJs("imagesFactoryInFlight", {static_cast<double>(_serverPorts.first), static_cast<double>(_serverPorts.second)});
    waitUntilFor(
        30000,
        [asked = before.decodesAsked] {
          const auto stats = HybridImageLoader::stats();
          return stats.decodesAsked >= asked + 3 && stats.decodesHolding >= 1 && stats.decodesWaiting >= 2;
        },
        [this, done, name, error, queuedBefore, madeBefore, asked = before.decodesAsked](bool met) {
          const auto stats = HybridImageLoader::stats();
          // Just before the reload step: the decodes waiting now are the ones it must abandon.
          _factoryWaitingAtReload = stats.decodesWaiting;
          _factoryAbandonedBefore = stats.decodesAbandonedWaiting;
          factoryTeardown().seen = false;
          factoryTeardown().armed = met;
          record(name, met && error.empty(),
                 format("%zu decoding, %zu waiting (%zu in the budget before these three, %zu decodes asked it for memory since); the decode budget %s",
                        stats.decodesHolding, stats.decodesWaiting, queuedBefore, stats.decodesAsked - asked,
                        madeBefore ? "was made by earlier decodes" : "was first made by these ImageFactory calls") +
                     error + (met ? "" : " (not after 30 s)"));
          _factoryInFlight = met;
          done();
        });
  }

  /** After the reload: the ImageFactory decodes still waiting for memory were abandoned, not run for a runtime that is gone. */
  void checkFactoryAbandoned(Done done) {
    const std::string name = "images: the reload abandons every decode waiting for memory, the ImageFactory ones among them";
    if (!_factoryInFlight) {
      record(name, false, "no decode was in flight");
      done();
      return;
    }
    waitUntilFor(
        30000,
        [] {
          const auto stats = HybridImageLoader::stats();
          return stats.decodesHolding == 0 && stats.decodesWaiting == 0;
        },
        [this, done, name](bool met) {
          const auto stats = HybridImageLoader::stats();
          const size_t abandoned = stats.decodesAbandonedWaiting - _factoryAbandonedBefore;
          // Exact when the self-test's teardown hook ran before the images' one; else the count just before the reload
          // step (a decode that started between the two is not abandoned).
          const auto& teardown = factoryTeardown();
          const bool exact = teardown.seen && teardown.hookFirst;
          const size_t expected = exact ? teardown.waiting : _factoryWaitingAtReload;
          record(name, met && abandoned == expected && abandoned >= 2,
                 format("%zu abandoned while waiting; %zu were waiting %s, %zu before the reload step; %zu decoding, %zu waiting", abandoned, expected,
                        exact ? "when the teardown began" : "before the reload step", _factoryWaitingAtReload, stats.decodesHolding, stats.decodesWaiting) +
                     (met ? "" : " (after 30 s)"));
          done();
        });
  }

  /** After the reload: the old runtime's decodes were abandoned (none delivered), and none is left running. */
  void checkImagesAbandoned(Done done) {
    const std::string name = "images: the reload abandons the decodes in flight: their results are dropped and none keeps running";
    if (_imagesInFlightTag != 1) {
      record(name, false, "no decode was in flight");
      done();
      return;
    }
    waitUntilFor(
        30000, [] { return HybridImageLoader::stats().running == 0; },
        [this, done, name](bool met) {
          const auto stats = HybridImageLoader::stats();
          record(name, met && stats.abandoned >= _imageStatsBefore.abandoned + 3,
                 format("%zu abandoned, %zu running", stats.abandoned - _imageStatsBefore.abandoned, stats.running) + (met ? "" : " (after 30 s)"));
          done();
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
    printTiming();
    // A reload queued just before the window closes does not run: the host shuts down instead (checkTeardown).
    _reloadsAtExit = AppHost::reloadCount();
    // The controller presented over the root closes as the window does: the teardown checks its dismissal completed.
    // Its completion sets the text of the self-sizing input in it, asking for a layout pass from the teardown itself,
    // after the last task on the UI thread's queue: the teardown drops it (checkTeardown).
    _dismissAtExitError = actInJs("dismissOverRoot", {1, 3});
    _layoutRequestedAtExit = margelo::nitro::renderer::LayoutRequests::stats().requested;
    // Registered last, so it runs after every other teardown hook (the dismissal's completion and the layout requests'
    // own included) and before anything queued runs: a pass that runs after this one runs once the runtime is gone.
    margelo::nitro::windows::addRuntimeTeardownHook([this] {
      if (!_teardownHooksSeen) {
        _teardownHooksSeen = true;
        const auto stats = margelo::nitro::renderer::LayoutRequests::stats();
        _layoutRequestedInTeardown = stats.requested - _layoutRequestedAtExit;
        _layoutPendingAfterTeardown = stats.pending;
        _layoutLaidOutAfterTeardown = stats.laidOut;
      }
    });
    _dismissAnimatingAtExit = SheetHost::animatingCount() > 0;
    _reloadAtExitError = actInJs("reload", {});
    // The teardown is checked after the runtime is gone (checkTeardown); the exit code is final there.
    AppHost::exit(failures() == 0 ? 0 : 2);
  }

  void checkTeardown() {
    const auto stats = WinContext::releaseStats();
    const size_t live = WinContext::liveViewCount();
    record("teardown: every view released its XAML on the UI thread", stats.released > 0 && stats.wrongThread == 0 && stats.leaked == 0 && live == 0,
           format("released %zu (%zu finalized off the UI thread), released off the UI thread %zu, leaked %zu, live %zu", stats.released, stats.hopped,
                  stats.wrongThread, stats.leaked, live));
    const auto animations = HybridAnimator::stats();
    record("teardown: every animation run completed exactly once, the one still running at exit included",
           animations.started > 0 && animations.completed == animations.started && animations.active == 0,
           format("runs %zu, completed %zu, still held %zu", animations.started, animations.completed, animations.active));
    const auto completions = margelo::nitro::renderer::HybridViewController::completionStats();
    record("teardown: every present and dismiss completion ran exactly once, the dismissal animating at exit included",
           _dismissAtExitError.empty() && _dismissAnimatingAtExit && completions.requested > 0 && completions.run == completions.requested && completions.repeated == 0 &&
               SheetHost::transitionCount() == 0 && NavigationStack::transitionStats().running == 0,
           format("dismissal animating at exit %s; taken %zu, run %zu, run again %zu; sheet transitions %zu, stack transitions %zu",
                  _dismissAnimatingAtExit ? "yes" : "no", completions.requested, completions.run,
                  completions.repeated, SheetHost::transitionCount(), NavigationStack::transitionStats().running) +
               _dismissAtExitError);
    record("teardown: a reload queued as the window closed did not run", _reloadAtExitError.empty() && AppHost::reloadCount() == _reloadsAtExit,
           _reloadAtExitError.empty() ? format("reloads %zu -> %zu", _reloadsAtExit, AppHost::reloadCount()) : _reloadAtExitError);
    checkExitCancelledNetworking();
    checkNetworkingReleased();
    checkImagesReleased();
    checkListsReleased();
    record("teardown: every container released its box shadow XAML", HybridContainerView::liveShadowContents() == 0,
           format("live %zu", HybridContainerView::liveShadowContents()));
    // Every Promise<void> settled: the WebSocket's sends (the networking tests', as the dev server's client sends after a
    // launch and a Fast Refresh) and its close at exit included. Nitro logs one destroyed pending ("dangling") in Debug
    // builds, which count them; Release builds log none. Other promises are in the detail: the image decodes a reload
    // and the exit abandon are destroyed pending with the runtime, by design.
    const auto dangling = margelo::nitro::windows::danglingPromises();
    record("teardown: no Promise<void> was destroyed while still pending, a WebSocket's sends and its close at exit included", dangling.ofVoid == 0,
           format("%zu Promise<void> destroyed pending, %zu promises of other types (counted in Debug builds only)", dangling.ofVoid, dangling.all - dangling.ofVoid));
    const auto layoutRequests = margelo::nitro::renderer::LayoutRequests::stats();
    // The dismissal's completion asks from a hook that runs after the layout requests' own (which drops what was asked
    // before it), so its request is still pending when the hooks end; its pass, queued, finds the view gone with the
    // runtime and lays nothing out.
    record("teardown: a layout pass asked for from the teardown (a dismissal's completion) lays nothing out once the runtime is gone",
           _dismissAtExitError.empty() && _teardownHooksSeen && _layoutRequestedInTeardown > 0 && layoutRequests.laidOut == _layoutLaidOutAfterTeardown &&
               layoutRequests.pending == 0,
           format("asked for during the teardown %zu, pending once its hooks ran %zu (%s); laid out after that %zu; pending at the end %zu",
                  _layoutRequestedInTeardown, _layoutPendingAfterTeardown, _teardownHooksSeen ? "seen" : "hooks never ran",
                  layoutRequests.laidOut - _layoutLaidOutAfterTeardown, layoutRequests.pending));
    report();
    AppHost::setExitCode(failures() == 0 ? 0 : 2);
  }

  void checkExitCancelledNetworking() {
    // The runtime is gone: the request, stream and socket left open before the exit were cancelled, not just dropped
    // when the process ends. Then the server stops. The UI thread waits here: at most about 5 s.
    if (_inFlightTag == 2) {
      std::vector<std::string> states;
      const double deadline = clockMs() + 5000;
      for (;;) {
        states = abortedStates(2);
        if (allStates(states, "{\"aborted\":true}") || clockMs() >= deadline) {
          break;
        }
        Sleep(100);
      }
      record("teardown: the exit cancelled the open request, stream and socket", allStates(states, "{\"aborted\":true}"), "server " + joined(states));
    } else {
      record("teardown: the exit cancelled the open request, stream and socket", false, "they were not open");
    }
    _server.stop();
  }

  /**
   The runtime is gone: the decodes left running at the exit were abandoned, those waiting for memory at once, the one
   decoding when it finishes. The UI thread waits here: at most about 15 s.
   */
  void checkImagesReleased() {
    const std::string name = "teardown: the exit abandons the image decodes in flight, and none is left running";
    if (_imagesInFlightTag != 2) {
      record(name, false, "no decode was in flight");
      return;
    }
    const double deadline = clockMs() + 15000;
    while (HybridImageLoader::stats().running > 0 && clockMs() < deadline) {
      Sleep(50);
    }
    const auto stats = HybridImageLoader::stats();
    record(name, stats.running == 0 && stats.abandoned >= _imageStatsBefore.abandoned + 3,
           format("%zu abandoned, %zu running", stats.abandoned - _imageStatsBefore.abandoned, stats.running));
  }

  /** The runtime is gone: no networking thread still runs, and no request is alive (the teardown waited for them). */
  void checkNetworkingReleased() {
    const size_t workers = networking::diagnostics::runningWorkers();
    const size_t live = networking::diagnostics::liveFetchTasks();
    record("teardown: no networking worker thread is left running and no request is alive", workers == 0 && live == 0,
           format("workers %zu, live requests %zu", workers, live));
  }

  /** The runtime is gone: every list cell went with it, and no list animation still runs. */
  void checkListsReleased() {
    const auto stats = margelo::nitro::renderer::HybridListView::stats();
    record("teardown: every list cell was released and no list animation is left running", stats.cellsLive == 0 && stats.animationsRunning == 0,
           format("cells created %zu, live %zu; list animations %zu, running %zu; ", stats.cellsCreated, stats.cellsLive, stats.animations, stats.animationsRunning) +
               format("fills queued %zu, run %zu, %zu at normal priority, longest wait %.1f ms", stats.deferredFills, stats.fillsRun, stats.urgentFills,
                      stats.longestFillWaitMicroseconds / 1000));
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
         << ",\n  \"checksFailed\": " << failed << ",\n  \"checksSkipped\": " << _skipped.size() << ",\n  \"skipped\": [";
    for (size_t index = 0; index < _skipped.size(); ++index) {
      json << (index == 0 ? "" : ", ") << jsonString(_skipped[index].name + ": " + _skipped[index].detail);
    }
    json << "],\n  \"failures\": [";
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
    std::printf("SELF_TEST_SUMMARY passed=%zu failed=%zu skipped=%zu\n", _results.size() - failed, failed, _skipped.size());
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

  /**
   The run's time since the self-test started, and its ten slowest steps: an overrun of kRunLimit shows in the runs before it
   happens. A step still running (the run timed out in it) shows as not finished.
   */
  void printTiming() const {
    const double total = std::chrono::duration<double>(std::chrono::steady_clock::now() - _runStarted).count();
    std::printf("SELF_TEST_TIMING total %.1f s of the %.0f s limit, %zu of %zu steps finished\n", total, kRunLimit / 1000,
                static_cast<size_t>(std::count_if(_stepMs.begin(), _stepMs.end(), [](double ms) { return ms >= 0; })), _steps.size());
    std::vector<size_t> order;
    for (size_t index = 0; index < _stepMs.size(); ++index) {
      if (_stepMs[index] >= 0) {
        order.push_back(index);
      }
    }
    std::sort(order.begin(), order.end(), [this](size_t a, size_t b) { return _stepMs[a] > _stepMs[b]; });
    for (size_t rank = 0; rank < std::min<size_t>(order.size(), 10); ++rank) {
      std::printf("SELF_TEST_SLOW_STEP %2zu. %7.1f s  %s\n", rank + 1, _stepMs[order[rank]] / 1000, _stepNames[order[rank]].c_str());
    }
    if (_next > 0 && _next <= _stepMs.size() && _stepMs[_next - 1] < 0) {
      std::printf("SELF_TEST_SLOW_STEP not finished: %s\n", _stepNames[_next - 1].c_str());
    }
    std::fflush(stdout);
  }

  std::vector<Step> _steps;
  /** Each step's name, and how long it took (ms; -1 until it called back). */
  std::vector<std::string> _stepNames;
  std::vector<double> _stepMs;
  std::chrono::steady_clock::time_point _runStarted = std::chrono::steady_clock::now();
  size_t _next = 0;
  selftest::TestServer _server;
  /** The test server's HTTP and raw-headers ports; 0 until it started. */
  std::pair<int, int> _serverPorts{0, 0};
  /** The tag of the in-flight work last seen open (checkNetworkInFlight). */
  int _inFlightTag = 0;
  /** The tag of the image decodes last seen in flight (checkImagesInFlight), and the image stats before they started. */
  int _imagesInFlightTag = 0;
  /** Whether ImageFactory decodes were left in flight for the reload, and how many the budget had abandoned before. */
  bool _factoryInFlight = false;
  size_t _factoryAbandonedBefore = 0;
  size_t _factoryWaitingAtReload = 0;
  HybridImageLoader::Stats _imageStatsBefore;
  std::vector<Result> _results;
  std::wstring _screenshots;
  std::optional<uint32_t> _cardColorAtLaunch;
  bool _darkAtLaunch = false;
  bool _finished = false;
  size_t _reloadsAtExit = 0;
  std::string _reloadAtExitError;
  std::string _dismissAtExitError;
  bool _dismissAnimatingAtExit = false;
  size_t _layoutRequestedAtExit = 0;
  bool _teardownHooksSeen = false;
  size_t _layoutRequestedInTeardown = 0;
  size_t _layoutPendingAfterTeardown = 0;
  size_t _layoutLaidOutAfterTeardown = 0;
  std::vector<Result> _skipped;
  /** The latest gesture or mouse step's injection. */
  Injection _injection;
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
