/// Compact columnar snapshot of list item descriptors.
///
/// Interns repeated item types and omits per-row dimension arrays when width or height is uniform,
/// cutting steady-state memory for large homogeneous lists. The `id -> index` dictionary is built
/// lazily on first lookup because `ListDataSource` already enforces unique identities in JS.
final class NativeListSnapshot {
  let count: Int
  private let ids: [String]
  private let versions: [Double]
  private let types: [String]
  private let typeIndices16: [UInt16]?
  private let typeIndices32: [Int]?
  let hasUniformWidth: Bool
  let uniformWidth: Double?
  private let widths: [Double]?
  let hasUniformHeight: Bool
  let uniformHeight: Double?
  private let heights: [Double]?
  /// Whether any row has an explicit width or height of 0.
  private let hasZeroWidth: Bool
  private let hasZeroHeight: Bool
  private var cachedIndices: [String: Int]?
  /// For each index, how many rows before it are not collapsed along `isHorizontal`'s axis.
  private var cachedShownRowCounts: (isHorizontal: Bool, counts: [Int32])?

  init(items: [ListItemDescriptor]) {
    let n = items.count
    self.count = n
    if n == 0 {
      self.ids = []
      self.versions = []
      self.types = []
      self.typeIndices16 = nil
      self.typeIndices32 = nil
      self.hasUniformWidth = true
      self.uniformWidth = nil
      self.widths = nil
      self.hasUniformHeight = true
      self.uniformHeight = nil
      self.heights = nil
      self.hasZeroWidth = false
      self.hasZeroHeight = false
      return
    }

    var ids: [String] = []
    var versions: [Double] = []
    ids.reserveCapacity(n)
    versions.reserveCapacity(n)

    let first = items[0]
    let firstType = first.type
    let firstWidth = first.width
    let firstHeight = first.height

    var allSameType = true
    var allSameWidth = true
    var allSameHeight = true
    var hasZeroWidth = false
    var hasZeroHeight = false

    for i in 0 ..< n {
      let item = items[i]
      ids.append(item.id)
      versions.append(item.version)
      if allSameType && item.type != firstType {
        allSameType = false
      }
      if allSameWidth && item.width != firstWidth {
        allSameWidth = false
      }
      if allSameHeight && item.height != firstHeight {
        allSameHeight = false
      }
      if let width = item.width, width <= 0 {
        hasZeroWidth = true
      }
      if let height = item.height, height <= 0 {
        hasZeroHeight = true
      }
    }

    self.ids = ids
    self.versions = versions
    self.hasZeroWidth = hasZeroWidth
    self.hasZeroHeight = hasZeroHeight

    if allSameType {
      self.types = [firstType]
      self.typeIndices16 = nil
      self.typeIndices32 = nil
    } else {
      var palette: [String] = [firstType]
      var paletteMap: [String: Int] = [firstType: 0]
      var rawIndices: [Int] = []
      rawIndices.reserveCapacity(n)
      for i in 0 ..< n {
        let t = items[i].type
        if let idx = paletteMap[t] {
          rawIndices.append(idx)
        } else {
          let next = palette.count
          palette.append(t)
          paletteMap[t] = next
          rawIndices.append(next)
        }
      }
      self.types = palette
      if palette.count <= Int(UInt16.max) + 1 {
        self.typeIndices16 = rawIndices.map { UInt16($0) }
        self.typeIndices32 = nil
      } else {
        self.typeIndices16 = nil
        self.typeIndices32 = rawIndices
      }
    }

    self.hasUniformWidth = allSameWidth
    if allSameWidth {
      self.uniformWidth = firstWidth
      self.widths = nil
    } else {
      self.uniformWidth = nil
      var arr: [Double] = []
      arr.reserveCapacity(n)
      for i in 0 ..< n {
        arr.append(items[i].width ?? .nan)
      }
      self.widths = arr
    }

    self.hasUniformHeight = allSameHeight
    if allSameHeight {
      self.uniformHeight = firstHeight
      self.heights = nil
    } else {
      self.uniformHeight = nil
      var arr: [Double] = []
      arr.reserveCapacity(n)
      for i in 0 ..< n {
        arr.append(items[i].height ?? .nan)
      }
      self.heights = arr
    }
  }

  var isEmpty: Bool { count == 0 }

  @inline(__always)
  func id(at index: Int) -> String {
    ids[index]
  }

  @inline(__always)
  func version(at index: Int) -> Double {
    versions[index]
  }

  @inline(__always)
  func type(at index: Int) -> String {
    if let indices16 = typeIndices16 {
      return types[Int(indices16[index])]
    }
    if let indices32 = typeIndices32 {
      return types[indices32[index]]
    }
    return types[0]
  }

  @inline(__always)
  func width(at index: Int) -> Double? {
    if hasUniformWidth {
      return uniformWidth
    }
    let value = widths![index]
    return value.isNaN ? nil : value
  }

  @inline(__always)
  func height(at index: Int) -> Double? {
    if hasUniformHeight {
      return uniformHeight
    }
    let value = heights![index]
    return value.isNaN ? nil : value
  }

  @inline(__always)
  func explicitMainExtent(at index: Int, isHorizontal: Bool) -> Double? {
    isHorizontal ? width(at: index) : height(at: index)
  }

  /// Whether the row has an explicit extent of 0 along the scroll axis. It shows nothing, so the
  /// list gives it no cell.
  @inline(__always)
  func collapsed(at index: Int, isHorizontal: Bool) -> Bool {
    guard isHorizontal ? hasZeroWidth : hasZeroHeight,
          let extent = explicitMainExtent(at: index, isHorizontal: isHorizontal) else {
      return false
    }
    return extent <= 0
  }

  /// Whether any row is collapsed along the scroll axis.
  func hasCollapsedRows(isHorizontal: Bool) -> Bool {
    isHorizontal ? hasZeroWidth : hasZeroHeight
  }

  /// How many of the rows before `index` are not collapsed. Built on first use, which only
  /// accessibility has.
  func shownRowCount(before index: Int, isHorizontal: Bool) -> Int {
    let clamped = min(max(0, index), count)
    guard hasCollapsedRows(isHorizontal: isHorizontal) else { return clamped }
    if let cached = cachedShownRowCounts, cached.isHorizontal == isHorizontal {
      return Int(cached.counts[clamped])
    }
    var counts = [Int32](repeating: 0, count: count + 1)
    var shown: Int32 = 0
    for row in 0 ..< count {
      counts[row] = shown
      if !collapsed(at: row, isHorizontal: isHorizontal) {
        shown += 1
      }
    }
    counts[count] = shown
    cachedShownRowCounts = (isHorizontal, counts)
    return Int(counts[clamped])
  }

  func uniformMainExtent(isHorizontal: Bool) -> (isUniform: Bool, value: Double?) {
    if isHorizontal {
      return (hasUniformWidth, uniformWidth)
    }
    return (hasUniformHeight, uniformHeight)
  }

  func index(of id: String, hintedAt hint: Int? = nil) -> Int? {
    if let hint, hint >= 0 && hint < count && ids[hint] == id {
      return hint
    }
    return ensureIndices()[id]
  }

  private func ensureIndices() -> [String: Int] {
    if let cachedIndices {
      return cachedIndices
    }
    var map: [String: Int] = [:]
    map.reserveCapacity(count)
    for i in 0 ..< count {
      if map[ids[i]] == nil {
        map[ids[i]] = i
      }
    }
    cachedIndices = map
    return map
  }
}
