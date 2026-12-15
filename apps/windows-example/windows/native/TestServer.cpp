#include "TestServer.hpp"

#include <winhttp.h>

#pragma comment(lib, "winhttp")

#include <algorithm>
#include <cwchar>
#include <filesystem>
#include <regex>
#include <string_view>
#include <vector>

namespace selftest {

namespace {

std::string lastError(const char* what) {
  return std::string(what) + " failed (" + std::to_string(GetLastError()) + ")";
}

/** test-server/server.ts in the first folder above the executable that has one. */
std::filesystem::path findServerScript() {
  wchar_t buffer[MAX_PATH * 4];
  const DWORD length = GetModuleFileNameW(nullptr, buffer, static_cast<DWORD>(std::size(buffer)));
  if (length == 0 || length >= std::size(buffer)) {
    return {};
  }
  std::error_code ignored;
  for (auto folder = std::filesystem::path(std::wstring(buffer, length)).parent_path(); !folder.empty(); folder = folder.parent_path()) {
    const auto script = folder / L"test-server" / L"server.ts";
    if (std::filesystem::is_regular_file(script, ignored)) {
      return script;
    }
    if (folder == folder.root_path()) {
      break;
    }
  }
  return {};
}

/** bun.exe in the first folder on PATH that has one. Only PATH: not the app's folder or the current directory. */
std::wstring findBun() {
  const DWORD size = GetEnvironmentVariableW(L"PATH", nullptr, 0);
  if (size == 0) {
    return {};
  }
  std::wstring path(size, L'\0');
  path.resize(GetEnvironmentVariableW(L"PATH", path.data(), size));
  std::error_code ignored;
  for (size_t start = 0; start <= path.size();) {
    const size_t end = std::min(path.find(L';', start), path.size());
    std::wstring entry = path.substr(start, end - start);
    start = end + 1;
    std::erase(entry, L'"');
    const std::filesystem::path folder(entry);
    // A relative entry would resolve against the current directory.
    if (entry.empty() || !folder.is_absolute()) {
      continue;
    }
    const auto candidate = folder / L"bun.exe";
    if (std::filesystem::is_regular_file(candidate, ignored)) {
      return candidate.wstring();
    }
  }
  return {};
}

/** This process's environment for the server, without the variables that would pick its ports (they are free ones). */
std::vector<wchar_t> serverEnvironment() {
  std::vector<wchar_t> block;
  wchar_t* strings = GetEnvironmentStringsW();
  if (strings == nullptr) {
    return block;
  }
  for (const wchar_t* entry = strings; *entry != L'\0'; entry += wcslen(entry) + 1) {
    const std::wstring_view variable(entry);
    const auto named = [&](std::wstring_view name) {
      return variable.size() > name.size() && variable[name.size()] == L'=' && _wcsnicmp(entry, name.data(), name.size()) == 0;
    };
    if (named(L"PORT") || named(L"RAW_HEADERS_PORT")) {
      continue;
    }
    block.insert(block.end(), variable.begin(), variable.end());
    block.push_back(L'\0');
  }
  FreeEnvironmentStringsW(strings);
  block.push_back(L'\0');
  return block;
}

} // namespace

TestServer::~TestServer() {
  stop(0);
}

std::string TestServer::start() {
  if (_process != nullptr) {
    return "already started";
  }
  const auto script = findServerScript();
  if (script.empty()) {
    return "test-server/server.ts was not found above the executable";
  }
  const auto bun = findBun();
  if (bun.empty()) {
    return "bun.exe is not on PATH";
  }

  // Standard output and error go to a temporary file, read by ports(): nothing has to drain a pipe while the run goes on.
  wchar_t temp[MAX_PATH + 1];
  if (GetTempPathW(static_cast<DWORD>(std::size(temp)), temp) == 0) {
    return lastError("GetTempPath");
  }
  _outputPath = std::wstring(temp) + L"nitro-test-server-" + std::to_wstring(GetCurrentProcessId()) + L".log";
  SECURITY_ATTRIBUTES inherit{sizeof(SECURITY_ATTRIBUTES), nullptr, TRUE};
  _output = CreateFileW(_outputPath.c_str(), GENERIC_WRITE, FILE_SHARE_READ | FILE_SHARE_WRITE | FILE_SHARE_DELETE, &inherit, CREATE_ALWAYS,
                        FILE_ATTRIBUTE_TEMPORARY | FILE_FLAG_DELETE_ON_CLOSE, nullptr);
  if (_output == INVALID_HANDLE_VALUE) {
    _output = nullptr;
    return lastError("CreateFile for the server's output");
  }
  HANDLE inputRead = nullptr;
  if (!CreatePipe(&inputRead, &_input, &inherit, 0)) {
    return lastError("CreatePipe");
  }
  // Only the read end goes to the server.
  SetHandleInformation(_input, HANDLE_FLAG_INHERIT, 0);

  _job = CreateJobObjectW(nullptr, nullptr);
  if (_job == nullptr) {
    CloseHandle(inputRead);
    return lastError("CreateJobObject");
  }
  JOBOBJECT_EXTENDED_LIMIT_INFORMATION limits{};
  limits.BasicLimitInformation.LimitFlags = JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE;
  if (!SetInformationJobObject(_job, JobObjectExtendedLimitInformation, &limits, sizeof(limits))) {
    // Without kill-on-close the server could outlive the app: not started.
    const auto message = lastError("SetInformationJobObject");
    CloseHandle(inputRead);
    CloseHandle(_job);
    _job = nullptr;
    return message;
  }

  // The server inherits these two handles and no others.
  HANDLE inherited[] = {inputRead, _output};
  SIZE_T size = 0;
  InitializeProcThreadAttributeList(nullptr, 1, 0, &size);
  std::vector<char> attributes(size);
  auto* list = reinterpret_cast<LPPROC_THREAD_ATTRIBUTE_LIST>(attributes.data());
  if (!InitializeProcThreadAttributeList(list, 1, 0, &size) ||
      !UpdateProcThreadAttribute(list, 0, PROC_THREAD_ATTRIBUTE_HANDLE_LIST, inherited, sizeof(inherited), nullptr, nullptr)) {
    CloseHandle(inputRead);
    return lastError("the server's handle list");
  }
  STARTUPINFOEXW startup{};
  startup.StartupInfo.cb = sizeof(startup);
  startup.StartupInfo.dwFlags = STARTF_USESTDHANDLES;
  startup.StartupInfo.hStdInput = inputRead;
  startup.StartupInfo.hStdOutput = _output;
  startup.StartupInfo.hStdError = _output;
  startup.lpAttributeList = list;
  std::wstring command = L"\"" + bun + L"\" \"" + script.wstring() + L"\"";
  const std::wstring folder = script.parent_path().wstring();
  auto environment = serverEnvironment();
  PROCESS_INFORMATION process{};
  // Suspended until it is in the job, so nothing it starts escapes it.
  const BOOL created = CreateProcessW(bun.c_str(), command.data(), nullptr, nullptr, TRUE,
                                      CREATE_SUSPENDED | CREATE_NO_WINDOW | EXTENDED_STARTUPINFO_PRESENT | CREATE_UNICODE_ENVIRONMENT,
                                      environment.empty() ? nullptr : environment.data(), folder.c_str(), &startup.StartupInfo, &process);
  const DWORD error = GetLastError();
  DeleteProcThreadAttributeList(list);
  CloseHandle(inputRead);
  if (!created) {
    return "CreateProcess for bun failed (" + std::to_string(error) + ")";
  }
  if (!AssignProcessToJobObject(_job, process.hProcess)) {
    const auto message = lastError("AssignProcessToJobObject");
    TerminateProcess(process.hProcess, 1);
    CloseHandle(process.hThread);
    CloseHandle(process.hProcess);
    return message;
  }
  ResumeThread(process.hThread);
  CloseHandle(process.hThread);
  _process = process.hProcess;
  return {};
}

std::optional<std::pair<int, int>> TestServer::ports(std::string* output) const {
  if (_outputPath.empty()) {
    return std::nullopt;
  }
  // A handle of its own: the server's handle shares its file position with ours.
  HANDLE file = CreateFileW(_outputPath.c_str(), GENERIC_READ, FILE_SHARE_READ | FILE_SHARE_WRITE | FILE_SHARE_DELETE, nullptr, OPEN_EXISTING,
                            FILE_ATTRIBUTE_NORMAL, nullptr);
  if (file == INVALID_HANDLE_VALUE) {
    return std::nullopt;
  }
  std::string text;
  char buffer[4096];
  DWORD read = 0;
  while (text.size() < 65536 && ReadFile(file, buffer, sizeof(buffer), &read, nullptr) && read > 0) {
    text.append(buffer, read);
  }
  CloseHandle(file);
  if (output != nullptr) {
    *output = text;
  }
  std::smatch match;
  static const std::regex line("NITRO_TEST_SERVER (\\d+) (\\d+)");
  if (!std::regex_search(text, match, line)) {
    return std::nullopt;
  }
  return std::pair{std::stoi(match[1].str()), std::stoi(match[2].str())};
}

bool TestServer::running() const {
  return _process != nullptr && WaitForSingleObject(_process, 0) == WAIT_TIMEOUT;
}

void TestServer::stop(DWORD waitMs) {
  if (_input != nullptr) {
    CloseHandle(_input);
    _input = nullptr;
  }
  if (_process != nullptr) {
    if (WaitForSingleObject(_process, waitMs) == WAIT_TIMEOUT) {
      TerminateProcess(_process, 1);
    }
    CloseHandle(_process);
    _process = nullptr;
  }
  if (_job != nullptr) {
    // Kills anything still in it.
    CloseHandle(_job);
    _job = nullptr;
  }
  if (_output != nullptr) {
    CloseHandle(_output);
    _output = nullptr;
  }
}

LoopbackResponse loopbackGet(int port, const std::wstring& path, int timeoutMs) {
  LoopbackResponse response;
  HINTERNET session = WinHttpOpen(L"nitro-self-test", WINHTTP_ACCESS_TYPE_NO_PROXY, WINHTTP_NO_PROXY_NAME, WINHTTP_NO_PROXY_BYPASS, 0);
  if (session == nullptr) {
    response.error = lastError("WinHttpOpen");
    return response;
  }
  WinHttpSetTimeouts(session, timeoutMs, timeoutMs, timeoutMs, timeoutMs);
  HINTERNET connection = WinHttpConnect(session, L"127.0.0.1", static_cast<INTERNET_PORT>(port), 0);
  HINTERNET request = connection == nullptr ? nullptr
                                            : WinHttpOpenRequest(connection, L"GET", path.c_str(), nullptr, WINHTTP_NO_REFERER,
                                                                 WINHTTP_DEFAULT_ACCEPT_TYPES, 0);
  if (request != nullptr) {
    // The self-test's own client never logs on with the user's credentials either: as for fetch, the autologon policy
    // alone still answers a loopback NTLM challenge, so WinHTTP's authentication is off too.
    DWORD policy = WINHTTP_AUTOLOGON_SECURITY_LEVEL_HIGH;
    WinHttpSetOption(request, WINHTTP_OPTION_AUTOLOGON_POLICY, &policy, sizeof(policy));
    DWORD features = WINHTTP_DISABLE_AUTHENTICATION;
    WinHttpSetOption(request, WINHTTP_OPTION_DISABLE_FEATURE, &features, sizeof(features));
  }
  if (request == nullptr || !WinHttpSendRequest(request, WINHTTP_NO_ADDITIONAL_HEADERS, 0, WINHTTP_NO_REQUEST_DATA, 0, 0, 0) ||
      !WinHttpReceiveResponse(request, nullptr)) {
    response.error = lastError("the loopback GET");
  } else {
    DWORD status = 0;
    DWORD size = sizeof(status);
    WinHttpQueryHeaders(request, WINHTTP_QUERY_STATUS_CODE | WINHTTP_QUERY_FLAG_NUMBER, WINHTTP_HEADER_NAME_BY_INDEX, &status, &size,
                        WINHTTP_NO_HEADER_INDEX);
    response.status = static_cast<int>(status);
    char buffer[4096];
    DWORD read = 0;
    while (WinHttpReadData(request, buffer, sizeof(buffer), &read) && read > 0) {
      response.body.append(buffer, read);
    }
  }
  if (request != nullptr) {
    WinHttpCloseHandle(request);
  }
  if (connection != nullptr) {
    WinHttpCloseHandle(connection);
  }
  WinHttpCloseHandle(session);
  return response;
}

} // namespace selftest
