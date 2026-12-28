#include "WinUI.hpp"
#include "ReloadSignal.hpp"
#include "WidgetBoard.hpp"
#include "WidgetStore.hpp"
#include <NitroModules/WindowsUIThread.hpp>
#include <NitroUISwiftUI/HybridSwiftUITree.hpp>
#include <NitroWidgets/DeclaredWidgets.hpp>
#include <NitroWidgets/HybridWidgetProvider.hpp>
#include <NitroWidgets/WidgetHost.hpp>
#include <NitroWindows/ShellLauncher.hpp>
#include <algorithm>
#include <appmodel.h>
#include <chrono>
#include <cstdio>
#include <d2d1_3.h>
#include <fstream>
#include <io.h>
#include <map>
#include <optional>
#include <share.h>
#include <shellapi.h>
#include <stdexcept>
#include <winrt/Windows.Data.Json.h>
#include <winrt/Windows.System.h>

namespace margelo::nitro::widgets {
namespace {

using winrt::Windows::System::DispatcherQueue;
using winrt::Windows::System::DispatcherQueueTimer;
using Tree = std::shared_ptr<swiftui::HybridSwiftUITreeSpec>;

constexpr double kSecond = 1000;
constexpr double kMinute = 60 * kSecond;
// How long JavaScript gets to return a timeline, as on Apple's platforms.
constexpr double kDeadline = 10 * kSecond;
// A widget without a picture shows its placeholder when the timeline takes longer than this.
constexpr double kPlaceholderDelay = 0.5 * kSecond;
constexpr double kRetry = 15 * kMinute;
// The board blanks a picture briefly for each update, so a widget is not redrawn more often than this by itself.
constexpr double kLeastBetweenLoads = kMinute;
constexpr double kLeastBetweenHiddenLoads = 15 * kMinute;
// An app that stores data many times a second gets one reload for all of it.
constexpr double kLeastBetweenRequests = 2 * kSecond;

double nowMilliseconds() {
  using namespace std::chrono;
  return static_cast<double>(duration_cast<milliseconds>(system_clock::now().time_since_epoch()).count());
}

winrt::Windows::Foundation::TimeSpan span(double milliseconds) {
  // A day at most: a later date is looked at again then.
  return std::chrono::milliseconds(static_cast<int64_t>(std::clamp(milliseconds, 1.0, 24 * 60 * kMinute)));
}

std::string message(const std::exception_ptr& error) {
  try {
    std::rethrow_exception(error);
  } catch (const std::exception& exception) {
    return exception.what();
  } catch (const winrt::hresult_error& exception) {
    return winrt::to_string(exception.message());
  } catch (...) {
    return "Unknown error";
  }
}

void report(const std::string& text) {
  SYSTEMTIME time;
  GetLocalTime(&time);
  std::fprintf(stderr, "%02d:%02d:%02d [widgets] %s\n", time.wHour, time.wMinute, time.wSecond, text.c_str());
  std::fflush(stderr);
}

const DeclaredWidget* declared(const std::string& kind) {
  const auto widgets = declaredWidgets();
  const auto found = std::find_if(widgets.begin(), widgets.end(), [&kind](const DeclaredWidget& widget) { return kind == widget.kind; });
  return found == widgets.end() ? nullptr : &*found;
}

std::string backgroundOf(const std::string& kind) {
  const auto* widget = declared(kind);
  return widget == nullptr || widget->background == nullptr ? "" : widget->background;
}

std::shared_ptr<const WidgetCallbacks> callbacksOf(const std::string& kind) {
  auto callbacks = WidgetCallbacks::find(kind);
  if (callbacks == nullptr) throw std::runtime_error("No JavaScript provider is registered for the widget kind \"" + kind + "\".");
  return callbacks;
}

Tree textTree(const std::string& text) {
  const swiftui::SwiftUIFont font(std::nullopt, 11, std::nullopt, swiftui::SwiftUIFontDesign::MONOSPACED);
  const swiftui::SwiftUIModifiers modifiers(std::nullopt, std::nullopt, "red", std::nullopt, std::nullopt, std::nullopt);
  return std::make_shared<swiftui::HybridSwiftUITree>(std::vector<swiftui::SwiftUINode>{swiftui::SwiftUITextNode(text, font, std::nullopt, false, modifiers)}, 0);
}

/** The entry to show at `now`: the last one whose date has come, or the first. */
const WidgetTimelineEntry& entryAt(const std::vector<WidgetTimelineEntry>& entries, double now) {
  const WidgetTimelineEntry* current = &entries.front();
  for (const auto& entry : entries) {
    if (entry.date <= now) current = &entry;
  }
  return *current;
}

/** One widget the user placed. Lives on the UI thread. */
struct Live {
  board::Placed widget;
  std::vector<WidgetTimelineEntry> entries;
  /** When to ask for the next timeline, or never. */
  std::optional<double> reloadAt;
  /** The timeline came from a load that ended, well or not. */
  bool loaded = false;
  bool drawn = false;
  bool loading = false;
  /** The app asked for a reload that has not started. */
  bool requested = false;
  double lastLoad = 0;
  /** Counts loads, so a late answer to an earlier one is dropped. */
  uint64_t load = 0;
  DispatcherQueueTimer wake{nullptr};
  DispatcherQueueTimer deadline{nullptr};
  DispatcherQueueTimer placeholder{nullptr};
  DispatcherQueueTimer request{nullptr};
};

class Session {
public:
  explicit Session(DispatcherQueue queue) : _queue(std::move(queue)) {}

