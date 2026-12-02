internal import NitroModules

struct NativeListSnapshot {
  let items: [ListItemDescriptor]
  let indices: [String: Int]

  init(items: [ListItemDescriptor]) throws {
    var indices: [String: Int] = [:]
    indices.reserveCapacity(items.count)
    for (index, item) in items.enumerated() {
      guard indices[item.id] == nil else {
        throw RuntimeError("ListView snapshot contains a duplicate item identifier: \(item.id)")
      }
      indices[item.id] = index
    }
    self.items = items
    self.indices = indices
  }

  func item(for id: String) -> ListItemDescriptor? {
    guard let index = indices[id] else { return nil }
    return items[index]
  }
}
