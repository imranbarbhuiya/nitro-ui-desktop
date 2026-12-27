// The error sheet: console errors and warnings, scripts that failed to load, and build errors, each symbolicated by the
// dev server's /symbolicate (the original file, line and column, a highlighted excerpt and the stack frames). Warnings
// and dismissed errors wait in a banner at the bottom of the window.
#include "DevHttp.hpp"
#include "DevInternal.hpp"

#include <NitroUIErrors/UncaughtErrorReporter.hpp>
#include <NitroModules/WindowsUIThread.hpp>
#include <winrt/Windows.ApplicationModel.DataTransfer.h>
#include <winrt/Microsoft.UI.Xaml.Documents.h>
#include <winrt/Windows.Data.Json.h>

#include <algorithm>
#include <cmath>
#include <cstdio>
#include <map>
#include <sstream>

namespace margelo::nitro::dev {

namespace {

namespace controls = mux::Controls;
namespace json = winrt::Windows::Data::Json;

struct Frame {
  std::wstring name;
  std::wstring file;
  int line = 0;
  int column = 0;
  bool internal = false;
  std::optional<std::string> editorLocation;
};

struct Token {
  std::wstring text;
  uint32_t light = 0;
  uint32_t dark = 0;
};

struct Source {
  std::wstring fileName;
  int firstLine = 1;
  int line = 0;
  int column = 0;
  std::optional<std::string> editorLocation;
  std::vector<std::vector<Token>> tokens;
};

struct Report {
  uint64_t id = 0;
  std::string message;
  std::string title;
  std::optional<std::wstring> symbolicatedMessage;
  std::optional<Source> source;
  std::vector<Frame> frames;
  int occurrences = 1;
  /** Where the dev server's /symbolicate answer for this report is: asked once, then resolved or failed. */
  enum class Symbolication { NotAsked, Pending, Done, Failed } symbolication = Symbolication::NotAsked;
  /** Why it failed, for the sheet. */
  std::string symbolicationError;