  /** A widget the board told us about: a new one, a resized one, or one it shows or hides. */
  void update(board::Placed widget) {
    const auto id = std::wstring(widget.id);
    auto [found, created] = _live.try_emplace(id);
    auto& live = found->second;
    const bool resized = created || live.widget.family != widget.family;
    live.widget = std::move(widget);
    if (resized) {
      live.entries.clear();
      load(live);
    } else if (live.loaded) {
      refresh(live);
    }
  }

  void hide(const winrt::hstring& id) {
    const auto found = _live.find(std::wstring(id));
    if (found == _live.end()) return;
    found->second.widget.active = false;
    schedule(found->second);
  }

  void remove(const winrt::hstring& id) {
    const auto found = _live.find(std::wstring(id));
    if (found == _live.end()) return;
    stopTimers(found->second);
    _live.erase(found);
    _sent.erase(std::wstring(id));
  }

  void reload(const std::string& kind) {
    for (auto& [id, live] : _live) {
      if (live.widget.kind != kind) continue;
      // A running load may have read the old data. It finishes first, or frequent requests would never let one finish.
      live.requested = true;
      if (!live.loading) loadRequested(live);
    }
  }

  bool empty() const {
    return _live.empty();
  }

  void clear() {
    for (auto& [id, live] : _live) stopTimers(live);
    _live.clear();
  }

private:
  static void stopTimers(Live& live) {
    for (auto* timer : {&live.wake, &live.deadline, &live.placeholder, &live.request}) {
      if (*timer != nullptr) timer->Stop();
      *timer = nullptr;
    }
  }

  /** Runs `task` with the widget after `delay`, unless the widget is gone or the returned timer is stopped. */
  DispatcherQueueTimer after(const Live& live, double delay, std::function<void(Live&)> task) {
    auto timer = _queue.CreateTimer();
    timer.IsRepeating(false);
    timer.Interval(span(delay));
    timer.Tick([this, id = std::wstring(live.widget.id), task = std::move(task)](auto&&, auto&&) {
      const auto found = _live.find(id);
      if (found != _live.end()) task(found->second);
    });
    timer.Start();
    return timer;
  }

  void loadRequested(Live& live) {
    const double wait = live.lastLoad + kLeastBetweenRequests - nowMilliseconds();
    // The clock may have been set back.
    if (wait <= 0 || wait > kLeastBetweenRequests) return load(live);
    if (live.request == nullptr) live.request = after(live, wait, [this](Live& due) { load(due); });
  }

  void load(Live& live) {
    const uint64_t load = ++live.load;
    stopTimers(live);
    live.loading = true;
    live.requested = false;
    live.lastLoad = nowMilliseconds();
    const auto kind = live.widget.kind;
    if (!live.drawn) {
      live.placeholder = after(live, kPlaceholderDelay, [this](Live& late) { showPlaceholder(late); });
    }
    live.deadline = after(live, kDeadline, [this, load, kind](Live& late) {
      if (late.load == load) fail(late, "The " + kind + " timeline did not finish within 10 seconds.");
    });
    // The listeners may run on any thread, and after the widget or the session is gone from the board.
    const auto finish = [this, id = std::wstring(live.widget.id), load](std::function<void(Live&)> task) {
      windows::enqueueOnUIThread([this, id, load, task = std::move(task)] {
        const auto found = _live.find(id);
        if (found != _live.end() && found->second.load == load) task(found->second);
      });
    };
    try {
      const auto promise = callbacksOf(kind)->timeline.callSync(board::context(live.widget.family, false));
      promise.addOnResolvedListener([this, finish](const WidgetTimeline& timeline) { finish([this, timeline](Live& ready) { succeed(ready, timeline); }); });
      promise.addOnRejectedListener([this, finish](const std::exception_ptr& error) { finish([this, text = message(error)](Live& ready) { fail(ready, text); }); });
    } catch (...) {
      fail(live, message(std::current_exception()));
    }
  }

