#include "MappedFileBuffer.hpp"
#include <system_error>
#include <windows.h>

namespace margelo::nitro::runtime {

namespace {
  std::wstring widen(const std::string& text) {
    const int length = MultiByteToWideChar(CP_UTF8, 0, text.c_str(), -1, nullptr, 0);
    std::wstring result(static_cast<size_t>(length > 0 ? length - 1 : 0), L'\0');
    if (length > 1) {
      MultiByteToWideChar(CP_UTF8, 0, text.c_str(), -1, result.data(), length);
    }
    return result;
  }

  [[noreturn]] void fail(DWORD error, const char* what, const std::string& path) {
    throw std::system_error(static_cast<int>(error), std::system_category(), std::string(what) + " " + path);
  }
} // namespace

MappedFileBuffer::MappedFileBuffer(const std::string& utf8Path) {
  HANDLE file = CreateFileW(widen(utf8Path).c_str(), GENERIC_READ, FILE_SHARE_READ, nullptr, OPEN_EXISTING,
                            FILE_ATTRIBUTE_NORMAL | FILE_FLAG_SEQUENTIAL_SCAN, nullptr);
  if (file == INVALID_HANDLE_VALUE) {
    fail(GetLastError(), "Could not open", utf8Path);
  }
  LARGE_INTEGER size{};
  if (!GetFileSizeEx(file, &size)) {
    const DWORD error = GetLastError();
    CloseHandle(file);
    fail(error, "Could not stat", utf8Path);
  }
  _size = static_cast<size_t>(size.QuadPart);
  if (_size == 0) {
    CloseHandle(file);
    return;
  }
  HANDLE mapping = CreateFileMappingW(file, nullptr, PAGE_READONLY, 0, 0, nullptr);
  const DWORD mappingError = GetLastError();
  CloseHandle(file);
  if (mapping == nullptr) {
    fail(mappingError, "Could not map", utf8Path);
  }
  _view = MapViewOfFile(mapping, FILE_MAP_READ, 0, 0, 0);
  const DWORD viewError = GetLastError();
  // The view keeps the mapping alive.
  CloseHandle(mapping);
  if (_view == nullptr) {
    fail(viewError, "Could not map", utf8Path);
  }
}

MappedFileBuffer::~MappedFileBuffer() {
  if (_view != nullptr) {
    UnmapViewOfFile(_view);
  }
}

size_t MappedFileBuffer::size() const {
  return _size;
}

const uint8_t* MappedFileBuffer::data() const {
  static constexpr uint8_t empty = 0;
  return _size == 0 ? &empty : static_cast<const uint8_t*>(_view);
}

} // namespace margelo::nitro::runtime
