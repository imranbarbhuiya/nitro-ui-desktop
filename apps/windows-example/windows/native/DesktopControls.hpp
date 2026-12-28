// What the self-test does to each native control of src/desktopControlTests.tsx, and how it reads what the control
// shows: through the controls' own UI Automation patterns, as a person's input or a screen reader would. UI thread only.
#pragma once

#include "NativeWindow.hpp"
#include "WinUI.hpp"
#include <functional>
#include <stdexcept>
#include <string>
#include <vector>
#include <winrt/Microsoft.UI.Xaml.Automation.Provider.h>
#include <winrt/Windows.Globalization.h>
#include <chrono>
#include <cmath>

namespace selftest::controls {

namespace xaml = winrt::Microsoft::UI::Xaml;
namespace xc = xaml::Controls;
namespace peers = xaml::Automation::Peers;
namespace provider = xaml::Automation::Provider;

template <typename T>
T find(const xaml::DependencyObject& root, const std::function<bool(const T&)>& match) {
  if (const auto typed = root.try_as<T>(); typed && match(typed)) return typed;
  const int32_t count = xaml::Media::VisualTreeHelper::GetChildrenCount(root);
  for (int32_t index = 0; index < count; ++index) {
    if (const auto found = find<T>(xaml::Media::VisualTreeHelper::GetChild(root, index), match)) return found;
  }
  return nullptr;
}

/** What a screen reader calls the element: its name property, or for a control the name its automation peer gives it. */
inline winrt::hstring nameOf(const xaml::FrameworkElement& element) {
  const auto name = xaml::Automation::AutomationProperties::GetName(element);
  if (!name.empty() || !element.try_as<xc::Control>()) return name;
  const auto peer = peers::FrameworkElementAutomationPeer::CreatePeerForElement(element);
  return peer ? peer.GetName() : name;
}

/** The element of type `T` in the window with this name. Throws when there is none. */
template <typename T = xaml::FrameworkElement>
T named(HWND window, std::wstring_view name) {
  const auto host = margelo::nitro::renderer::windowHost(window);
  const auto found = host ? find<T>(host, [name](const T& element) { return nameOf(element) == name; }) : T{nullptr};
  if (!found) throw std::runtime_error("no control named " + winrt::to_string(name));
  return found;
}

template <typename Pattern>
Pattern pattern(const xaml::UIElement& element, peers::PatternInterface kind) {
  const auto peer = peers::FrameworkElementAutomationPeer::CreatePeerForElement(element);
  const auto found = peer ? peer.GetPattern(kind).try_as<Pattern>() : Pattern{nullptr};
  if (!found) throw std::runtime_error("the control lacks its UI Automation pattern");
  return found;
}

inline void activate(const xaml::UIElement& element) {
  pattern<provider::IInvokeProvider>(element, peers::PatternInterface::Invoke).Invoke();
}
inline void toggle(const xaml::UIElement& element) {
  pattern<provider::IToggleProvider>(element, peers::PatternInterface::Toggle).Toggle();
}
inline std::string toggled(const xaml::UIElement& element) {
  return pattern<provider::IToggleProvider>(element, peers::PatternInterface::Toggle).ToggleState() == xaml::Automation::ToggleState::On ? "on" : "off";
}
inline xc::TextBox textBox(HWND window, std::wstring_view name) {
  const auto field = find<xc::TextBox>(named(window, name), [](const xc::TextBox&) { return true; });
  if (!field) throw std::runtime_error("no text box in " + winrt::to_string(name));
  return field;
}

/** One control: a change made as the user would, and what must come of it. */
struct Check {
  std::string name;
  std::function<void(HWND)> change;
  /** In the values JS holds, once it took the change. */
  std::string accepted;
  /** What the control shows after that. */
  std::function<std::string(HWND)> shows;
  std::string shown;
  /** A change JS refuses, and the start of what the control reports. The control must show `shown` again. */
  std::function<void(HWND)> refusedChange;
  std::string refused;
};

inline std::vector<Check> checks() {
  const auto selectedItem = [](HWND window) { return std::to_string(named<xc::ComboBox>(window, L"Test pop-up").SelectedIndex()); };
  const auto listIndex = [](HWND window) { return std::to_string(named<xc::ListView>(window, L"Test sources").SelectedIndex()); };
  const auto date = [](HWND window) {
    const auto picker = find<xc::CalendarDatePicker>(named(window, L"Test date"), [](auto&&) { return true; });
    const auto time = find<xc::TimePicker>(named(window, L"Test date"), [](auto&&) { return true; });
    if (!picker || !time || !picker.Date()) throw std::runtime_error("the date picker lacks a part");
    winrt::Windows::Globalization::Calendar calendar;
    calendar.SetDateTime(picker.Date().Value());
    const auto minutes = std::chrono::duration_cast<std::chrono::minutes>(time.Time()).count();
    return std::to_string(calendar.Month()) + "/" + std::to_string(calendar.Day()) + " " + std::to_string(minutes / 60) + ":" + std::to_string(minutes % 60);
  };
  const auto pickDay = [](int by) {
    return [by](HWND window) {
      const auto picker = find<xc::CalendarDatePicker>(named(window, L"Test date"), [](auto&&) { return true; });
      picker.Date(picker.Date().Value() + std::chrono::hours(24 * by));
    };
  };
  const auto press = [](std::wstring name) { return [name](HWND window) { activate(named<xc::Button>(window, name)); }; };
  const auto step = [](std::wstring name) { return [name](HWND window) { activate(named<xc::Primitives::RepeatButton>(window, name)); }; };
  const auto flip = [](std::wstring name) { return [name](HWND window) { toggle(named<xc::Primitives::ToggleButton>(window, name)); }; };
  const auto state = [](std::wstring name) { return [name](HWND window) { return toggled(named<xc::Primitives::ToggleButton>(window, name)); }; };
  const auto type = [](std::wstring name, std::wstring text) { return [=](HWND window) { textBox(window, name).Text(text); }; };
  const auto typed = [](std::wstring name) { return [name](HWND window) { return winrt::to_string(textBox(window, name).Text()); }; };
  const auto pick = [](std::wstring name, uint32_t index) {
    return [=](HWND window) { activate(named<xc::DropDownButton>(window, name).Flyout().as<xc::MenuFlyout>().Items().GetAt(index)); };
  };
  const auto checkMark = [](std::wstring name) {
    return [name](HWND window) {
      std::string marked;
      for (const auto& item : named<xc::DropDownButton>(window, name).Flyout().as<xc::MenuFlyout>().Items()) {
        if (xaml::Automation::AutomationProperties::GetItemStatus(item) == L"Checked") marked += winrt::to_string(item.as<xc::MenuFlyoutItem>().Text());
      }
      return marked;
    };
  };
  const auto slide = [](double value) {
    return [value](HWND window) { pattern<provider::IRangeValueProvider>(named<xc::Slider>(window, L"Test slider"), peers::PatternInterface::RangeValue).SetValue(value); };
  };
  // Where the slider draws its thumb, not the value it holds.
  const auto filled = [](HWND window) {
    const auto slider = named<xc::Slider>(window, L"Test slider");
    const auto part = [&](std::wstring_view name) {
      return find<xaml::FrameworkElement>(slider, [name](const xaml::FrameworkElement& element) { return element.Name() == name; }).ActualWidth();
    };
    return std::to_string(std::lround(100 * part(L"HorizontalDecreaseRect") / (slider.ActualWidth() - part(L"HorizontalThumb"))));
  };
  const auto radio = [](std::wstring name) {
    return [name](HWND window) { pattern<provider::ISelectionItemProvider>(named<xc::RadioButton>(window, name), peers::PatternInterface::SelectionItem).Select(); };
  };
  // The picker is in a flyout, which opening the well fills.
  const auto color = [](winrt::Windows::UI::Color picked) {
    return [picked](HWND window) {
      const auto flyout = named<xc::Button>(window, L"Test color").Flyout().as<xc::Flyout>();
      if (!flyout.Content()) flyout.ShowAt(named<xc::Button>(window, L"Test color"));
      flyout.Content().as<xc::ColorPicker>().Color(picked);
      flyout.Hide();
    };
  };
  const auto swatch = [](HWND window) { return winrt::to_string(xaml::Automation::AutomationProperties::GetItemStatus(named<xc::Button>(window, L"Test color"))); };
  const auto expandProjects = [](std::wstring name) { return [name](HWND window) { activate(named<xc::Button>(window, name)); }; };
  const auto rowCount = [](HWND window) { return std::to_string(named<xc::ListView>(window, L"Test sources").Items().Size()); };
  return {
      {"button", press(L"Test push"), "\"presses\":1,", [](HWND) { return std::string(); }, "", press(L"Test push"), "presses=2"},
      {"toggle button", flip(L"Test toggle"), "\"toggle\":true", state(L"Test toggle"), "on", flip(L"Test toggle"), "toggle=false"},
      {"switch", [](HWND window) { toggle(named<xc::ToggleSwitch>(window, L"Test switch")); }, "\"on\":true",
       [](HWND window) { return toggled(named<xc::ToggleSwitch>(window, L"Test switch")); }, "on",
       [](HWND window) { toggle(named<xc::ToggleSwitch>(window, L"Test switch")); }, "on=false"},
      {"checkbox", flip(L"Test checkbox"), "\"checked\":true", state(L"Test checkbox"), "on", flip(L"Test checkbox"), "checked=false"},
      {"radio group", radio(L"Relaxed"), "\"radio\":\"relaxed\"",
       [](HWND window) { return std::string(named<xc::RadioButton>(window, L"Relaxed").IsChecked().Value() ? "relaxed" : "another"); }, "relaxed", radio(L"Compact"),
       "radio=\"compact\""},
      {"slider", slide(60), "\"slider\":60", filled, "60", slide(20),
       "slider=20"},
      {"stepper", step(L"Increase"), "\"stepper\":6", [](HWND) { return std::string(); }, "", step(L"Decrease"), "stepper=5"},
      {"segmented control", flip(L"Week"), "\"segment\":1", [state](HWND window) { return state(L"Day")(window) + state(L"Week")(window); }, "offon", flip(L"Month"), "segment=2"},
      {"segmented control with any selection", flip(L"Italic"), "\"segments\":[0,1]", [state](HWND window) { return state(L"Bold")(window) + state(L"Italic")(window); }, "onon",
       flip(L"Bold"), "segments=[1]"},
      {"pop-up button", [](HWND window) { named<xc::ComboBox>(window, L"Test pop-up").SelectedIndex(3); }, "\"popUp\":\"trash\"", selectedItem, "3",
       [](HWND window) { named<xc::ComboBox>(window, L"Test pop-up").SelectedIndex(1); }, "popUp=\"archive\""},
      {"pull-down button", pick(L"Test pull-down", 1), "\"pullDown\":\"archive\"", [](HWND) { return std::string(); }, "", pick(L"Test pull-down", 0), "pullDown=\"inbox\""},
      {"combo box", type(L"Test combo", L"Something else"), "\"combo\":\"Something else\"", typed(L"Test combo"), "Something else", type(L"Test combo", L"Refused"),
       "combo=\"Refused\""},
      {"search field", type(L"Test search", L"caf\u00e9"), "\"search\":\"caf\xC3\xA9" "\"", typed(L"Test search"), "caf\xC3\xA9", type(L"Test search", L"no"), "search=\"no\""},
      {"date picker's date", pickDay(1), "", date, "5/16 10:30", pickDay(3), "date="},
      {"color well", color({255, 255, 0, 0}), "\"color\":4278190335", swatch, "#FF0000FF", color({255, 0, 255, 0}), "color=16711935"},
      {"source list's selection", [](HWND window) { named<xc::ListView>(window, L"Test sources").SelectedIndex(2); }, "\"source\":\"flagged\"", listIndex, "2",
       [](HWND window) { named<xc::ListView>(window, L"Test sources").SelectedIndex(3); }, "source=\"projects\""},
      {"source list's groups", expandProjects(L"Collapse Projects"), "\"expanded\":[]", rowCount, "5", nullptr, ""},
      {"toolbar button", press(L"Compose"), "\"toolbarPresses\":\"compose\"", [](HWND) { return std::string(); }, "", press(L"Compose"), "toolbarPresses="},
      {"toolbar toggle", flip(L"Pin"), "\"toolbarActive\":true", state(L"Pin"), "on", flip(L"Pin"), "toolbarActive=false"},
      {"toolbar segments", flip(L"Grid"), "\"toolbarSegment\":1", [state](HWND window) { return state(L"List")(window) + state(L"Grid")(window); }, "offon", flip(L"List"),
       "toolbarSegment=0"},
      {"toolbar menu", pick(L"Sort", 1), "\"toolbarMenu\":\"name\"", checkMark(L"Sort"), "Name", pick(L"Sort", 0), "toolbarMenu=\"date\""},
      {"toolbar search", type(L"Find", L"list"), "\"toolbarSearch\":\"list\"", typed(L"Find"), "list", type(L"Find", L"x"), "toolbarSearch=\"x\""},
      {"toolbar sidebar button", press(L"Sidebar"), "\"sidebar\":1", [](HWND) { return std::string(); }, "", press(L"Sidebar"), "sidebar=2"},
  };
}

} // namespace selftest::controls