  void succeed(Live& live, const WidgetTimeline& timeline) {
    if (timeline.entries.empty()) return fail(live, "The " + live.widget.kind + " timeline has no entries.");
    live.entries = timeline.entries;
    const double now = nowMilliseconds();
    switch (timeline.reloadPolicy) {
      case WidgetReloadPolicy::NEVER:
        live.reloadAt = std::nullopt;
        break;
      case WidgetReloadPolicy::AFTER:
        if (timeline.reloadDate && std::isfinite(*timeline.reloadDate)) {
          live.reloadAt = std::max(*timeline.reloadDate, now + kLeastBetweenLoads);
          break;
        }
        [[fallthrough]];
      case WidgetReloadPolicy::ATEND:
        // A timeline that has already ended gives no time for the next one, so the system picks it.
        live.reloadAt = live.entries.back().date > now ? live.entries.back().date + kLeastBetweenLoads : now + kRetry;
        break;
    }
    finishLoad(live);
  }

  void fail(Live& live, const std::string& reason) {
    // A later answer to this load no longer counts.
    live.load++;
    report("The " + live.widget.kind + " widget failed to render: " + reason);
    live.reloadAt = nowMilliseconds() + kRetry;
#if defined(NITRO_DEBUG)
    live.entries = {WidgetTimelineEntry(0, textTree(reason), std::nullopt)};
#else
    // Keeps the last timeline that succeeded, so a short network problem does not clear the widget.
    if (live.entries.empty()) {
      try {
        live.entries = callbacksOf(live.widget.kind)->savedEntries.callSync(board::context(live.widget.family, false));
      } catch (...) {
        report("The saved " + live.widget.kind + " timeline failed to load: " + message(std::current_exception()));
      }
    }
#endif
    finishLoad(live);
  }

  void finishLoad(Live& live) {
    stopTimers(live);
    live.loading = false;
    live.loaded = true;
    const auto id = std::wstring(live.widget.id);
    if (live.entries.empty()) {
      showPlaceholder(live);
      if (auto* shown = find(id)) schedule(*shown);
    } else {
      show(live);
    }
    if (auto* shown = find(id); shown != nullptr && shown->requested && !shown->loading) loadRequested(*shown);
  }

  /** The widget, unless it is gone. Calling the board may let it remove a widget meanwhile, so look again after `send`. */
  Live* find(const std::wstring& id) {
    const auto found = _live.find(id);
    return found == _live.end() ? nullptr : &found->second;
  }

  void showPlaceholder(Live& live) {
    try {
      const auto tree = callbacksOf(live.widget.kind)->placeholder.callSync(board::context(live.widget.family, false));
      send(live, *tree, {live.widget.family, backgroundOf(live.widget.kind), "", true, nowMilliseconds()});
    } catch (...) {
      report("The " + live.widget.kind + " placeholder failed to render: " + message(std::current_exception()));
    }
  }

  void show(Live& live) {
    const double now = nowMilliseconds();
    const auto id = std::wstring(live.widget.id);
    const auto entry = entryAt(live.entries, now);
    std::optional<double> changesAt;
    try {
      changesAt = send(live, *entry.view, {live.widget.family, backgroundOf(live.widget.kind), entry.url.value_or(""), false, now});
    } catch (...) {
      report("Could not draw the " + live.widget.kind + " widget: " + message(std::current_exception()));
    }
    if (auto* shown = find(id)) schedule(*shown, changesAt);
  }

  /** Sends the card, unless the board already shows it. */
  std::optional<double> send(Live& live, swiftui::HybridSwiftUITreeSpec& tree, const board::CardOptions& options) {
    auto card = board::card(tree, options);
    live.drawn = true;
    const auto id = live.widget.id;
    auto& sent = _sent[std::wstring(id)];
    if (sent.first == card.cardTemplate && sent.second == card.data) return card.changesAt;
    board::provider::WidgetUpdateRequestOptions update(id);
    update.Template(renderer::toHString(card.cardTemplate));
    update.Data(renderer::toHString(card.data));
    sent = {std::move(card.cardTemplate), std::move(card.data)};
    try {
      board::provider::WidgetManager::GetDefault().UpdateWidget(update);
    } catch (...) {
      _sent.erase(std::wstring(id));
      throw;
    }
    return card.changesAt;
  }

