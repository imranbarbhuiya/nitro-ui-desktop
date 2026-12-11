// In-process self-test of the Windows example, compiled into the app from windows/native.
//
// NITRO_WINDOWS_SELF_TEST=1 runs it after launch: it checks the JS probe (src/selfTestProbe.ts), the layout against
// Starlight, a tap (a XAML hit test at the button's centre must reach the button, then the tap runs through the same
// call a pointer release inside the view makes) and a UI Automation Invoke, an appearance change, an emulated display
// scale change, a resize, the Gallery tab (selected through UI Automation: an SVG image, a Liquid Glass card, a
// bundled font, masked views read back from the composed window, and Linking refusing file: and shell: URLs),
// Linking opening a test URL scheme, the Scroll, Input, Gestures and Motion tabs, key listeners, a runtime reload from
// the Counter tab, and finally the teardown. It sends no input to other windows: UIA calls go to the app's own
// automation peers, keyboard messages to its own window, and synthetic touch and pen input only where its own window
// is on top. Every "after X, expect Y" check polls for Y (up to 5 s) instead of sleeping.
//
// Prints `SELF_TEST_RESULT:` and a JSON report (also written to NITRO_WINDOWS_SELF_TEST_OUTPUT when set), then exits
// 0 when every check passed and 2 otherwise. NITRO_WINDOWS_SELF_TEST_SCREENSHOTS=<directory> saves light and dark
// screenshots rendered in-process.
#include "NativeElement.hpp"
#include "NativeWindow.hpp"
#include <NitroLinks/HybridLinking.hpp>
#include <NitroModules/WindowsUIThread.hpp>
#include <NitroUIRenderer/HybridAnimator.hpp>
#include <NitroUIRenderer/HybridFonts.hpp>
#include <NitroUIRenderer/HybridLabel.hpp>
#include <NitroUIRenderer/HybridTextInput.hpp>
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
using margelo::nitro::renderer::HybridAnimator;
using margelo::nitro::renderer::HybridFonts;
using margelo::nitro::renderer::HybridLabel;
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

/** Synthetic pointer frames for one device, injected 16 ms apart: each frame has every contact's state. */
struct PointerScript {
  POINTER_INPUT_TYPE type = PT_TOUCH;
  std::vector<std::vector<POINTER_TYPE_INFO>> frames;
  /** Every position the script touches, to check the window is on top there first. */
  std::vector<POINT> points;
};

/**
 The `contacts` (screen pixels) press, hold still for `holdFrames`, move by `delta` over `moveFrames` and lift. A touch
 script has a contact per point; a pen script uses the first point, holding the barrel button if `barrel`.
 */
