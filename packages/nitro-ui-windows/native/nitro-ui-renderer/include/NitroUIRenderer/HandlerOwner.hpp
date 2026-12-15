#pragma once

#include <memory>
#include <mutex>

namespace margelo::nitro::renderer {

/**
 The object a XAML event handler acts on, for handlers made in its constructor, before it has a shared owner.

 The runtime can finalize the object on its GC thread while the UI thread runs one of those handlers, so a raw pointer
 loaded there could be destroyed in the middle of the handler. `lock()` gives the handler a shared reference that keeps
 the object alive until it returns, or null once nothing else owns it: its destructor calls `clear()` first, under the
 same lock, so `lock()` never reaches an object whose destructor has begun.
 */
template <typename Owner>
class HandlerOwner {
public:
  void set(Owner* owner) {
    std::scoped_lock guard(_mutex);
    _owner = owner;
  }

  void clear() {
    set(nullptr);
  }

  std::shared_ptr<Owner> lock() {
    // The reference taken under the lock and cast after it: a cast that dropped the last reference would run the
    // destructor, which takes this lock.
    auto shared = [this] {
      std::scoped_lock guard(_mutex);
      return _owner == nullptr ? nullptr : _owner->weak_from_this().lock();
    }();
    return std::dynamic_pointer_cast<Owner>(std::move(shared));
  }

private:
  std::mutex _mutex;
  Owner* _owner = nullptr;
};

} // namespace margelo::nitro::renderer