  /** The board shows the widget again: catches up with the timers that waited while it was hidden. */
  void refresh(Live& live) {
    if (live.reloadAt && *live.reloadAt <= nowMilliseconds()) {
      const auto id = std::wstring(live.widget.id);
      if (!live.entries.empty()) show(live);
      if (auto* shown = find(id)) load(*shown);
    } else if (!live.entries.empty()) {
      show(live);
    }
  }

  /** Wakes the widget for its next entry, its next timeline or, while the board shows it, a relative date that changes. */
  void schedule(Live& live, std::optional<double> changesAt = std::nullopt) {
    if (live.wake != nullptr) live.wake.Stop();
    live.wake = nullptr;
    const double now = nowMilliseconds();
    std::optional<double> next = live.widget.active ? changesAt : std::nullopt;
    const auto consider = [&next](double time) { next = std::min(next.value_or(time), time); };
    for (const auto& entry : live.entries) {
      if (entry.date > now) consider(entry.date);
    }
    if (live.reloadAt) consider(live.widget.active ? *live.reloadAt : std::max(*live.reloadAt, now + kLeastBetweenHiddenLoads));
    if (!next) return;
    // A little late rather than early, so what changes then has changed.
    live.wake = after(live, *next - now + 50, [this](Live& due) {
      if (due.reloadAt && *due.reloadAt <= nowMilliseconds()) {
        load(due);
      } else if (!due.entries.empty()) {
        show(due);
      }
    });
  }

