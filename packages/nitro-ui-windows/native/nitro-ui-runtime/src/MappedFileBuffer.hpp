#pragma once

#include <jsi/jsi.h>
#include <string>

namespace margelo::nitro::runtime {

// Win32 port of NitroUIRuntimeCxx/MappedFileBuffer (mmap -> CreateFileMapping/MapViewOfFile).
class MappedFileBuffer final : public facebook::jsi::Buffer {
public:
  explicit MappedFileBuffer(const std::string& utf8Path);
  MappedFileBuffer(const MappedFileBuffer&) = delete;
  MappedFileBuffer& operator=(const MappedFileBuffer&) = delete;
  ~MappedFileBuffer() override;

  size_t size() const override;
  const uint8_t* data() const override;

private:
  const void* _view = nullptr;
  size_t _size = 0;
};

} // namespace margelo::nitro::runtime
