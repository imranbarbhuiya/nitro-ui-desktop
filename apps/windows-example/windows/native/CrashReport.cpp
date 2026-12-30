// The example's crash report: what a crash prints before the process goes, so that a self-test log ending mid-run says
// why. It is the example's, not the host's: an app built with nitro-ui-windows has none of it.
//
// Opt-in: NITRO_WINDOWS_SELF_TEST, or NITRO_WINDOWS_CRASH_REPORT set to anything but "0". Otherwise the static
// initializer at the end reads those two variables and does nothing else. When on, it reports and lets the process go
// on as it would without it, calling the handlers that were there before its own:
// - The exit code is Windows' own. `run` keeps its low byte through Bun: 123 is 0xC000027B, a stowed exception, which
//   WinUI and the DispatcherQueue end the process with when an error escapes a callback; 5 an access violation; 3 abort;
//   9 a fail-fast.
// - An error an app handler catches or marks handled stays handled.
// The host sets SEM_NOGPFAULTERRORBOX: an unhandled fault ends the process with its code and goes to no Windows Error
// Reporting, so it leaves no dump. A fail-fast (a stowed exception, __fastfail, a stack cookie) bypasses the
// unhandled-exception filter, and Windows Error Reporting gets it: the CI's local dumps are for those.
//
// It is a development aid: a report allocates and prints from the failing thread. DbgHelp (loaded from System32 only
// when the report is on) is single-threaded. A report waits at most about 2 s in all for another thread's use of it,
// then prints frames as module and offset, and writes no dump.
//
// The lines:
// - NITRO_CRASH for what ends the process: the unhandled-exception filter, std::terminate, abort, a pure virtual call,
//   an invalid parameter to the C runtime. Also for WinUI's Application.UnhandledException, which ends it unless a
//   handler marks it handled.
// - NITRO_FAULT where a fault (an access violation and the like) happens, at first chance. A dispatcher's own filter
//   can end the process on it before the unhandled-exception filter runs.
// - NITRO_ESCAPED where an exception reaches a WinRT caller (C++/WinRT's to_hresult). That may be a DispatcherQueue
//   handler's caller, which ends the process with no event, or an app's own caller, which may catch it.
// Each is followed by NITRO_CRASH_FRAME lines, symbolized when the PDB is next to the exe, module and offset otherwise.
// A crash writes a minidump if NITRO_WINDOWS_CRASH_DUMPS names a directory. Exception messages are printed as they are.
// A stack overflow and a corrupt heap print nothing: there is no room to report safely.
//
// What it covers:
// - From the static initializer: the vectored handler, the unhandled-exception filter, the C runtime's terminate,
//   SIGABRT, pure-call and invalid-parameter handlers.
// - Once the app launched (AppHost::onLaunched, after every static initializer, so that a to_hresult handler the app
//   installs from one is there to call): C++/WinRT's to_hresult handler and Application.UnhandledException.
// It does not register CoreApplication.UnhandledErrorDetected. Whether a handler for it changes what happens to an
// error reported through RoReportUnhandledError is not settled, and the report must change nothing.

#include <NitroWindows/AppHost.hpp>
#include "CrashReport.hpp"
#include "TestArguments.hpp"
#include <dbghelp.h>
#include <winrt/Microsoft.UI.Xaml.h>
#include <winrt/Windows.Foundation.h>

#include <atomic>
#include <cctype>
#include <csignal>
#include <cstdarg>
#include <cstdio>
#include <cstdlib>
#include <exception>
#include <filesystem>
#include <new>
#include <stdexcept>
#include <string>
#include <typeinfo>