  DispatcherQueue _queue;
  std::map<std::wstring, Live> _live;
  /** The last card of each widget. */
  std::map<std::wstring, std::pair<std::string, std::string>> _sent;
};

void openFromWidget(const winrt::hstring& data) {
  winrt::Windows::Data::Json::JsonObject values;
  if (winrt::Windows::Data::Json::JsonObject::TryParse(data, values) && values.HasKey(L"url")) {
    const auto url = renderer::toUtf8(values.GetNamedString(L"url"));
    auto opening = windows::shell::openUrl(url, windows::shell::UrlApi::Linking);
    opening.addOnResolvedListener([url](bool opened) {
      if (!opened) report("No app opened a widget's link: " + url);
    });
    opening.addOnRejectedListener([](const std::exception_ptr& error) { report("Could not open a widget's link: " + message(error)); });
    return;
  }
  wchar_t id[APPLICATION_USER_MODEL_ID_MAX_LENGTH];
  UINT32 length = static_cast<UINT32>(std::size(id));
  winrt::check_win32(GetCurrentApplicationUserModelId(&length, id));
  const std::wstring app = std::wstring(L"shell:AppsFolder\\") + id;
  const auto result = reinterpret_cast<INT_PTR>(ShellExecuteW(nullptr, L"open", app.c_str(), nullptr, nullptr, SW_SHOWNORMAL));
  if (result <= 32) report("Could not open the app from a widget (error " + std::to_string(result) + ").");
}

/** Set while the provider serves. UI thread. */
Session* session = nullptr;

void onSession(std::function<void(Session&)> task) {
  windows::enqueueOnUIThread([task = std::move(task)] {
    if (session == nullptr) return;
    task(*session);
  });
}

/** What the board calls, over COM. The calls only queue work: the board waits for each of them. */
struct Provider : winrt::implements<Provider, board::provider::IWidgetProvider> {
  void CreateWidget(board::provider::WidgetContext const& context) {
    update(context);
  }
  void DeleteWidget(winrt::hstring const& id, winrt::hstring const&) {
    onSession([id](Session& current) {
      current.remove(id);
      if (current.empty()) PostQuitMessage(0);
    });
  }
  void OnActionInvoked(board::provider::WidgetActionInvokedArgs const& args) {
    if (args.Verb() != board::kOpenVerb) return;
    onSession([data = args.Data()](Session&) { openFromWidget(data); });
  }
  void OnWidgetContextChanged(board::provider::WidgetContextChangedArgs const& args) {
    update(args.WidgetContext());
  }
  void Activate(board::provider::WidgetContext const& context) {
    auto widget = board::placed(context);
    widget.active = true;
    onSession([widget](Session& current) { current.update(widget); });
  }
  void Deactivate(winrt::hstring const& id) {
    onSession([id](Session& current) { current.hide(id); });
  }

private:
  static void update(board::provider::WidgetContext const& context) {
    onSession([widget = board::placed(context)](Session& current) { current.update(widget); });
  }
};

struct ProviderFactory : winrt::implements<ProviderFactory, IClassFactory> {
  HRESULT __stdcall CreateInstance(IUnknown* outer, REFIID iid, void** result) noexcept final {
    *result = nullptr;
    if (outer != nullptr) return CLASS_E_NOAGGREGATION;
    try {
      return winrt::make<Provider>().as(iid, result);
    } catch (...) {
      return winrt::to_hresult();
    }
  }
  HRESULT __stdcall LockServer(BOOL) noexcept final {
    return S_OK;
  }
};

void unloadScript(const WidgetScript& script) {
  WidgetCallbacks::clear();
  script.unload();
}

/** Runs the thread's messages until `done`, or until a quit message. */
void runMessages(const std::function<bool()>& done) {
  MSG message;
  while (!done() && GetMessageW(&message, nullptr, 0, 0) > 0) {
    TranslateMessage(&message);
    DispatchMessageW(&message);
  }
}

/** Runs the messages that wait now, without waiting for more. */
void handlePendingMessages() {
  MSG message;
  while (PeekMessageW(&message, nullptr, 0, 0, PM_REMOVE)) {
    if (message.message == WM_QUIT) continue;
    TranslateMessage(&message);
    DispatchMessageW(&message);
  }
}

} // namespace

int serveWidgets(const WidgetScript& script) {
  becomeProvider();
  auto queue = DispatcherQueue::GetForCurrentThread();
  Session current(queue);
  session = &current;
  DWORD registration = 0;
  int exitCode = 0;
  try {
    script.load();
    std::vector<std::string> kinds;
    for (const auto& widget : declaredWidgets()) kinds.emplace_back(widget.kind);
    const ReloadListener listener(kinds, [](const std::string& kind) { onSession([kind](Session& serving) { serving.reload(kind); }); });
    // The widgets placed before this process started. The board calls Activate for those it shows.
    for (auto& widget : board::placedWidgets()) current.update(std::move(widget));
    CLSID classId{};
    winrt::check_hresult(CLSIDFromString(providerClassId(), &classId));
    winrt::check_hresult(CoRegisterClassObject(classId, winrt::make<ProviderFactory>().get(), CLSCTX_LOCAL_SERVER, REGCLS_MULTIPLEUSE, &registration));
    report("Serving the app's widgets.");
    // Started for a widget the user is adding, whose CreateWidget has yet to come.
    auto idle = queue.CreateTimer();
    idle.IsRepeating(false);
    idle.Interval(std::chrono::seconds(30));
    idle.Tick([&current](auto&&, auto&&) {
      if (current.empty()) PostQuitMessage(0);
    });
    idle.Start();
    for (;;) {
      runMessages([] { return false; });
      // The user may be adding another widget. From here Windows starts a new process for it, and what already came in still counts.
      CoSuspendClassObjects();
      handlePendingMessages();
      if (current.empty()) break;
      CoResumeClassObjects();
    }
    idle.Stop();
  } catch (...) {
    report("The widget provider stopped: " + message(std::current_exception()));
    exitCode = 1;
  }
  if (registration != 0) CoRevokeClassObject(registration);
  current.clear();
  session = nullptr;
  unloadScript(script);
  return exitCode;
}

int previewWidgets(const WidgetScript& script, const std::filesystem::path& directory) {
  becomeProvider();
  int failures = 0;
  size_t pending = 0;
  const auto save = [&directory](const std::string& kind, WidgetFamily family, const std::string& suffix, swiftui::HybridSwiftUITreeSpec& tree, bool redacted) {
    static const std::map<WidgetFamily, const char*> names{{WidgetFamily::SMALL, "small"}, {WidgetFamily::MEDIUM, "medium"}, {WidgetFamily::LARGE, "large"}};
    const auto content = board::contentSize(family);
    for (const bool dark : {false, true}) {
      const auto drawn = swiftui::drawTree(tree, {content.width, content.height, 2, dark, redacted, nowMilliseconds()});
      // As on the board: on the widget's background, with rounded corners.
      bool themed = false;
      const auto declaredBackground = backgroundOf(kind);
      const uint32_t color = swiftui::resolveColor(declaredBackground.empty() ? "background" : declaredBackground, dark, themed);
      const auto size = board::boardSize(family);
      const auto back = renderer::images::drawn(static_cast<uint32_t>(size.width * 2), static_cast<uint32_t>(size.height * 2), [&](ID2D1DeviceContext5& context) {
        winrt::com_ptr<ID2D1SolidColorBrush> brush;
        winrt::check_hresult(context.CreateSolidColorBrush(D2D1::ColorF(color >> 8, (color & 0xff) / 255.0F), brush.put()));
        const auto area = D2D1::RectF(0, 0, static_cast<float>(size.width * 2), static_cast<float>(size.height * 2));
        context.FillRoundedRectangle(D2D1::RoundedRect(area, 16, 16), brush.get());
      });
      const auto whole = renderer::images::composited(*back, *drawn.pixels, board::kMargin * 2, board::kTitleBar * 2, drawn.pixels->width, drawn.pixels->height);
      const auto png = renderer::images::encode(*whole, renderer::ImageFormat::PNG, 100);
      const auto file = directory / (kind + "-" + names.at(family) + suffix + (dark ? "-dark.png" : "-light.png"));
      std::ofstream stream(file, std::ios::binary | std::ios::trunc);
      stream.write(reinterpret_cast<const char*>(png.data()), static_cast<std::streamsize>(png.size()));
      if (!stream.flush()) throw std::runtime_error("Could not write " + file.string() + ".");
    }
  };
  const auto failed = [&failures](const std::string& kind, const std::string& reason) {
    failures++;
    report("The " + kind + " widget failed to render: " + reason);
  };
  try {
    std::filesystem::create_directories(directory);
    script.load();
    for (const auto& widget : declaredWidgets()) {
      for (const auto& [family, shown] : {std::pair(WidgetFamily::SMALL, widget.hasSmall), std::pair(WidgetFamily::MEDIUM, widget.hasMedium), std::pair(WidgetFamily::LARGE, widget.hasLarge)}) {
        if (!shown) continue;
        const std::string kind = widget.kind;
        try {
          const auto callbacks = callbacksOf(kind);
          const auto context = board::context(family, true);
          save(kind, family, "-placeholder", *callbacks->placeholder.callSync(context), true);
          const auto promise = callbacks->timeline.callSync(context);
          pending++;
          promise.addOnResolvedListener([&, kind, family = family](const WidgetTimeline& timeline) {
            windows::enqueueOnUIThread([&, kind, family, timeline] {
              pending--;
              try {
                if (timeline.entries.empty()) throw std::runtime_error("The timeline has no entries.");
                save(kind, family, "", *entryAt(timeline.entries, nowMilliseconds()).view, false);
              } catch (...) {
                failed(kind, message(std::current_exception()));
              }
            });
          });
          promise.addOnRejectedListener([&, kind](const std::exception_ptr& error) {
            windows::enqueueOnUIThread([&, kind, text = message(error)] {
              pending--;
              failed(kind, text);
            });
          });
        } catch (...) {
          failed(kind, message(std::current_exception()));
        }
      }
    }
    auto deadline = DispatcherQueue::GetForCurrentThread().CreateTimer();
    bool late = false;
    deadline.IsRepeating(false);
    deadline.Interval(span(kDeadline));
    deadline.Tick([&late](auto&&, auto&&) { late = true; });
    deadline.Start();
    runMessages([&] { return pending == 0 || late; });
    deadline.Stop();
    if (late) failed(std::to_string(pending) + " remaining", "A timeline did not finish within 10 seconds.");
  } catch (...) {
    failed("first", message(std::current_exception()));
  }
  unloadScript(script);
  return failures == 0 ? 0 : 1;
}

void logToFile() {
  // A windowed app's streams have no descriptors until they open something.
  for (FILE* stream : {stdout, stderr}) {
    FILE* reopened = nullptr;
    if (_wfreopen_s(&reopened, L"NUL", L"w", stream) != 0) return;
  }
  // Anyone may read it meanwhile. Two providers overlap only while one exits, and the later one then has no log.
  FILE* log = _wfsopen((store::directory() / L"provider.log").c_str(), L"w", _SH_DENYWR);
  if (log == nullptr) return;
  for (FILE* stream : {stdout, stderr}) _dup2(_fileno(log), _fileno(stream));
  std::fclose(log);
}

} // namespace margelo::nitro::widgets