PointerScript pointerScript(POINTER_INPUT_TYPE type, const std::vector<POINT>& contacts, POINT delta, int holdFrames, int moveFrames,
                            bool barrel = false) {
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
  frame(end, type == PT_PEN ? POINTER_FLAG_UP | POINTER_FLAG_INRANGE : POINTER_FLAG_UP);
  if (type == PT_PEN) {
    frame(end, POINTER_FLAG_UPDATE);  // and out of range
  }
  return script;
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
        [this](Done done) { checkScroll(std::move(done)); },
        [this](Done done) { checkInput(std::move(done)); },
        [this](Done done) { checkKeys(std::move(done)); },
        [this](Done done) { checkGestures(std::move(done)); },
        [this](Done done) { checkMotion(std::move(done)); },
        [this](Done done) { checkJs(std::move(done)); },
        [this](Done done) { checkReload(std::move(done)); },
        [this](Done done) { checkMotionShutdown(std::move(done)); },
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
            screenshot(WinContext::isDark() ? L"gallery-dark.png" : L"gallery-light.png", [this, done] { checkFonts([this, done] { checkMasks(done); }); });
          });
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
    std::string registered = "not run";
    bool registeredApplies = false;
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
        registeredApplies = now.ends_with(L"#Abel") && now.find(L"registered-fonts/") != std::wstring::npos && width > 20 && width < systemWidth * 0.95;
        registered = winrt::to_string(now) + format(", %.1f wide", width);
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
    done();
  }

  // ------------------------------------------------------------------------------------------- MaskedView
  /** What the window shows of a masked view: the pixel at its centre and at a corner, and its share of gradient pixels. */
  struct MaskSample {
    bool found = false;
    uint32_t centre = 0;
    uint32_t corner = 0;
    double gradientShare = 0;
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
    const int width = static_cast<int>(std::lround(view->frame().width * scale));
    const int height = static_cast<int>(std::lround(view->frame().height * scale));
    if (width <= 4 || height <= 4) {
      return sample;
    }
    sample.found = true;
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

  void checkMasks(Done done) {
    // The Gallery's masked views, as the window composes them: a gradient through a pill, and through "NITRO UI".
    const uint32_t canvas = WinContext::isDark() ? 0x0f172au : 0xf3f5f9u;
    const HWND hwnd = AppHost::rootWindow()->native().hwnd;
    const auto masksShown = [hwnd, canvas] {
      const auto shot = printClient(hwnd);
      const auto pill = sampleMask(shot, 0);
      const auto text = sampleMask(shot, 1);
      return pill.found && text.found && gradientColor(pill.centre) && similarColor(pill.corner, canvas, 12) && similarColor(text.corner, canvas, 12) &&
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
      done();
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

  /**
   A touch drag from `from` to `to` (screen pixels) through a synthetic touch device, one move per 16 ms, then
   `done(injected, detail)`. Injects nothing when either point is covered by another window.
   */
  void touchDrag(HWND window, POINT from, POINT to, int steps, std::function<void(bool, std::string)> done) {
    if (!pointReachesWindow(from, window) || !pointReachesWindow(to, window)) {
      done(false, "the window is covered there, so no touch was injected");
      return;
    }
    const HSYNTHETICPOINTERDEVICE device = CreateSyntheticPointerDevice(PT_TOUCH, 1, POINTER_FEEDBACK_NONE);
    if (device == nullptr) {
      done(false, format("CreateSyntheticPointerDevice failed (%lu)", GetLastError()));
      return;
    }
    auto down = touchFrame(0, from, POINTER_FLAG_DOWN | POINTER_FLAG_INRANGE | POINTER_FLAG_INCONTACT);
    if (!InjectSyntheticPointerInput(device, &down, 1)) {
      const DWORD error = GetLastError();
      DestroySyntheticPointerDevice(device);
      done(false, format("InjectSyntheticPointerInput failed (%lu)", error));
      return;
    }
    touchMove(device, from, to, 1, steps, std::move(done));
  }

  void touchMove(HSYNTHETICPOINTERDEVICE device, POINT from, POINT to, int step, int steps, std::function<void(bool, std::string)> done) {
    AppHost::after(16, [this, device, from, to, step, steps, done = std::move(done)]() mutable {
      if (step > steps) {
        auto up = touchFrame(0, to, POINTER_FLAG_UP);
        const bool ok = InjectSyntheticPointerInput(device, &up, 1) != FALSE;
        DestroySyntheticPointerDevice(device);
        done(ok, ok ? std::string() : format("the touch release failed (%lu)", GetLastError()));
        return;
      }
      const POINT point{from.x + (to.x - from.x) * step / steps, from.y + (to.y - from.y) * step / steps};
      auto move = touchFrame(0, point, POINTER_FLAG_UPDATE | POINTER_FLAG_INRANGE | POINTER_FLAG_INCONTACT);
      InjectSyntheticPointerInput(device, &move, 1);
      touchMove(device, from, to, step + 1, steps, std::move(done));
    });
  }

  /** Injects `script` a frame every 16 ms, then `done(injected, detail)`. Injects nothing where another window covers ours. */
  void inject(PointerScript script, std::function<void(bool, std::string)> done) {
    const HWND window = AppHost::rootWindow()->native().hwnd;
    for (const auto& point : script.points) {
      if (!pointReachesWindow(point, window)) {
        done(false, "the window is covered there, so no pointer input was injected");
        return;
      }
    }
    const auto contacts = static_cast<UINT32>(script.frames.front().size());
    const HSYNTHETICPOINTERDEVICE device = CreateSyntheticPointerDevice(script.type, contacts, POINTER_FEEDBACK_NONE);
    if (device == nullptr) {
      done(false, format("CreateSyntheticPointerDevice failed (%lu)", GetLastError()));
      return;
    }
    injectFrame(device, std::make_shared<PointerScript>(std::move(script)), 0, std::move(done));
  }

  void injectFrame(HSYNTHETICPOINTERDEVICE device, std::shared_ptr<PointerScript> script, size_t index, std::function<void(bool, std::string)> done) {
    auto& frame = script->frames[index];
    if (!InjectSyntheticPointerInput(device, frame.data(), static_cast<UINT32>(frame.size()))) {
      const DWORD error = GetLastError();
      DestroySyntheticPointerDevice(device);
      done(false, format("InjectSyntheticPointerInput failed at frame %zu (%lu)", index, error));
      return;
    }
    if (index + 1 == script->frames.size()) {
      DestroySyntheticPointerDevice(device);
      done(true, std::string());
      return;
    }
    AppHost::after(16, [this, device, script, index, done = std::move(done)]() mutable { injectFrame(device, script, index + 1, std::move(done)); });
  }

  // ------------------------------------------------------------------------------------------- Gestures
  static WinView* visibleView(const std::function<bool(WinView&)>& predicate) {
    return findView([&](WinView& view) { return predicate(view) && !hiddenInTree(view); });
  }
  /** The long-press card (it has a tap too, so it is a UIA button), the puck and the scroll view's first row. */
  static WinView* gestureCard() {
    return visibleView([](WinView& view) { return view.isTappable() && view.accessibleText() != "Drag me"; });
  }
  static WinView* gesturePuck() {
    return visibleView([](WinView& view) { return view.isTappable() && view.accessibleText() == "Drag me"; });
  }
  static WinView* gestureRow() {
    return visibleView([](WinView& view) {
      return view.children().size() == 1 && view.children().front()->ownText().rfind("Row 1:", 0) == 0;
    });
  }
  /** The screen pixel at the fraction (fx, fy) of `view`'s size: (0.5, 0.5) is its center. */
  static POINT pointIn(WinView& view, double fx, double fy) {
    return screenPoint(view.native().element, AppHost::rootWindow()->native().hwnd,
                       {static_cast<float>(view.frame().width * fx), static_cast<float>(view.frame().height * fy)});
  }
  /** `points` as screen pixels at the window's scale. */
  static LONG pixels(double points) {
    return static_cast<LONG>(std::lround(points * AppHost::rootView()->native().element.XamlRoot().RasterizationScale()));
  }
  /** What a probe state list gained since it read `before`. */
  static std::string appended(const std::string& path, const std::string& before) {
    const auto now = probeString(path);
    return now.rfind(before, 0) == 0 ? now.substr(before.size() + (before.empty() || now.size() == before.size() ? 0 : 1)) : now;
  }
  static bool closeTo(double value, double expected) {
    return std::abs(value - expected) < 2.5;
  }

  /** Runs `script`; a covered window skips the check named `name`, otherwise `then` checks the result. */
  void gestureStep(const std::string& name, PointerScript script, Done done, std::function<void(Done)> then) {
    inject(std::move(script), [this, name, done, then](bool injected, std::string detail) {
      if (!injected) {
        record(name + " (skipped)", true, detail);
        done();
        return;
      }
      then(done);
    });
  }

  void checkGestures(Done done) {
    selectTab(
        L"Gestures",
        [] {
          auto* puck = gesturePuck();
          return gestureCard() != nullptr && puck != nullptr && gestureRow() != nullptr && puck->frame().width > 0;
        },
        [this, done](bool met) {
          if (gestureCard() == nullptr || gesturePuck() == nullptr || gestureRow() == nullptr) {
            record("gestures: the Gestures screen shows a card, a puck and a scrolling row", false, "missing" + waited(met));
            done();
            return;
          }
          screenshot(WinContext::isDark() ? L"gestures-dark.png" : L"gestures-light.png", [this, done] { checkLongPressTouch(done); });
        });
  }

  void checkLongPressTouch(Done done) {
    // A finger held still on the card for about 0.7 s: Began once the 0.5 s delay ends, Ended as it lifts, and no tap.
    const std::string before = probeString("gestures.press");
    const double taps = probeNumber("gestures.cardTaps");
    const ULONGLONG start = GetTickCount64();
    auto beganAfter = std::make_shared<ULONGLONG>(0);
    waitUntil(
        [before, start, beganAfter] {
          if (*beganAfter == 0 && appended("gestures.press", before).find("began") != std::string::npos) {
            *beganAfter = GetTickCount64() - start;
          }
          return *beganAfter != 0;
        },
        [](bool) {});
    gestureStep("gestures: a touch held on the card is a long press", pointerScript(PT_TOUCH, {pointIn(*gestureCard(), 0.5, 0.5)}, {0, 0}, 45, 0),
                done, [this, before, taps, beganAfter](Done done) {
                  waitUntil([before] { return appended("gestures.press", before) == "began,ended"; },
                            [this, done, before, taps, beganAfter](bool met) {
                              record("gestures: a touch held on the card is a long press, and no tap",
                                     met && *beganAfter >= 450 && *beganAfter < 1000 && probeNumber("gestures.cardTaps") == taps,
                                     format("states \"%s\", Began %llu ms after the touch, taps %.0f -> %.0f", appended("gestures.press", before).c_str(),
                                            *beganAfter, taps, probeNumber("gestures.cardTaps")) +
                                         waited(met));
                              checkDoubleTap(done);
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
    gestureStep("gestures: a double tap on the card", std::move(script), done, [this, taps, doubleTaps](Done done) {
      waitUntil([taps] { return probeNumber("gestures.cardTaps") == taps + 2; }, [this, done, taps, doubleTaps](bool met) {
        record("gestures: a double tap on the card fires numberOfTapsRequired 2 once, and the one-tap recognizer twice",
               met && probeNumber("gestures.cardDoubleTaps") == doubleTaps + 1,
               format("taps %.0f -> %.0f, double taps %.0f -> %.0f", taps, probeNumber("gestures.cardTaps"), doubleTaps,
                      probeNumber("gestures.cardDoubleTaps")) +
                   waited(met));
        checkTapTouch(done);
      });
    });
  }

  void checkTapTouch(Done done) {
    // A quick touch on the same card is a tap, and starts no long press.
    const std::string before = probeString("gestures.press");
    const double taps = probeNumber("gestures.cardTaps");
    gestureStep("gestures: a quick touch on the card is a tap", pointerScript(PT_TOUCH, {pointIn(*gestureCard(), 0.5, 0.5)}, {0, 0}, 2, 0), done,
                [this, before, taps](Done done) {
                  waitUntil([taps] { return probeNumber("gestures.cardTaps") == taps + 1; }, [this, done, before, taps](bool met) {
                    record("gestures: a quick touch on the card is a tap, not a long press", met && appended("gestures.press", before).empty(),
                           format("taps %.0f -> %.0f, long-press states \"%s\"", taps, probeNumber("gestures.cardTaps"), appended("gestures.press", before).c_str()) +
                               waited(met));
                    checkPanTouch(done);
                  });
                });
  }

  void checkLongPressBarrel(Done done) {
    // The pen held with its barrel button down presses as a right click: 0.8 s of it is neither a long press nor a tap.
    const std::string before = probeString("gestures.press");
    const double taps = probeNumber("gestures.cardTaps");
    gestureStep("gestures: a right-click press (pen barrel button) starts no long press",
                pointerScript(PT_PEN, {pointIn(*gestureCard(), 0.5, 0.5)}, {0, 0}, 50, 0, true), done, [this, before, taps](Done done) {
                  // The hold outlasted the 0.5 s delay, so a long press would have begun by now.
                  record("gestures: a right-click press (pen barrel button) starts no long press, and no tap",
                         appended("gestures.press", before).empty() && probeNumber("gestures.cardTaps") == taps,
                         format("long-press states \"%s\", taps %.0f -> %.0f", appended("gestures.press", before).c_str(), taps, probeNumber("gestures.cardTaps")));
                  checkLongPressPen(done);
                });
  }

  void checkLongPressPen(Done done) {
    const std::string before = probeString("gestures.press");
    gestureStep("gestures: the pen tip held on the card is a long press", pointerScript(PT_PEN, {pointIn(*gestureCard(), 0.5, 0.5)}, {0, 0}, 45, 0), done,
                [this, before](Done done) {
                  waitUntil([before] { return appended("gestures.press", before) == "began,ended"; }, [this, done, before](bool met) {
                    record("gestures: the pen tip held on the card is a long press", met,
                           format("states \"%s\"", appended("gestures.press", before).c_str()) + waited(met));
                    checkPanPen(done);
                  });
                });
  }

  void checkPanTouch(Done done) {
    // A finger drags the puck 120 points right and 40 down: Began after 10 points, Changed as it moves, Ended on lifting.
    const std::string before = probeString("gestures.pan");
    const double taps = probeNumber("gestures.puckTaps");
    gestureStep("gestures: a touch drag pans the puck", pointerScript(PT_TOUCH, {pointIn(*gesturePuck(), 0.5, 0.5)}, {pixels(120), pixels(40)}, 0, 20), done,
                [this, before, taps](Done done) {
                  waitUntil([before] { return appended("gestures.pan", before).ends_with("ended"); }, [this, done, before, taps](bool met) {
                    const auto states = appended("gestures.pan", before);
                    auto* puck = gesturePuck();
                    const auto moved = puck == nullptr ? margelo::nitro::renderer::Point3D(0, 0, 0) : puck->getTranslation();
                    record("gestures: a touch drag pans the puck, with translation and velocity in the area's points",
                           met && states.starts_with("began,changed") && closeTo(probeNumber("gestures.panX"), 120) && closeTo(probeNumber("gestures.panY"), 40) &&
                               probeNumber("gestures.panSpeed") > 100 && probeNumber("gestures.puckTaps") == taps && closeTo(moved.x, 120) && closeTo(moved.y, 40),
                           format("states \"%s\", translation %.1f, %.1f, top speed %.0f pt/s, puck at %.1f, %.1f, taps %.0f -> %.0f", states.c_str(),
                                  probeNumber("gestures.panX"), probeNumber("gestures.panY"), probeNumber("gestures.panSpeed"), moved.x, moved.y, taps,
                                  probeNumber("gestures.puckTaps")) +
                               waited(met));
                    checkPanTwoFingers(done);
                  });
                });
  }

  void checkPanTwoFingers(Done done) {
    // Two fingers on the (moved) puck drag it 60 points down: numberOfTouches is 2, the translation is the centroid's.
    const std::string before = probeString("gestures.pan");
    auto* puck = gesturePuck();
    gestureStep("gestures: a two-finger drag pans the puck",
                pointerScript(PT_TOUCH, {pointIn(*puck, 0.3, 0.5), pointIn(*puck, 0.7, 0.5)}, {0, pixels(60)}, 0, 16), done, [this, before](Done done) {
                  waitUntil([before] { return appended("gestures.pan", before).ends_with("ended"); }, [this, done, before](bool met) {
                    record("gestures: a two-finger drag pans the puck with numberOfTouches 2",
                           met && probeNumber("gestures.panTouches") == 2 && closeTo(probeNumber("gestures.panX"), 0) && closeTo(probeNumber("gestures.panY"), 60),
                           format("states \"%s\", most touches %.0f, translation %.1f, %.1f", appended("gestures.pan", before).c_str(),
                                  probeNumber("gestures.panTouches"), probeNumber("gestures.panX"), probeNumber("gestures.panY")) +
                               waited(met));
                    checkPuckTap(done);
                  });
                });
  }

  void checkPanPen(Done done) {
    // The pen drags the puck back up and left.
    const std::string before = probeString("gestures.pan");
    gestureStep("gestures: a pen drag pans the puck", pointerScript(PT_PEN, {pointIn(*gesturePuck(), 0.5, 0.5)}, {pixels(-100), pixels(-80)}, 0, 16), done,
                [this, before](Done done) {
                  waitUntil([before] { return appended("gestures.pan", before).ends_with("ended"); }, [this, done, before](bool met) {
                    record("gestures: a pen drag pans the puck", met && closeTo(probeNumber("gestures.panX"), -100) && closeTo(probeNumber("gestures.panY"), -80),
                           format("states \"%s\", translation %.1f, %.1f", appended("gestures.pan", before).c_str(), probeNumber("gestures.panX"),
                                  probeNumber("gestures.panY")) +
                               waited(met));
                    screenshot(WinContext::isDark() ? L"gestures-after-dark.png" : L"gestures-after-light.png", [done] { done(); });
                  });
                });
  }

  void checkPuckTap(Done done) {
    // A touch that does not move is the puck's tap, not a pan.
    const std::string before = probeString("gestures.pan");
    const double taps = probeNumber("gestures.puckTaps");
    gestureStep("gestures: a touch on the puck is a tap", pointerScript(PT_TOUCH, {pointIn(*gesturePuck(), 0.5, 0.5)}, {0, 0}, 2, 0), done,
                [this, before, taps](Done done) {
                  waitUntil([taps] { return probeNumber("gestures.puckTaps") == taps + 1; }, [this, done, before, taps](bool met) {
                    record("gestures: a touch on the puck is its tap, not a pan", met && appended("gestures.pan", before).empty(),
                           format("taps %.0f -> %.0f, pan states \"%s\"", taps, probeNumber("gestures.puckTaps"), appended("gestures.pan", before).c_str()) +
                               waited(met));
                    checkPairTap(done);
                  });
                });
  }

  void checkPairTap(Done done) {
    // Two fingers tapping the puck together: its two-finger tap fires, its one-finger tap and its pan do not.
    const std::string before = probeString("gestures.pan");
    const double taps = probeNumber("gestures.puckTaps");
    const double pairTaps = probeNumber("gestures.puckPairTaps");
    auto* puck = gesturePuck();
    gestureStep("gestures: a two-finger tap on the puck", pointerScript(PT_TOUCH, {pointIn(*puck, 0.3, 0.5), pointIn(*puck, 0.7, 0.5)}, {0, 0}, 2, 0),
                done, [this, before, taps, pairTaps](Done done) {
                  waitUntil([pairTaps] { return probeNumber("gestures.puckPairTaps") == pairTaps + 1; }, [this, done, before, taps, pairTaps](bool met) {
                    record("gestures: a two-finger tap on the puck fires numberOfTouchesRequired 2, not the one-finger tap",
                           met && probeNumber("gestures.puckTaps") == taps && appended("gestures.pan", before).empty(),
                           format("two-finger taps %.0f -> %.0f, one-finger taps %.0f -> %.0f, pan states \"%s\"", pairTaps,
                                  probeNumber("gestures.puckPairTaps"), taps, probeNumber("gestures.puckTaps"), appended("gestures.pan", before).c_str()) +
                               waited(met));
                    checkRowScroll(done);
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
    gestureStep("gestures: a touch drag on a long-press row scrolls its list", pointerScript(PT_TOUCH, {pointIn(*row, 0.5, 0.5)}, {0, -pixels(80)}, 0, 12),
                done, [this, before](Done done) {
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
                      [this, done, before](bool met) {
                    const double offset = rowScroller() == nullptr ? 0 : rowScroller().VerticalOffset();
                    record("gestures: a touch drag on a long-press row scrolls its list, and no long press begins",
                           met && appended("gestures.row", before).empty(),
                           format("list offset %.1f, long-press states \"%s\"", offset, appended("gestures.row", before).c_str()) + waited(met));
                    checkRowCancel(done);
                  });
                });
  }

  void checkRowCancel(Done done) {
    // Held until the long press begins, then dragged: when the scroll view takes the touch over, the long press is
    // Cancelled. If WinUI leaves the touch with the row instead, it is Changed and Ended, and the list stays put.
    auto scroller = rowScroller();
    if (scroller == nullptr) {
      record("gestures: a long press on a row, then a drag", false, "no scroll view around the row");
      done();
      return;
    }
    scroller.ChangeView(nullptr, 0.0, nullptr, true);
    waitUntil([] { return rowScroller() != nullptr && rowScroller().VerticalOffset() == 0; }, [this, done](bool) {
      const std::string before = probeString("gestures.row");
      gestureStep("gestures: a long press on a row, then a drag", pointerScript(PT_TOUCH, {pointIn(*gestureRow(), 0.5, 0.5)}, {0, -pixels(80)}, 40, 12), done,
                  [this, before](Done done) {
                    waitUntil(
                        [before] {
                          const auto states = appended("gestures.row", before);
                          return states.ends_with("cancelled") || states.ends_with("ended");
                        },
                        [this, done, before](bool met) {
                          const auto states = appended("gestures.row", before);
                          const double offset = rowScroller() == nullptr ? 0 : rowScroller().VerticalOffset();
                          record("gestures: a long press on a row ends one way: Cancelled when its list scrolls, Ended when it does not",
                                 met && states.starts_with("began") && (states.ends_with("cancelled") ? offset > 0 : offset == 0),
                                 format("states \"%s\", list offset %.1f", states.c_str(), offset) + waited(met));
                          // The pen last: Windows ignores touch for a moment after a pen was in range (palm rejection).
                          checkLongPressBarrel(done);
                        });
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

  void checkMotionFade(Done done) {
    // Fade: opacity 1 -> 0.25 over 0.6 s. The getter has the new value at once; the run completes once, at its end.
    const auto before = HybridAnimator::stats();
    press(L"Fade", [this, done, before](bool pressed) {
      const ULONGLONG start = GetTickCount64();
      const bool running = countsAre(before, 1, 0, 1);
      const double model = motionBox() == nullptr ? std::nan("") : motionBox()->getOpacity();
      waitUntil([before] { return countsAre(before, 1, 1, 0); }, [this, done, before, pressed, start, running, model](bool met) {
        const ULONGLONG took = GetTickCount64() - start;
        record("motion: View.animate fades the box; the getter has the new value at once, and the run completes once, after its duration",
               pressed && running && model == 0.25 && met && took >= 400 && took < 1500 && closeTo(shownOpacity() * 100, 25),
               format("pressed %s, running after the press %s, opacity %.2f at once, %.2f shown at the end, completed after %llu ms, ", pressed ? "yes" : "no",
                      running ? "yes" : "no", model, shownOpacity(), took) +
                   animationCounts(before) + waited(met));
        checkMotionDelay(done);
      });
    });
  }

  void checkMotionDelay(Done done) {
    // Fade later: startAnimation(0.4). Nothing runs (or changes) before the delay; the run then takes its 0.6 s.
    const auto before = HybridAnimator::stats();
    press(L"Fade later", [this, done, before](bool pressed) {
      const ULONGLONG start = GetTickCount64();
      const bool waiting = countsAre(before, 0, 0, 1);
      const double model = motionBox() == nullptr ? std::nan("") : motionBox()->getOpacity();
      waitUntil([before] { return countsAre(before, 1, 1, 0); }, [this, done, before, pressed, start, waiting, model](bool met) {
        const ULONGLONG took = GetTickCount64() - start;
        record("motion: startAnimation(afterDelay) runs the animations callback after the delay",
               pressed && waiting && model == 0.25 && met && took >= 800 && took < 2500 && motionBox()->getOpacity() == 1 && shownOpacity() == 1,
               format("pressed %s, held and not run after the press %s, opacity %.2f during the delay, completed after %llu ms, ", pressed ? "yes" : "no",
                      waiting ? "yes" : "no", model, took) +
                   animationCounts(before) + waited(met));
        checkMotionPause(done);
      });
    });
  }

  void checkMotionPause(Done done) {
    // Spring (x 0 -> 160, scale 1 -> 1.25 over 0.8 s), paused partway: the box holds there, past the spring's end
    // too, while the getters report the new values. Resume finishes from there.
    const auto before = HybridAnimator::stats();
    press(L"Spring", [this, done, before](bool sprung) {
      // Partway through first: the run is 0.8 s long.
      const ULONGLONG start = GetTickCount64();
      waitUntil([start] { return GetTickCount64() - start >= 120; }, [this, done, before, sprung](bool) {
        press(L"Pause", [this, done, before, sprung](bool paused) {
          const auto held = shownTranslation();
          const double heldScale = shownScale();
          const bool holding = countsAre(before, 1, 0, 1);
          auto* box = motionBox();
          const bool model = box != nullptr && box->getTranslation().x == 160 && box->getScale().x == 1.25;
          // The spring overshoots: mid-way is anywhere off both ends.
          const bool midway = held.x > 0.5 && std::abs(held.x - 160) > 0.5 && held.x < 240 && heldScale > 1.001 && std::abs(heldScale - 1.25) > 0.001;
          record("motion: pauseAnimation holds the box where it is, and the getters keep the new values", sprung && paused && holding && model && midway,
                 format("pressed %s, %s; held at x %.1f, scale %.3f; ", sprung ? "yes" : "no", paused ? "yes" : "no", held.x, heldScale) +
                     animationCounts(before));
          press(L"Resume", [this, done, before](bool resumed) {
            waitUntil([before] { return countsAre(before, 1, 1, 0); }, [this, done, before, resumed](bool met) {
              record("motion: startAnimation after a pause finishes the run from there",
                     resumed && met && closeTo(shownTranslation().x, 160) && closeTo(shownScale() * 100, 125),
                     format("pressed %s, shown at x %.1f, scale %.3f, ", resumed ? "yes" : "no", shownTranslation().x, shownScale()) +
                         animationCounts(before) + waited(met));
              screenshot(WinContext::isDark() ? L"motion-dark.png" : L"motion-light.png", [this, done] { checkMotionStop(done); });
            });
          });
        });
      });
    });
  }

  void checkMotionStop(Done done) {
    // Fade, then stopAnimation(true): the run completes at once and the box stays (and reports) where it was.
    const auto before = HybridAnimator::stats();
    press(L"Fade", [this, done, before](bool faded) {
      // Partway through first: the run is 0.6 s long.
      const ULONGLONG start = GetTickCount64();
      waitUntil([start] { return GetTickCount64() - start >= 200; }, [this, done, before, faded](bool) {
        press(L"Stop here", [this, done, before, faded](bool stopped) {
          const double shown = shownOpacity();
          const double model = motionBox() == nullptr ? std::nan("") : motionBox()->getOpacity();
          record("motion: stopAnimation(true) completes the run at once and leaves the box where it is",
                 faded && stopped && countsAre(before, 1, 1, 0) && std::abs(model - shown) < 1e-4 && shown > 0.26 && shown < 0.99,
                 format("pressed %s, %s; shown %.3f, getter %.3f; ", faded ? "yes" : "no", stopped ? "yes" : "no", shown, model) + animationCounts(before));
          checkMotionFinish(done);
        });
      });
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
        checkMotionTakeover(done);
      });
    });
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
        checkMotionRemove(done);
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
    // Page Down animates: wait until the offset has moved and stopped, so the touch check below starts from rest.
    auto last = std::make_shared<double>(before);
    waitUntil([scroller, before, last] {
                const double offset = scroller.VerticalOffset();
                const bool settled = offset > before + 10 && offset == *last;
                *last = offset;
                return settled;
              },
              [this, done, scroller, before, focused, site](bool met) {
                record("scroll: Page Down scrolls the focused list", scroller.VerticalOffset() > before + 10,
                       format("focus %s, offset %.1f -> %.1f", focused ? "taken" : "refused", before, scroller.VerticalOffset()) + waited(met));
                // The up arrow steps back a little.
                const double paged = scroller.VerticalOffset();
                postKey(site, VK_UP);
                auto last = std::make_shared<double>(paged);
                waitUntil(
                    [scroller, paged, last] {
                      const double offset = scroller.VerticalOffset();
                      const bool settled = offset < paged - 5 && offset == *last;
                      *last = offset;
                      return settled;
                    },
                    [this, done, scroller, paged](bool met) {
                      record("scroll: the up arrow scrolls the focused list back", met,
                             format("offset %.1f -> %.1f", paged, scroller.VerticalOffset()) + waited(met));
                      checkScrollTouch(done);
                    });
              });
  }

  void checkScrollTouch(Done done) {
    // A finger dragging the list up by 160 points scrolls it down, through DirectManipulation as on a touch screen.
    auto* list = scrollList();
    auto window = AppHost::rootWindow();
    auto scroller = list->native().scroller;
    scroller.ChangeView(nullptr, 0.0, nullptr, true);
    waitUntil([scroller] { return scroller.VerticalOffset() == 0; }, [this, done](bool) { touchScrollList(done); });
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
    touchDrag(window->native().hwnd, from, to, 12, [this, done, scroller, eventsBefore](bool injected, std::string detail) {
      if (!injected) {
        record("scroll: a touch drag scrolls the list (skipped)", true, detail);
        done();
        return;
      }
      waitUntil([scroller] { return scroller.VerticalOffset() > 100; },
                [this, done, scroller, eventsBefore](bool met) {
                  const double events = probeNumber("scroll.events") - eventsBefore;
                  record("scroll: a touch drag scrolls the list, reporting offsets as it moves", scroller.VerticalOffset() > 100 && events >= 3,
                         format("offset %.1f after the drag, %.0f onScroll calls during it", scroller.VerticalOffset(), events) + waited(met));
                  // Rows scrolled under the border: it stays on top.
                  screenshot(WinContext::isDark() ? L"scroll-scrolled-dark.png" : L"scroll-scrolled-light.png", [done] { done(); });
                });
    });
  }

  // ------------------------------------------------------------------------------------------- TextInput
  static margelo::nitro::renderer::HybridTextInput* textInput(size_t index) {
    return dynamic_cast<margelo::nitro::renderer::HybridTextInput*>(findVisible("TextInput", index));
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
    auto* code = textInput(1);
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
                auto* notes = textInput(2);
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
    auto* name = textInput(0);
    // setText replaces the text without a change event, and keeps the selection inside the new text.
    const double changes = probeNumber("input.nameChanges");
    name->native().textBox.Select(3, 0);
    name->setText("Grace");
    const auto selection = name->getSelectedTextRange();
    AppHost::after(100, [this, done, name, changes, selection] {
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
                        checkInputFocus(done);
                      });
          });
    });
  }

  void checkInputFocus(Done done) {
    auto* name = textInput(0);
    const bool focused = name->focus() && name->getIsFocused();
    const bool blurred = name->blur() && !name->getIsFocused();
    record("input: focus() and blur() move keyboard focus", focused && blurred,
           format("focus %s, blur %s", focused ? "ok" : "failed", blurred ? "ok" : "failed"));
    // The Dismiss keyboard button calls Keyboard.dismiss(), which ends editing in the focused field.
    auto* notes = textInput(2);
    notes->focus();
    const double dismissed = probeNumber("input.dismissed");
    actThroughUia(AppHost::rootWindow()->native().hwnd, L"Dismiss keyboard", true, UiaAction::Invoke, [this, done, notes, dismissed](UiaResult result) {
      waitUntil([notes, dismissed] { return probeNumber("input.dismissed") > dismissed && !notes->getIsFocused(); },
                [this, done, notes, dismissed, result](bool met) {
                  record("input: Keyboard.dismiss() ends editing and resolves",
                         result.found && probeNumber("input.dismissed") > dismissed && !notes->getIsFocused(),
                         format("button %s, %.0f -> %.0f dismissals, notes focused: %s", result.found ? "invoked" : "not found", dismissed,
                                probeNumber("input.dismissed"), notes->getIsFocused() ? "yes" : "no") +
                             waited(met));
                  screenshot(WinContext::isDark() ? L"input-dark.png" : L"input-light.png", std::move(done));
                });
    });
  }

  /** Presses `key` with Ctrl held, as far as this thread can tell: its key state says Ctrl is down until `then`. */
  void pressWithControl(HWND site, UINT key, std::function<bool()> handled, std::function<void(bool)> then) {
    BYTE state[256];
    GetKeyboardState(state);
    state[VK_CONTROL] |= 0x80;
    state[VK_LCONTROL] |= 0x80;
    SetKeyboardState(state);
    postKey(site, key);
    waitUntil(std::move(handled), [then = std::move(then)](bool met) {
      BYTE state[256];
      GetKeyboardState(state);
      state[VK_CONTROL] &= 0x7f;
      state[VK_LCONTROL] &= 0x7f;
      SetKeyboardState(state);
      then(met);
    });
  }

  void checkKeys(Done done) {
    // ViewController.addOnKeyPressedListener on the root controller (src/selfTestProbe.ts): K, Ctrl+K and Escape, sent as
    // keyboard messages to this window. No text input has focus first.
    const HWND site = inputSite(AppHost::rootWindow()->native().hwnd);
    if (auto* name = textInput(0)) {
      name->blur();
    }
    const double k = probeNumber("keys.k");
    const double commandK = probeNumber("keys.commandK");
    const double escape = probeNumber("keys.escape");
    postKey(site, 'K');
    postKey(site, VK_ESCAPE);
    waitUntil([k, escape] { return probeNumber("keys.k") == k + 1 && probeNumber("keys.escape") == escape + 1; },
              [this, done, site, k, commandK, escape](bool met) {
                record("keys: a key listener gets K and Escape (by its iOS name), and a Ctrl+K listener does not fire for K",
                       met && probeNumber("keys.commandK") == commandK,
                       format("K %.0f -> %.0f, Escape %.0f -> %.0f, Ctrl+K %.0f -> %.0f", k, probeNumber("keys.k"), escape, probeNumber("keys.escape"),
                              commandK, probeNumber("keys.commandK")) +
                           waited(met));
                pressWithControl(
                    site, 'K', [commandK] { return probeNumber("keys.commandK") == commandK + 1; },
                    [this, done, site, k](bool met) {
                      const double plain = probeNumber("keys.k");
                      record("keys: a listener with the command modifier gets Ctrl+K, and the K listener does not",
                             met && plain == k + 1,
                             format("Ctrl+K fired %s, K %.0f -> %.0f", met ? "yes" : "no", k + 1, plain) + waited(met));
                      checkKeysWhileTyping(done, site);
                    });
              });
  }

  void checkKeysWhileTyping(Done done, HWND site) {
    // With a text input focused, a plain K is typing: only shortcuts with Ctrl or Alt reach the listeners.
    auto* name = textInput(0);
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