namespace {

namespace mux = winrt::Microsoft::UI::Xaml;
using margelo::nitro::windows::AppHost;
using nitro_example::env;

constexpr DWORD kCppException = 0xE06D7363;
constexpr USHORT kMostFrames = 48;
constexpr ULONGLONG kDbgHelpWaitMs = 2000;

std::string utf8(const std::wstring& text) {
  if (text.empty()) {
    return {};
  }
  const int size = WideCharToMultiByte(CP_UTF8, 0, text.data(), static_cast<int>(text.size()), nullptr, 0, nullptr, nullptr);
  std::string result(size, '\0');
  WideCharToMultiByte(CP_UTF8, 0, text.data(), static_cast<int>(text.size()), result.data(), size, nullptr, nullptr);
  return result;
}

std::string text(const char* format, ...) {
  char buffer[1024];
  va_list arguments;
  va_start(arguments, format);
  std::vsnprintf(buffer, sizeof(buffer), format, arguments);
  va_end(arguments);
  return buffer;
}

/** The stack of the last C++ throw on a thread. */
struct Thrown {
  void* frames[kMostFrames]{};
  USHORT count = 0;
};

/**
 A thread's own state, in a fiber-local slot taken when the report is turned on (no thread_local: the app's image gets
 no TLS directory from it), allocated the first time the thread needs it and freed when the thread ends.
 */
struct ThreadState {
  Thrown lastThrow;
  /** Set while this thread prints a report: a crash in the report itself goes on unreported. */
  bool reportingHere = false;
  /** Until when the report under way waits for DbgHelp (GetTickCount64), 0 when none is. */
  ULONGLONG dbgHelpUntil = 0;
};

DWORD stateSlot = FLS_OUT_OF_INDEXES;

void WINAPI freeState(void* state) {
  if (state != nullptr) {
    HeapFree(GetProcessHeap(), 0, state);
  }
}

/** This thread's state, or nullptr when it cannot be had (out of memory). */
ThreadState* threadState() {
  auto* state = static_cast<ThreadState*>(FlsGetValue(stateSlot));
  if (state == nullptr) {
    void* memory = HeapAlloc(GetProcessHeap(), HEAP_ZERO_MEMORY, sizeof(ThreadState));
    if (memory == nullptr) {
      return nullptr;
    }
    state = new (memory) ThreadState();
    FlsSetValue(stateSlot, state);
  }
  return state;
}

std::atomic<int> escapesPrinted{0};
std::atomic<int> faultsPrinted{0};
std::atomic<bool> faultDumped{false};

/** DbgHelp, from System32, and the functions of it the report uses. */
struct DbgHelp {
  decltype(&SymSetOptions) setOptions = nullptr;
  decltype(&SymInitializeW) initialize = nullptr;
  decltype(&SymFromAddr) fromAddress = nullptr;
  decltype(&SymGetLineFromAddr64) lineFromAddress = nullptr;
  decltype(&MiniDumpWriteDump) writeDump = nullptr;
};
DbgHelp dbgHelpFunctions;

/** Every call into DbgHelp (symbols and minidumps) holds this. */
CRITICAL_SECTION dbgHelp;

template <typename Function>
void loadFunction(HMODULE module, const char* name, Function& function) {
  function = reinterpret_cast<Function>(reinterpret_cast<void*>(GetProcAddress(module, name)));
}

void loadDbgHelp() {
  const HMODULE module = LoadLibraryExW(L"dbghelp.dll", nullptr, LOAD_LIBRARY_SEARCH_SYSTEM32);
  if (module == nullptr) {
    return;
  }
  loadFunction(module, "SymSetOptions", dbgHelpFunctions.setOptions);
  loadFunction(module, "SymInitializeW", dbgHelpFunctions.initialize);
  loadFunction(module, "SymFromAddr", dbgHelpFunctions.fromAddress);
  loadFunction(module, "SymGetLineFromAddr64", dbgHelpFunctions.lineFromAddress);
  loadFunction(module, "MiniDumpWriteDump", dbgHelpFunctions.writeDump);
}

/** DbgHelp for this thread, only inside a Report, which waits for it at most until its `dbgHelpUntil` in all. */
struct DbgHelpUse {
  ThreadState* state = threadState();
  bool entered = false;
  DbgHelpUse() {
    while (!TryEnterCriticalSection(&dbgHelp)) {
      if (GetTickCount64() >= state->dbgHelpUntil) {
        // Given up: the rest of this report does not wait again.
        state->dbgHelpUntil = 1;
        return;
      }
      Sleep(5);
    }
    entered = true;
  }
  ~DbgHelpUse() {
    if (entered) {
      LeaveCriticalSection(&dbgHelp);
    }
  }
  DbgHelpUse(const DbgHelpUse&) = delete;
  DbgHelpUse& operator=(const DbgHelpUse&) = delete;
};

/** The handlers that were there before this one's, called after its report. */
LPTOP_LEVEL_EXCEPTION_FILTER previousFilter = nullptr;
int32_t(__stdcall* previousToHresult)(void*) noexcept = nullptr;
std::terminate_handler previousTerminate = nullptr;
_purecall_handler previousPureCall = nullptr;
_invalid_parameter_handler previousInvalidParameter = nullptr;
void (*previousAbort)(int) = SIG_DFL;

/** A report on this thread for its whole run: not `first` if one is going on already (a crash while reporting). */
struct Report {
  ThreadState* state = threadState();
  bool first = state != nullptr && !state->reportingHere;
  Report() {
    if (first) {
      state->reportingHere = true;
      state->dbgHelpUntil = GetTickCount64() + kDbgHelpWaitMs;
    }
  }
  ~Report() {
    if (first) {
      state->reportingHere = false;
      state->dbgHelpUntil = 0;
    }
  }
  Report(const Report&) = delete;
  Report& operator=(const Report&) = delete;
};

/** This thread's last throw, or none. */
Thrown lastThrow() {
  const ThreadState* state = threadState();
  return state != nullptr ? state->lastThrow : Thrown{};
}

/** The file name alone: no directories of the machine that built or runs the app. */
std::string baseName(const std::string& path) {
  const size_t slash = path.find_last_of("\\/");
  return slash == std::string::npos ? path : path.substr(slash + 1);
}

/**
 `name` with the directories of any absolute path in it left out (clang names a lambda after its source file:
 "lambda at C:/src/app/Thing.cpp:12:3", with backslashes, becomes "lambda at Thing.cpp:12:3").
 */
std::string withoutDirectories(std::string name) {
  for (size_t at = name.find(":\\"); at != std::string::npos; at = name.find(":\\", at)) {
    if (at == 0 || !std::isalpha(static_cast<unsigned char>(name[at - 1]))) {
      at += 2;
      continue;
    }
    const size_t start = at - 1;
    size_t end = name.find_first_of(":'>", at + 1);
    end = end == std::string::npos ? name.size() : end;
    const size_t slash = name.find_last_of("\\/", end);
    name.erase(start, slash + 1 - start);
    at = start;
  }
  return name;
}

std::string moduleAndOffset(const void* address) {
  HMODULE module = nullptr;
  if (address == nullptr ||
      !GetModuleHandleExW(GET_MODULE_HANDLE_EX_FLAG_FROM_ADDRESS | GET_MODULE_HANDLE_EX_FLAG_UNCHANGED_REFCOUNT, static_cast<LPCWSTR>(address), &module)) {
    return text("0x%p", address);
  }
  wchar_t path[MAX_PATH]{};
  GetModuleFileNameW(module, path, MAX_PATH);
  return text("%s+0x%llx", baseName(utf8(std::wstring(path))).c_str(),
              static_cast<unsigned long long>(reinterpret_cast<uintptr_t>(address) - reinterpret_cast<uintptr_t>(module)));
}

std::wstring exeDirectory() {
  wchar_t path[MAX_PATH]{};
  GetModuleFileNameW(nullptr, path, MAX_PATH);
  return std::filesystem::path(path).parent_path().wstring();
}

/**
 Symbols for the frames' function names and lines, looking for PDBs next to the exe only (no symbol server). Inside a
 DbgHelpUse; tried once (a fault inside SymInitialize does not come back here: `reportingHere`).
 */
bool symbolsReady() {
  static bool tried = false;
  static bool ready = false;
  if (!tried) {
    tried = true;
    const DbgHelp& dbg = dbgHelpFunctions;
    if (dbg.setOptions != nullptr && dbg.initialize != nullptr && dbg.fromAddress != nullptr && dbg.lineFromAddress != nullptr) {
      dbg.setOptions(SYMOPT_UNDNAME | SYMOPT_DEFERRED_LOADS | SYMOPT_LOAD_LINES | SYMOPT_FAIL_CRITICAL_ERRORS | SYMOPT_NO_PROMPTS);
      ready = dbg.initialize(GetCurrentProcess(), exeDirectory().c_str(), TRUE) != FALSE;
    }
  }
  return ready;
}

/** The frame as module and offset, with its function and line when `symbols` (DbgHelp held and ready). */
std::string frameText(const void* address, bool symbols) {
  std::string result = moduleAndOffset(address);
  if (!symbols) {
    return result;
  }
  alignas(SYMBOL_INFO) char buffer[sizeof(SYMBOL_INFO) + 512]{};
  auto* symbol = reinterpret_cast<SYMBOL_INFO*>(buffer);
  symbol->SizeOfStruct = sizeof(SYMBOL_INFO);
  symbol->MaxNameLen = 511;
  DWORD64 displacement = 0;
  const auto at = reinterpret_cast<DWORD64>(address);
  if (dbgHelpFunctions.fromAddress(GetCurrentProcess(), at, &displacement, symbol)) {
    result += " " + withoutDirectories(symbol->Name);
    IMAGEHLP_LINE64 line{};
    line.SizeOfStruct = sizeof(line);
    DWORD lineDisplacement = 0;
    if (dbgHelpFunctions.lineFromAddress(GetCurrentProcess(), at, &lineDisplacement, &line)) {
      result += text(" %s:%lu", baseName(line.FileName).c_str(), line.LineNumber);
    }
  }
  return result;
}

/** One NITRO_CRASH_FRAME line per frame, the exception machinery's own frames (ntdll, KernelBase, the C++ runtime) left out. */
void printFrames(const char* label, void* const* frames, USHORT count) {
  const DbgHelpUse use;
  const bool symbols = use.entered && symbolsReady();
  for (USHORT index = 0; index < count; ++index) {
    const std::string frame = frameText(frames[index], symbols);
    if (frame.starts_with("ntdll.dll") || frame.starts_with("KERNELBASE.dll") || frame.starts_with("VCRUNTIME") || frame.starts_with("vcruntime")) {
      continue;
    }
    std::printf("NITRO_CRASH_FRAME %s %s\n", label, frame.c_str());
  }
  std::fflush(stdout);
}

void printStackHere(const char* label) {
  void* frames[kMostFrames];
  const USHORT count = RtlCaptureStackBackTrace(1, kMostFrames, frames, nullptr);
  printFrames(label, frames, count);
}

/** A minidump of the process now, when NITRO_WINDOWS_CRASH_DUMPS names a directory. */
void writeDump(const char* kind, EXCEPTION_POINTERS* exception) {
  const std::wstring directory = env(L"NITRO_WINDOWS_CRASH_DUMPS");
  if (directory.empty() || dbgHelpFunctions.writeDump == nullptr) {
    return;
  }
  const DbgHelpUse use;
  if (!use.entered) {
    std::printf("NITRO_CRASH_DUMP not written: DbgHelp stayed busy on another thread\n");
    std::fflush(stdout);
    return;
  }
  CreateDirectoryW(directory.c_str(), nullptr);
  wchar_t exe[MAX_PATH]{};
  GetModuleFileNameW(nullptr, exe, MAX_PATH);
  const std::wstring name = std::filesystem::path(exe).stem().wstring() + L"-" + std::to_wstring(GetCurrentProcessId()) + L"-" +
                            winrt::to_hstring(kind).c_str() + L".dmp";
  const std::wstring path = directory + L"\\" + name;
  const HANDLE file = CreateFileW(path.c_str(), GENERIC_WRITE, 0, nullptr, CREATE_ALWAYS, FILE_ATTRIBUTE_NORMAL, nullptr);
  if (file == INVALID_HANDLE_VALUE) {
    return;
  }
  MINIDUMP_EXCEPTION_INFORMATION information{GetCurrentThreadId(), exception, FALSE};
  const auto type = static_cast<MINIDUMP_TYPE>(MiniDumpWithIndirectlyReferencedMemory | MiniDumpWithThreadInfo | MiniDumpWithUnloadedModules |
                                               MiniDumpWithFullMemoryInfo | MiniDumpWithDataSegs);
  const BOOL written =
      dbgHelpFunctions.writeDump(GetCurrentProcess(), GetCurrentProcessId(), file, type, exception != nullptr ? &information : nullptr, nullptr, nullptr);
  CloseHandle(file);
  std::printf("NITRO_CRASH_DUMP %s %s\n", utf8(name).c_str(), written ? "written" : "failed");
  std::fflush(stdout);
}

/** What the exception being handled says (inside a catch). */
std::string describeCurrent() {
  try {
    throw;
  } catch (const winrt::hresult_error& error) {
    return text("winrt::hresult_error 0x%08lX: ", static_cast<unsigned long>(static_cast<uint32_t>(error.code()))) + utf8(std::wstring(error.message()));
  } catch (const std::exception& error) {
    return text("%s: %s", typeid(error).name(), error.what());
  } catch (...) {
    return "an exception of a type neither std::exception nor winrt::hresult_error";
  }
}

/** The module of the first frame below the app's own topmost run of frames in `thrown`, the exception machinery left out. */
std::string callerOfAppFrames(const Thrown& thrown) {
  HMODULE app = GetModuleHandleW(nullptr);
  bool inApp = false;
  for (USHORT index = 0; index < thrown.count; ++index) {
    HMODULE module = nullptr;
    GetModuleHandleExW(GET_MODULE_HANDLE_EX_FLAG_FROM_ADDRESS | GET_MODULE_HANDLE_EX_FLAG_UNCHANGED_REFCOUNT, static_cast<LPCWSTR>(thrown.frames[index]), &module);
    if (module == app) {
      inApp = true;
      continue;
    }
    const std::string frame = moduleAndOffset(thrown.frames[index]);
    if (frame.starts_with("ntdll.dll") || frame.starts_with("KERNELBASE.dll") || frame.starts_with("VCRUNTIME") || frame.starts_with("vcruntime") ||
        frame.starts_with("ucrtbase")) {
      continue;
    }
    if (inApp) {
      return frame;
    }
  }
  return "";
}

/**
 The HRESULT C++/WinRT's own to_hresult gives the exception being handled (inside a catch), when no handler was there
 before: copied from `winrt::to_hresult` in C++/WinRT 3.1.261203.4 (the version nitro-ui-windows pins, in
 windowsAppSdk.ts), less its call of the handler. Compare it again when that version changes.
 */
int32_t defaultHresult() {
  try {
    throw;
  } catch (const winrt::hresult_error& error) {
    return error.to_abi();
  } catch (const std::bad_alloc&) {
    return static_cast<int32_t>(0x8007000E);
  } catch (const std::out_of_range& error) {
    return winrt::hresult_out_of_bounds(winrt::to_hstring(error.what())).to_abi();
  } catch (const std::invalid_argument& error) {
    return winrt::hresult_invalid_argument(winrt::to_hstring(error.what())).to_abi();
  } catch (const std::exception& error) {
    return winrt::hresult_error(static_cast<int32_t>(0x80004005), winrt::to_hstring(error.what())).to_abi();
  }
}

/**
 C++/WinRT's to_hresult, from inside the catch that keeps an exception from leaving a WinRT method or delegate: says
 where it was thrown, and gives the caller the HRESULT the handler that was there before (C++/WinRT's own, or a
 library's) gives it. Nothing is decided here: the caller may catch it (an app's own call into its own WinRT object, in
 a DispatcherQueue task too), or let it end the process (a DispatcherQueue handler's caller, CoreMessagingXP, which
 then fails fast with a stowed exception).
 */
int32_t __stdcall exceptionEscaping(void* returnAddress) noexcept {
  // Copied before anything here throws again (the rethrows below record their own stack).
  const Thrown thrown = lastThrow();
  {
    const Report report;
    if (report.first && escapesPrinted.fetch_add(1) < 20) {
      const std::string what = describeCurrent();
      const std::string caller = callerOfAppFrames(thrown);
      std::printf("NITRO_ESCAPED %s, reaching a WinRT caller at %s%s (thread %lu)\n", what.c_str(), moduleAndOffset(returnAddress).c_str(),
                  caller.starts_with("CoreMessagingXP.dll") ? ", from a DispatcherQueue handler (unless a frame in between catches it, the queue ends the process)" : "",
                  GetCurrentThreadId());
      printFrames("thrown", thrown.frames, thrown.count);
    }
  }
  if (previousToHresult != nullptr) {
    return previousToHresult(returnAddress);
  }
  try {
    return defaultHresult();
  } catch (...) {
    // As C++/WinRT does without a handler: the exception leaves a noexcept function.
    std::terminate();
  }
}

/**
 Exception codes that are a crash wherever they come from: a frame that handles one (a dispatcher's own filter) ends the
 process on it. Not a stack overflow or a corrupt heap: a report needs stack and heap.
 */
bool isFault(DWORD code) {
  switch (code) {
    case EXCEPTION_ACCESS_VIOLATION:
    case EXCEPTION_ILLEGAL_INSTRUCTION:
    case EXCEPTION_PRIV_INSTRUCTION:
    case EXCEPTION_INT_DIVIDE_BY_ZERO:
    case EXCEPTION_IN_PAGE_ERROR:
    case EXCEPTION_DATATYPE_MISALIGNMENT:
      return true;
    default:
      return false;
  }
}

std::string accessDetail(const EXCEPTION_RECORD* record) {
  if (record->ExceptionCode != EXCEPTION_ACCESS_VIOLATION || record->NumberParameters < 2) {
    return "";
  }
  const ULONG_PTR operation = record->ExceptionInformation[0];
  return text(", %s 0x%llx", operation == 0 ? "reading" : operation == 1 ? "writing" : "executing", static_cast<unsigned long long>(record->ExceptionInformation[1]));
}

/**
 First chance, after the vectored handlers that were there: a C++ throw records its stack; a fault prints where it
 happened (the frames that see it next, such as the DispatcherQueue's, may end the process without the
 unhandled-exception filter), with a minidump of the faulting context for the first one in the app's own code. Handles
 nothing: a frame's __except, a crash SDK and Windows Error Reporting see it as without this.
 */
LONG CALLBACK firstChance(EXCEPTION_POINTERS* exception) {
  const auto* record = exception->ExceptionRecord;
  if (record->ExceptionCode == kCppException) {
    if (ThreadState* state = threadState()) {
      state->lastThrow.count = RtlCaptureStackBackTrace(0, kMostFrames, state->lastThrow.frames, nullptr);
    }
    return EXCEPTION_CONTINUE_SEARCH;
  }
  if (!isFault(record->ExceptionCode)) {
    return EXCEPTION_CONTINUE_SEARCH;
  }
  const Report report;
  if (!report.first || faultsPrinted.fetch_add(1) >= 5) {
    return EXCEPTION_CONTINUE_SEARCH;
  }
  std::printf("NITRO_FAULT 0x%08lX%s at %s (thread %lu)\n", static_cast<unsigned long>(record->ExceptionCode), accessDetail(record).c_str(),
              moduleAndOffset(record->ExceptionAddress).c_str(), GetCurrentThreadId());
  std::fflush(stdout);
  printStackHere("at");
  HMODULE module = nullptr;
  GetModuleHandleExW(GET_MODULE_HANDLE_EX_FLAG_FROM_ADDRESS | GET_MODULE_HANDLE_EX_FLAG_UNCHANGED_REFCOUNT, static_cast<LPCWSTR>(record->ExceptionAddress), &module);
  if (module == GetModuleHandleW(nullptr) && !faultDumped.exchange(true)) {
    writeDump("fault", exception);
  }
  return EXCEPTION_CONTINUE_SEARCH;
}

LONG WINAPI unhandledException(EXCEPTION_POINTERS* exception) {
  {
    const DWORD code = exception->ExceptionRecord->ExceptionCode;
    if (code != EXCEPTION_STACK_OVERFLOW && code != STATUS_HEAP_CORRUPTION) {
      const Report report;
      if (report.first) {
        const auto* record = exception->ExceptionRecord;
        std::printf("NITRO_CRASH unhandled exception 0x%08lX%s at %s (thread %lu)\n", static_cast<unsigned long>(record->ExceptionCode),
                    accessDetail(record).c_str(), moduleAndOffset(record->ExceptionAddress).c_str(), GetCurrentThreadId());
        std::fflush(stdout);
        printStackHere("at");
        if (record->ExceptionCode == kCppException) {
          const Thrown thrown = lastThrow();
          printFrames("thrown", thrown.frames, thrown.count);
        }
        writeDump("exception", exception);
      }
    }
  }
  return previousFilter != nullptr ? previousFilter(exception) : EXCEPTION_CONTINUE_SEARCH;
}

/** The abort that follows a report of this thread's is the report's own: not reported again. */
void reportNoMore() {
  if (ThreadState* state = threadState()) {
    state->reportingHere = true;
  }
}

void terminated() {
  {
    const Report report;
    if (report.first) {
      const Thrown thrown = lastThrow();
      std::string what = "no exception";
      if (std::current_exception() != nullptr) {
        try {
          std::rethrow_exception(std::current_exception());
        } catch (...) {
          what = describeCurrent();
        }
      }
      std::printf("NITRO_CRASH std::terminate (thread %lu): %s\n", GetCurrentThreadId(), what.c_str());
      std::fflush(stdout);
      printStackHere("at");
      printFrames("thrown", thrown.frames, thrown.count);
      writeDump("terminate", nullptr);
    }
  }
  reportNoMore();
  if (previousTerminate != nullptr) {
    previousTerminate();
  }
  std::abort();
}

void reportAbort() {
  const Report report;
  if (!report.first) {
    return;
  }
  const Thrown thrown = lastThrow();
  std::string what;
  if (std::current_exception() != nullptr) {
    try {
      std::rethrow_exception(std::current_exception());
    } catch (...) {
      what = ": " + describeCurrent();
    }
  }
  std::printf("NITRO_CRASH abort (thread %lu)%s\n", GetCurrentThreadId(), what.c_str());
  std::fflush(stdout);
  printStackHere("at");
  printFrames("last thrown on this thread", thrown.frames, thrown.count);
  writeDump("abort", nullptr);
}

void aborted(int signal) {
  // std::terminate on a thread other than the UI thread comes here (a terminate handler is per thread). Afterwards, the
  // handler that was there runs, and then the C runtime's abort goes on (exit code 3).
  reportAbort();
  if (previousAbort != SIG_DFL && previousAbort != SIG_IGN && previousAbort != SIG_ERR) {
    previousAbort(signal);
  }
}

void pureCall() {
  {
    const Report report;
    if (report.first) {
      std::printf("NITRO_CRASH pure virtual call (thread %lu)\n", GetCurrentThreadId());
      std::fflush(stdout);
      printStackHere("at");
      writeDump("purecall", nullptr);
    }
  }
  reportNoMore();
  if (previousPureCall != nullptr) {
    previousPureCall();
  }
  std::abort();
}

void invalidParameter(const wchar_t* expression, const wchar_t* function, const wchar_t* file, unsigned int line, uintptr_t reserved) {
  {
    const Report report;
    if (report.first) {
      std::printf("NITRO_CRASH invalid parameter to a C runtime function (thread %lu)%s%s\n", GetCurrentThreadId(),
                  function != nullptr ? (": " + utf8(std::wstring(function))).c_str() : "", expression != nullptr ? (", " + utf8(std::wstring(expression))).c_str() : "");
      std::fflush(stdout);
      printStackHere("at");
      writeDump("invalidparameter", nullptr);
    }
  }
  if (previousInvalidParameter != nullptr) {
    previousInvalidParameter(expression, function, file, line, reserved);
    return;
  }
  // As the C runtime does with no handler: a fail-fast.
  _invoke_watson(expression, function, file, line, reserved);
}

/**
 WinUI's Application.UnhandledException: an exception a XAML callback let out (reported by NITRO_ESCAPED before this, if
 it was the app's). WinUI ends the process after the handlers unless one marks it handled: this one does not.
 */
void xamlUnhandled(winrt::hresult code, const std::wstring& message) {
  const Report report;
  if (!report.first) {
    return;
  }
  std::printf("NITRO_CRASH unhandled exception in a XAML callback 0x%08lX (thread %lu), which ends the app unless a handler marks it handled: %s\n",
              static_cast<unsigned long>(static_cast<uint32_t>(code)), GetCurrentThreadId(), utf8(message).c_str());
  std::fflush(stdout);
  printStackHere("at");
  writeDump("xaml", nullptr);
}

bool wanted() {
  const std::wstring report = env(L"NITRO_WINDOWS_CRASH_REPORT");
  return (!report.empty() && report != L"0") || !env(L"NITRO_WINDOWS_SELF_TEST").empty();
}

/** The process-wide handlers now, the WinRT ones once the app launched. */
bool install() {
  if (!wanted()) {
    return false;
  }
  stateSlot = FlsAlloc(freeState);
  if (stateSlot == FLS_OUT_OF_INDEXES) {
    std::printf("NITRO_CRASH_REPORT not on: no fiber-local slot\n");
    std::fflush(stdout);
    return false;
  }
  InitializeCriticalSection(&dbgHelp);
  loadDbgHelp();
  // Last in line: the vectored handlers that were there (a crash SDK's) see an exception first.
  AddVectoredExceptionHandler(0, firstChance);
  previousFilter = SetUnhandledExceptionFilter(unhandledException);
  previousTerminate = std::set_terminate(terminated);
  previousAbort = std::signal(SIGABRT, aborted);
  previousPureCall = _set_purecall_handler(pureCall);
  previousInvalidParameter = _set_invalid_parameter_handler(invalidParameter);
  AppHost::onLaunched([] {
    previousToHresult = winrt_to_hresult_handler;
    winrt_to_hresult_handler = exceptionEscaping;
    mux::Application::Current().UnhandledException(
        [](auto&&, mux::UnhandledExceptionEventArgs const& args) { xamlUnhandled(args.Exception(), std::wstring(args.Message())); });
  });
  std::printf("NITRO_CRASH_REPORT on%s\n", dbgHelpFunctions.writeDump != nullptr ? "" : " (no DbgHelp: frames without symbols, no dumps)");
  std::fflush(stdout);
  return true;
}

const bool installed = install();

/** The frames of `thread`, suspended while they are read: nothing here may take a lock it could hold (the heap's). */
USHORT framesOf(HANDLE thread, void** frames) {
  CONTEXT context{};
  context.ContextFlags = CONTEXT_CONTROL | CONTEXT_INTEGER;
  if (SuspendThread(thread) == static_cast<DWORD>(-1)) {
    return 0;
  }
  USHORT count = 0;
  if (GetThreadContext(thread, &context)) {
#if defined(_M_ARM64)
    auto& at = context.Pc;
#else
    auto& at = context.Rip;
#endif
    while (at != 0 && count < kMostFrames) {
      frames[count++] = reinterpret_cast<void*>(at);
      DWORD64 base = 0;
      const auto function = RtlLookupFunctionEntry(at, &base, nullptr);
      if (function != nullptr) {
        void* handlerData = nullptr;
        DWORD64 establisher = 0;
        RtlVirtualUnwind(UNW_FLAG_NHANDLER, base, at, function, &context, &handlerData, &establisher, nullptr);
      } else if (count == 1) {
        // A leaf function has no entry: its return address is where the call left it.
#if defined(_M_ARM64)
        at = context.Lr;
#else
        at = *reinterpret_cast<DWORD64*>(context.Rsp);
        context.Rsp += sizeof(DWORD64);
#endif
      } else {
        break;
      }
    }
  }
  ResumeThread(thread);
  return count;
}

} // namespace

void nitro_example::printStackOf(HANDLE thread) {
  if (!installed) {
    return;
  }
  void* frames[kMostFrames];
  const USHORT count = framesOf(thread, frames);
  const Report report;
  if (!report.first) {
    return;
  }
  const DbgHelpUse use;
  const bool symbols = use.entered && symbolsReady();
  for (USHORT index = 0; index < count; ++index) {
    std::printf("NITRO_STALL_FRAME %s\n", frameText(frames[index], symbols).c_str());
  }
  std::fflush(stdout);
}