  bool isWarning() const {
    return title.ends_with("Warning");
  }
  std::wstring displayMessage() const {
    return symbolicatedMessage.value_or(std::wstring(winrt::to_hstring(message)));
  }
  /** The message without its stack trace. */
  std::wstring summary() const {
    std::wstringstream lines(displayMessage());
    std::wstring line;
    std::wstring result;
    while (std::getline(lines, line)) {
      const auto first = line.find_first_not_of(L" \t");
      if (first != std::wstring::npos && line.compare(first, 3, L"at ") == 0) {
        break;
      }
      result += (result.empty() ? L"" : L"\n") + line;
    }
    while (!result.empty() && iswspace(result.back())) {
      result.pop_back();
    }
    return result.empty() ? displayMessage() : result;
  }
};

struct ErrorState {
  std::optional<std::string> serverURL;
  std::optional<Callback<void()>> onReload;
  std::vector<Report> reports;
  std::optional<Report> buildError;
  size_t selected = 0;
  /** An error (not only warnings) asked for the sheet, and it wasn't dismissed since. */
  bool sheetRequested = false;
  bool showInternalFrames = false;
  uint64_t nextId = 1;
  controls::Grid sheet{nullptr};
  controls::Button banner{nullptr};
  /** What had the focus before the sheet took it, to give it back when the sheet goes. */
  winrt::weak_ref<mux::DependencyObject> returnFocus;
  /**
   The sheet asked for the focus and has not got it yet (it waits for the sheet's first layout): a redraw before then
   asks again, for its own sheet.
   */
  bool focusPending = false;
  /** errors::setDropping: a runtime is torn down. */
  bool dropping = false;
};

ErrorState& state() {
  static auto* shared = new ErrorState();
  return *shared;
}

void report() {
  nitroui::UncaughtErrorReporter::report(ErrorSource::UICallback, std::current_exception());
}

template <typename Function>
void guarded(Function&& function) {
  try {
    function();
  } catch (...) {
    report();
  }
}

Report* shownReport() {
  auto& s = state();
  if (s.buildError.has_value()) {
    return &*s.buildError;
  }
  return s.selected < s.reports.size() ? &s.reports[s.selected] : nullptr;
}

Report* findReport(uint64_t id) {
  auto& s = state();
  if (s.buildError.has_value() && s.buildError->id == id) {
    return &*s.buildError;
  }
  for (auto& report : s.reports) {
    if (report.id == id) {
      return &report;
    }
  }
  return nullptr;
}

using ui::removeElement;

std::wstring wide(const std::string& text) {
  return std::wstring(winrt::to_hstring(text));
}

// The dev server's answer is read leniently: a missing field or one of another type (a color that came out as null)
// gives the default, rather than losing the whole answer.
std::optional<json::IJsonValue> jsonField(const json::JsonObject& object, const wchar_t* key, json::JsonValueType type) {
  if (!object.HasKey(key)) {
    return std::nullopt;
  }
  const auto value = object.Lookup(key);
  return value.ValueType() == type ? std::optional<json::IJsonValue>(value) : std::nullopt;
}

std::wstring jsonString(const json::JsonObject& object, const wchar_t* key) {
  const auto value = jsonField(object, key, json::JsonValueType::String);
  return value.has_value() ? std::wstring(value->GetString()) : std::wstring();
}

double jsonNumber(const json::JsonObject& object, const wchar_t* key, double fallback = 0) {
  const auto value = jsonField(object, key, json::JsonValueType::Number);
  return value.has_value() && std::isfinite(value->GetNumber()) ? value->GetNumber() : fallback;
}

int jsonInt(const json::JsonObject& object, const wchar_t* key) {
  return static_cast<int>(std::clamp(jsonNumber(object, key), -1e9, 1e9));
}

std::optional<std::string> jsonOptionalString(const json::JsonObject& object, const wchar_t* key) {
  if (!object.HasKey(key)) {
    return std::nullopt;
  }
  const auto value = object.Lookup(key);
  if (value.ValueType() != json::JsonValueType::String) {
    return std::nullopt;
  }
  return winrt::to_string(value.GetString());
}

uint32_t rgb(double value) {
  auto packed = static_cast<uint64_t>(value);
  // `#rrggbbaa` colors arrive with their alpha.
  if (packed > 0xffffff) {
    packed >>= 8;
  }
  return static_cast<uint32_t>(packed & 0xffffff);
}

/** The dev server's /symbolicate answer, or nullopt when it isn't one. */
std::optional<std::tuple<std::wstring, std::vector<Frame>, std::optional<Source>>> parseSymbolication(const std::string& body) {
  json::JsonObject object{nullptr};
  if (!json::JsonObject::TryParse(winrt::to_hstring(body), object)) {
    return std::nullopt;
  }
  std::vector<Frame> frames;
  if (object.HasKey(L"frames") && object.Lookup(L"frames").ValueType() == json::JsonValueType::Array) {
    for (const auto& item : object.GetNamedArray(L"frames")) {
      if (item.ValueType() != json::JsonValueType::Object) {
        continue;
      }
      const auto frameObject = item.GetObject();
      Frame frame;
      frame.name = jsonString(frameObject, L"name");
      frame.file = jsonString(frameObject, L"file");
      frame.line = jsonInt(frameObject, L"line");
      frame.column = jsonInt(frameObject, L"column");
      const auto internal = jsonField(frameObject, L"internal", json::JsonValueType::Boolean);
      frame.internal = internal.has_value() && internal->GetBoolean();
      frame.editorLocation = jsonOptionalString(frameObject, L"editorLocation");
      frames.push_back(std::move(frame));
    }
  }
  std::optional<Source> source;
  if (object.HasKey(L"source") && object.Lookup(L"source").ValueType() == json::JsonValueType::Object) {
    const auto sourceObject = object.GetNamedObject(L"source");
    Source parsed;
    parsed.fileName = jsonString(sourceObject, L"fileName");
    parsed.firstLine = std::max(1, jsonInt(sourceObject, L"firstLine"));
    parsed.line = jsonInt(sourceObject, L"line");
    parsed.column = jsonInt(sourceObject, L"column");
    parsed.editorLocation = jsonOptionalString(sourceObject, L"editorLocation");
    if (sourceObject.HasKey(L"tokens") && sourceObject.Lookup(L"tokens").ValueType() == json::JsonValueType::Array) {
      for (const auto& lineValue : sourceObject.GetNamedArray(L"tokens")) {
        std::vector<Token> line;
        if (lineValue.ValueType() == json::JsonValueType::Array) {
          for (const auto& tokenValue : lineValue.GetArray()) {
            if (tokenValue.ValueType() != json::JsonValueType::Object) {
              continue;
            }
            const auto tokenObject = tokenValue.GetObject();
            line.push_back({jsonString(tokenObject, L"text"), rgb(jsonNumber(tokenObject, L"light")), rgb(jsonNumber(tokenObject, L"dark"))});
          }
        }
        parsed.tokens.push_back(std::move(line));
      }
    }
    source = std::move(parsed);
  }
  return std::make_tuple(jsonString(object, L"message"), std::move(frames), std::move(source));
}

void openInEditor(const std::string& location) {
  const auto server = state().serverURL;
  if (!server.has_value()) {
    return;
  }
  json::JsonObject body;
  body.Insert(L"location", json::JsonValue::CreateStringValue(winrt::to_hstring(location)));
  const std::string payload = winrt::to_string(body.Stringify());
  runWorker([url = joinURL(*server, "open-in-editor"), payload] {
    std::string response;
    const auto result = post(url, "application/json", payload, response, 5000, 64 * 1024);
    if (result.status == 204) {
      return;
    }
    const std::string reason = result.error.empty() ? "HTTP " + std::to_string(result.status) : result.error;
    windows::enqueueOnUIThread([reason] { errors::show("Could not open the editor: " + reason, "Error"); });
  });
}

void render();

/** The dev server's answer for report `id` arrived: `error` is empty for an HTTP 200, else why it failed. */
void applySymbolication(uint64_t id, const std::string& body, const std::string& error) {
  auto* report = findReport(id);
  if (report == nullptr) {
    return;
  }
  // The unsymbolicated report stays when the server can't symbolicate it; the sheet says so.
  auto parsed = error.empty() ? parseSymbolication(body) : std::nullopt;
  if (!parsed.has_value()) {
    report->symbolication = Report::Symbolication::Failed;
    report->symbolicationError = error.empty() ? "the answer is not a symbolicated stack" : error;
    render();
    return;
  }
  auto& [message, frames, source] = *parsed;
  if (!message.empty()) {
    report->symbolicatedMessage = message;
  }
  report->frames = std::move(frames);
  report->source = std::move(source);
  report->symbolication = Report::Symbolication::Done;
  render();
}

/** In a test run, what the dev server answered for a report, on stdout: the dev loop test prints it with its checks. */
void logSymbolication(const std::string& message, const HttpResult& result, const std::string& response) {
  if (!isTestRun()) {
    return;
  }
  std::string detail = "HTTP " + std::to_string(result.status) + (result.error.empty() ? "" : " (" + result.error + ")");
  if (result.status == 200) {
    try {
      if (const auto parsed = parseSymbolication(response)) {
        const auto& frames = std::get<1>(*parsed);
        const auto internal = std::count_if(frames.begin(), frames.end(), [](const Frame& frame) { return frame.internal; });
        detail += ", " + std::to_string(frames.size()) + " frames (" + std::to_string(internal) + " internal), source " +
                  (std::get<2>(*parsed).has_value() ? winrt::to_string(std::get<2>(*parsed)->fileName) : std::string("none"));
        if (!frames.empty()) {
          detail += ", first " + winrt::to_string(frames.front().file) + ":" + std::to_string(frames.front().line);
        }
      } else {
        detail += ", not a symbolication answer";
      }
    } catch (...) {
      detail += ", unreadable answer";
    }
  }
  // The stack the app sent, its first lines: which URL its frames name.
  std::string sent;
  size_t start = 0;
  for (int lines = 0; lines < 4 && start < message.size(); ++lines) {
    const size_t end = message.find('\n', start);
    sent += (sent.empty() ? "" : " | ") + message.substr(start, std::min<size_t>(160, (end == std::string::npos ? message.size() : end) - start));
    start = end == std::string::npos ? message.size() : end + 1;
  }
  std::printf("NITRO_DEV symbolicate: %s; sent: %s\n", detail.c_str(), sent.c_str());
  std::fflush(stdout);
}

void symbolicate(uint64_t id, const std::string& message, std::function<void()> then = nullptr) {
  auto& s = state();
  auto* report = findReport(id);
  if (!s.serverURL.has_value() || report == nullptr || report->symbolication != Report::Symbolication::NotAsked) {
    if (then) {
      then();
    }
    return;
  }
  report->symbolication = Report::Symbolication::Pending;
  const bool started = runWorker([id, message, url = joinURL(*s.serverURL, "symbolicate"), then] {
    std::string response;
    const auto result = post(url, "text/plain; charset=utf-8", message, response, 10000, 8 * 1024 * 1024);
    logSymbolication(message, result, response);
    std::string error;
    if (result.status != 200) {
      error = result.error.empty() ? "the dev server answered HTTP " + std::to_string(result.status) : result.error;
    }
    windows::enqueueOnUIThread([id, error = std::move(error), response = std::move(response), then] {
      guarded([&] { applySymbolication(id, response, error); });
      if (then) {
        guarded(then);
      }
    });
  });
  if (!started) {
    report->symbolication = Report::Symbolication::Failed;
    report->symbolicationError = "the app is exiting";
    if (then) {
      then();
    }
  }
}

controls::TextBlock mono(const std::wstring& value, double size = 12) {
  auto block = ui::text(value, size);
  block.FontFamily(mux::Media::FontFamily(L"Cascadia Mono,Consolas"));
  block.IsTextSelectionEnabled(true);
  return block;
}

mux::UIElement sourceCard(const Source& source) {
  auto border = controls::Border();
  border.Background(ui::brush(0xeff1f5, 0x1e1e2e));
  border.CornerRadius(mux::CornerRadius{6, 6, 6, 6});
  border.Padding(mux::Thickness{12, 10, 12, 10});
  controls::StackPanel stack;
  stack.Spacing(6);
  std::wstring location = source.fileName + L":" + std::to_wstring(source.line) + L":" + std::to_wstring(source.column);
  if (source.editorLocation.has_value()) {
    auto open = ui::button(location, [editor = *source.editorLocation] { openInEditor(editor); });
    open.Padding(mux::Thickness{6, 2, 6, 2});
    mux::Automation::AutomationProperties::SetName(open, winrt::hstring(L"Open " + location + L" in the editor"));
    stack.Children().Append(open);
  } else {
    stack.Children().Append(mono(location));
  }
  controls::RichTextBlock code;
  code.FontFamily(mux::Media::FontFamily(L"Cascadia Mono,Consolas"));
  code.FontSize(12);
  code.IsTextSelectionEnabled(true);
  const bool dark = ui::isDark();
  for (size_t index = 0; index < source.tokens.size(); ++index) {
    const int number = source.firstLine + static_cast<int>(index);
    mux::Documents::Paragraph paragraph;
    mux::Documents::Run gutter;
    wchar_t prefix[16];
    swprintf(prefix, std::size(prefix), L"%c %4d  ", number == source.line ? L'>' : L' ', number);
    gutter.Text(prefix);
    gutter.Foreground(ui::brush(0x8c8fa1, 0x7f849c));
    paragraph.Inlines().Append(gutter);
    for (const auto& token : source.tokens[index]) {
      mux::Documents::Run run;
      run.Text(winrt::hstring(token.text));
      const uint32_t color = dark ? token.dark : token.light;
      run.Foreground(mux::Media::SolidColorBrush(winrt::Windows::UI::Color{255, static_cast<uint8_t>(color >> 16), static_cast<uint8_t>((color >> 8) & 0xff),
                                                                         static_cast<uint8_t>(color & 0xff)}));
      paragraph.Inlines().Append(run);
    }
    code.Blocks().Append(paragraph);
  }
  stack.Children().Append(code);
  border.Child(stack);
  mux::Automation::AutomationProperties::SetName(border, winrt::hstring(L"Source " + location));
  return border;
}

mux::UIElement frameRow(const Frame& frame) {
  const std::wstring location = frame.file + L":" + std::to_wstring(frame.line) + L":" + std::to_wstring(frame.column);
  controls::StackPanel row;
  row.Spacing(1);
  auto name = ui::text(frame.name, 12.5, true);
  row.Children().Append(name);
  if (frame.editorLocation.has_value()) {
    controls::HyperlinkButton link;
    link.Content(winrt::box_value(winrt::hstring(location)));
    link.Padding(mux::Thickness{0, 0, 0, 0});
    link.FontSize(12);
    link.Click([editor = *frame.editorLocation](auto&&, auto&&) { guarded([&] { openInEditor(editor); }); });
    mux::Automation::AutomationProperties::SetName(link, winrt::hstring(location));
    row.Children().Append(link);
  } else {
    auto file = mono(location, 12);
    file.Opacity(0.7);
    row.Children().Append(file);
  }
  if (frame.internal) {
    row.Opacity(0.6);
  }
  mux::Automation::AutomationProperties::SetName(row, winrt::hstring(frame.name + L" " + location));
  return row;
}

void dismiss();
void navigate(int delta);

/** Takes the sheet away, giving the focus back to what had it before if the sheet had it. */
void removeSheet() {
  auto& s = state();
  if (s.sheet == nullptr) {
    return;
  }
  const bool hadFocus = ui::hasFocusWithin(s.sheet);
  removeElement(s.sheet);
  s.sheet = nullptr;
  s.focusPending = false;
  if (hadFocus) {
    ui::restoreFocus(s.returnFocus);
  }
  s.returnFocus = nullptr;
}

void drawSheet() {
  auto& s = state();
  const Report* report = shownReport();
  if (report == nullptr || !(s.sheetRequested || s.buildError.has_value()) || ui::isReloading()) {
    removeSheet();
    return;
  }
  auto layer = ui::layer(true);
  if (layer == nullptr) {
    removeSheet();
    return;
  }
  // Drawn again (an answer from the dev server, another error): the focus stays where it is in the sheet's place, or
  // goes to the sheet still if the one replaced had not got it yet (two errors in one turn: before its first layout).
  const bool redraw = s.sheet != nullptr;
  const bool hadFocus = redraw && (ui::hasFocusWithin(s.sheet) || s.focusPending);
  if (!redraw) {
    s.returnFocus = ui::appFocus();
  }
  removeElement(s.sheet);
  s.sheet = nullptr;
  const bool blocking = s.buildError.has_value();
  // Dims the app behind the sheet and takes its clicks.
  controls::Grid scrim;
  scrim.Background(mux::Media::SolidColorBrush(winrt::Windows::UI::Color{blocking ? uint8_t(160) : uint8_t(110), 0, 0, 0}));
  auto card = ui::card();
  card.HorizontalAlignment(mux::HorizontalAlignment::Stretch);
  card.VerticalAlignment(blocking ? mux::VerticalAlignment::Stretch : mux::VerticalAlignment::Center);
  card.MaxWidth(760);
  card.Margin(mux::Thickness{24, 24, 24, 24});
  card.Padding(mux::Thickness{20, 16, 20, 16});
  mux::Automation::AutomationProperties::SetAutomationId(card, L"DevErrorSheet");
  mux::Automation::AutomationProperties::SetName(card, winrt::hstring(wide(report->title)));

  controls::Grid layout;
  layout.RowSpacing(12);
  for (const auto height : {mux::GridLength{1, mux::GridUnitType::Auto}, mux::GridLength{1, mux::GridUnitType::Star}, mux::GridLength{1, mux::GridUnitType::Auto}}) {
    controls::RowDefinition row;
    row.Height(height);
    layout.RowDefinitions().Append(row);
  }

  // Title, repeat count and position.
  controls::Grid header;
  controls::ColumnDefinition grow;
  grow.Width({1, mux::GridUnitType::Star});
  header.ColumnDefinitions().Append(grow);
  header.ColumnDefinitions().Append(controls::ColumnDefinition());
  controls::StackPanel titleRow;
  titleRow.Orientation(controls::Orientation::Horizontal);
  titleRow.Spacing(8);
  auto title = ui::text(wide(report->title), 18, true);
  title.Foreground(report->isWarning() ? ui::brush(0x9d5d00, 0xfce100) : ui::brush(0xc42b1c, 0xff99a4));
  mux::Automation::AutomationProperties::SetAutomationId(title, L"DevErrorTitle");
  titleRow.Children().Append(title);
  if (report->occurrences > 1) {
    auto count = ui::text(L"×" + std::to_wstring(report->occurrences), 13, true);
    count.VerticalAlignment(mux::VerticalAlignment::Center);
    mux::Automation::AutomationProperties::SetName(count, winrt::hstring(L"Repeated " + std::to_wstring(report->occurrences) + L" times"));
    titleRow.Children().Append(count);
  }
  header.Children().Append(titleRow);
  if (!blocking && s.reports.size() > 1) {
    controls::StackPanel pager;
    pager.Orientation(controls::Orientation::Horizontal);
    pager.Spacing(6);
    auto previous = ui::button(L"‹", [] { navigate(-1); });
    previous.IsEnabled(s.selected > 0);
    mux::Automation::AutomationProperties::SetName(previous, L"Previous error");
    pager.Children().Append(previous);
    auto position = ui::text(std::to_wstring(s.selected + 1) + L" of " + std::to_wstring(s.reports.size()), 12.5);
    position.VerticalAlignment(mux::VerticalAlignment::Center);
    pager.Children().Append(position);
    auto next = ui::button(L"›", [] { navigate(1); });
    next.IsEnabled(s.selected + 1 < s.reports.size());
    mux::Automation::AutomationProperties::SetName(next, L"Next error");
    pager.Children().Append(next);
    controls::Grid::SetColumn(pager, 1);
    header.Children().Append(pager);
  }
  layout.Children().Append(header);

  // Message, source excerpt, stack.
  controls::StackPanel details;
  details.Spacing(12);
  auto message = ui::text(report->summary(), 14);
  message.IsTextSelectionEnabled(true);
  message.FontFamily(blocking ? mux::Media::FontFamily(L"Cascadia Mono,Consolas") : mux::Media::FontFamily(L"Segoe UI Variable Text,Segoe UI"));
  mux::Automation::AutomationProperties::SetAutomationId(message, L"DevErrorMessage");
  details.Children().Append(message);
  if (report->source.has_value()) {
    details.Children().Append(sourceCard(*report->source));
  }
  const size_t internal = static_cast<size_t>(std::count_if(report->frames.begin(), report->frames.end(), [](const Frame& frame) { return frame.internal; }));
  if (!report->frames.empty()) {
    details.Children().Append(ui::text(L"Call stack", 13, true));
    controls::StackPanel frames;
    frames.Spacing(8);
    mux::Automation::AutomationProperties::SetAutomationId(frames, L"DevErrorFrames");
    // A panel has an automation peer (and a place in the UI Automation tree) only with a name.
    mux::Automation::AutomationProperties::SetName(frames, L"Call stack");
    for (const auto& frame : report->frames) {
      if (frame.internal && !s.showInternalFrames) {
        continue;
      }
      frames.Children().Append(frameRow(frame));
    }
    details.Children().Append(frames);
    if (internal > 0) {
      auto toggle = ui::button(s.showInternalFrames ? L"Hide internal frames" : L"Show " + std::to_wstring(internal) + L" internal frames", [] {
        state().showInternalFrames = !state().showInternalFrames;
        render();
      });
      details.Children().Append(toggle);
    }
  } else if (report->symbolication == Report::Symbolication::Pending || report->symbolication == Report::Symbolication::Failed) {
    const bool failed = report->symbolication == Report::Symbolication::Failed;
    auto status = ui::text(failed ? L"Could not resolve the stack: " + wide(report->symbolicationError) + L"." : L"Resolving the stack…", 12);
    status.Opacity(0.75);
    mux::Automation::AutomationProperties::SetAutomationId(status, L"DevErrorStackStatus");
    details.Children().Append(status);
  }
  controls::ScrollViewer scroller;
  scroller.Content(details);
  scroller.HorizontalScrollBarVisibility(controls::ScrollBarVisibility::Disabled);
  controls::Grid::SetRow(scroller, 1);
  layout.Children().Append(scroller);

  // Actions.
  controls::StackPanel actions;
  actions.Orientation(controls::Orientation::Horizontal);
  actions.Spacing(8);
  actions.HorizontalAlignment(mux::HorizontalAlignment::Right);
  auto copy = ui::button(L"Copy", [] {
    const Report* shown = shownReport();
    if (shown == nullptr) {
      return;
    }
    winrt::Windows::ApplicationModel::DataTransfer::DataPackage package;
    package.SetText(winrt::hstring(winrt::to_hstring(shown->title) + L"\n" + shown->displayMessage()));
    winrt::Windows::ApplicationModel::DataTransfer::Clipboard::SetContent(package);
  });
  actions.Children().Append(copy);
  mux::Controls::Button dismissButton{nullptr};
  if (!blocking) {
    dismissButton = ui::button(L"Dismiss (Esc)", [] { dismiss(); });
    mux::Automation::AutomationProperties::SetName(dismissButton, L"Dismiss");
    actions.Children().Append(dismissButton);
  }
  auto reload = ui::button(L"Reload (Ctrl+R)", [] { errors::callReloadHandler(); });
  mux::Automation::AutomationProperties::SetName(reload, L"Reload");
  actions.Children().Append(reload);
  controls::Grid::SetRow(actions, 2);
  layout.Children().Append(actions);

  card.Child(layout);
  scrim.Children().Append(card);
  layer.Children().Append(scrim);
  s.sheet = scrim;
  // The sheet is modal: the focus goes in (once it is in the tree), so Enter and Space don't act on the app under it.
  s.focusPending = false;
  if (!redraw || hadFocus) {
    s.focusPending = true;
    ui::focusWhenLoaded(dismissButton != nullptr ? dismissButton : reload, [sheet = winrt::make_weak(scrim)] {
      auto& s = state();
      if (s.sheet != nullptr && s.sheet == sheet.get()) {
        s.focusPending = false;
      }
    });
  }
}

void drawBanner() {
  auto& s = state();
  removeElement(s.banner);
  s.banner = nullptr;
  size_t warnings = 0;
  for (const auto& report : s.reports) {
    warnings += report.isWarning() ? 1 : 0;
  }
  const size_t errorCount = s.reports.size() - warnings;
  if (launcher::visible() || ui::menuVisible() || s.sheetRequested || s.sheet != nullptr || s.buildError.has_value() || s.reports.empty()) {
    return;
  }
  auto layer = ui::layer(false);
  if (layer == nullptr) {
    return;
  }
  std::wstring label;
  if (errorCount > 0) {
    label = std::to_wstring(errorCount) + (errorCount == 1 ? L" error" : L" errors");
  }
  if (warnings > 0) {
    label += (label.empty() ? L"" : L", ") + std::to_wstring(warnings) + (warnings == 1 ? L" warning" : L" warnings");
  }
  controls::Button banner;
  banner.Content(winrt::box_value(winrt::hstring(label)));
  banner.HorizontalAlignment(mux::HorizontalAlignment::Center);
  banner.VerticalAlignment(mux::VerticalAlignment::Bottom);
  banner.Margin(mux::Thickness{0, 0, 0, 20});
  banner.CornerRadius(mux::CornerRadius{16, 16, 16, 16});
  banner.Padding(mux::Thickness{16, 6, 16, 6});
  banner.Foreground(mux::Media::SolidColorBrush(winrt::Windows::UI::Colors::White()));
  banner.Background(errorCount > 0 ? ui::brush(0xc42b1c, 0xc42b1c) : ui::brush(0x9d5d00, 0x9d5d00));
  mux::Automation::AutomationProperties::SetName(banner, winrt::hstring(label));
  mux::Automation::AutomationProperties::SetAutomationId(banner, L"DevErrorBanner");
  banner.Click([](auto&&, auto&&) {
    guarded([] {
      state().sheetRequested = true;
      errors::present();
    });
  });
  layer.Children().Append(banner);
  s.banner = banner;
}

void render() {
  drawSheet();
  drawBanner();
}

void dismiss() {
  auto& s = state();
  s.sheetRequested = false;
  removeSheet();
  drawBanner();
}

void navigate(int delta) {
  auto& s = state();
  if (s.buildError.has_value() || s.reports.empty()) {
    return;
  }
  const auto next = static_cast<int64_t>(s.selected) + delta;
  if (next >= 0 && next < static_cast<int64_t>(s.reports.size())) {
    s.selected = static_cast<size_t>(next);
    render();
  }
}

} // namespace

namespace errors {

void setReloadHandler(std::optional<Callback<void()>> handler) {
  state().onReload = std::move(handler);
}

bool hasReloadHandler() {
  return state().onReload.has_value();
}

void callReloadHandler() {
  auto& s = state();
  if (s.onReload.has_value()) {
    s.onReload->callAndForget();
  } else {
    DevSession::reload();
  }
}

void configure(const std::string& url) {
  const auto valid = serverURL(url);
  if (!valid.has_value() || (*valid != url && *valid + "/" != url)) {
    throw std::invalid_argument("DevErrors.configure needs an http or https server URL, got \"" + redactedServerURL(url) + "\".");
  }
  state().serverURL = *valid;
}

/** While a runtime is torn down: printed, not shown. */
static bool dropped(const std::string& message, const std::string& title) {
  if (!state().dropping) {
    return false;
  }
  std::printf("NITRO_DEV dropped while the old runtime was torn down: %s: %s\n", title.c_str(), message.c_str());
  std::fflush(stdout);
  return true;
}

void show(const std::string& message, const std::string& title) {
  auto& s = state();
  if (dropped(message, title)) {
    return;
  }
  ui::hideLoading();
  uint64_t id = 0;
  bool needsSymbolication = true;
  const auto existing = std::find_if(s.reports.begin(), s.reports.end(), [&](const Report& report) { return report.message == message && report.title == title; });
  if (existing != s.reports.end()) {
    existing->occurrences += 1;
    s.selected = static_cast<size_t>(existing - s.reports.begin());
    id = existing->id;
    needsSymbolication = existing->symbolication == Report::Symbolication::NotAsked;
  } else {
    Report report;
    report.id = s.nextId++;
    report.message = message;
    report.title = title;
    id = report.id;
    s.reports.push_back(std::move(report));
    s.selected = s.reports.size() - 1;
  }
  if (!title.ends_with("Warning")) {
    s.sheetRequested = true;
  }
  if (needsSymbolication) {
    symbolicate(id, message);
  }
  render();
}

void showLoadError(const std::string& message, const std::string& title) {
  if (dropped(message, title)) {
    return;
  }
  show(message, title);
  state().sheetRequested = true;
  present();
}

void showBuildError(const std::string& message, const std::string& title) {
  auto& s = state();
  if (dropped(message, title)) {
    return;
  }
  ui::hideLoading();
  Report report;
  report.id = s.nextId++;
  report.message = message;
  report.title = title;
  const uint64_t id = report.id;
  s.buildError = std::move(report);
  symbolicate(id, message, [] { present(); });
  render();
}

void hideBuildError() {
  auto& s = state();
  if (!s.buildError.has_value()) {
    return;
  }
  s.buildError.reset();
  render();
}

void setDropping(bool dropping) {
  state().dropping = dropping;
}

void hide() {
  auto& s = state();
  s.reports.clear();
  s.buildError.reset();
  s.selected = 0;
  s.sheetRequested = false;
  removeSheet();
  removeElement(s.banner);
  s.banner = nullptr;
}

void present() {
  render();
}

void updateBanner() {
  drawBanner();
}

bool sheetVisible() {
  return state().sheet != nullptr;
}

size_t reportCount() {
  return state().reports.size();
}

bool dismissSheet() {
  auto& s = state();
  if (s.sheet == nullptr || s.buildError.has_value()) {
    return false;
  }
  dismiss();
  return true;
}

void shutdown() {
  auto& s = state();
  s.reports.clear();
  s.buildError.reset();
  s.sheetRequested = false;
  s.onReload.reset();
  s.sheet = nullptr;
  s.banner = nullptr;
  s.returnFocus = nullptr;
}

} // namespace errors

void registerErrorRedraws() {
  ui::onLayerChanged([] {
    auto& s = state();
    s.sheet = nullptr;
    s.banner = nullptr;
    render();
  });
}

void releaseErrorCallbacks() {
  state().onReload.reset();
}

} // namespace margelo::nitro::dev
