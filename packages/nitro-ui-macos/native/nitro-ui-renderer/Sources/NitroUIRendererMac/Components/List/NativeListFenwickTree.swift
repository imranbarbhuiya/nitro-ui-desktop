internal import Foundation

/// Binary Indexed Tree (Fenwick tree) storing per-row main-axis extents for O(log N)
/// offset lookup, O(log N) prefix sums, and O(log N) dynamic size updates across 100k+ rows.
///
/// Uses an O(1), zero-allocation uniform representation when every row shares the same extent,
/// materializing the Fenwick arrays lazily on the first differing `set(at:to:)` update.
struct NativeListFenwickTree {
  private var isUniform: Bool
  private var uniformCount: Int
  private var uniformExtent: Double
  private var values: [Double]
  private var tree: [Double]
  private(set) var total: Double

  var count: Int {
    isUniform ? uniformCount : values.count
  }

  init() {
    isUniform = true
    uniformCount = 0
    uniformExtent = 0.0
    values = []
    tree = []
    total = 0.0
  }

  init(count: Int, uniformExtent: Double) {
    let n = max(0, count)
    let sanitized = max(0.0, uniformExtent)
    self.isUniform = true
    self.uniformCount = n
    self.uniformExtent = sanitized
    self.values = []
    self.tree = []
    self.total = Double(n) * sanitized
  }

  init(values: [Double]) {
    let n = values.count
    if n == 0 {
      self.isUniform = true
      self.uniformCount = 0
      self.uniformExtent = 0.0
      self.values = []
      self.tree = []
      self.total = 0.0
      return
    }
    let first = max(0.0, values[0])
    var allSame = true
    for i in 1 ..< n {
      if max(0.0, values[i]) != first {
        allSame = false
        break
      }
    }
    if allSame {
      self.isUniform = true
      self.uniformCount = n
      self.uniformExtent = first
      self.values = []
      self.tree = []
      self.total = Double(n) * first
      return
    }
    self.isUniform = false
    self.uniformCount = 0
    self.uniformExtent = 0.0
    self.values = values
    var bit = [Double](repeating: 0.0, count: n + 1)
    var sum = 0.0
    for i in 1 ... n {
      let v = max(0.0, values[i - 1])
      self.values[i - 1] = v
      sum += v
      bit[i] += v
      let parent = i + (i & -i)
      if parent <= n {
        bit[parent] += bit[i]
      }
    }
    self.tree = bit
    self.total = sum
  }

  @inline(__always)
  func extent(at index: Int) -> Double {
    isUniform ? uniformExtent : values[index]
  }

  mutating func set(at index: Int, to newValue: Double) {
    let n = count
    guard index >= 0 && index < n else { return }
    let sanitized = max(0.0, newValue)
    if isUniform {
      guard sanitized != uniformExtent else { return }
      materialize()
    }
    let delta = sanitized - values[index]
    guard delta != 0.0 else { return }
    values[index] = sanitized
    total += delta
    var i = index + 1
    while i <= n {
      tree[i] += delta
      i += i & -i
    }
  }

  private mutating func materialize() {
    guard isUniform else { return }
    let n = uniformCount
    let v = uniformExtent
    let vals = [Double](repeating: v, count: n)
    var bit = [Double](repeating: 0.0, count: n + 1)
    if n > 0 && v > 0.0 {
      for i in 1 ... n {
        bit[i] += v
        let parent = i + (i & -i)
        if parent <= n {
          bit[parent] += bit[i]
        }
      }
    }
    values = vals
    tree = bit
    total = Double(n) * v
    isUniform = false
    uniformCount = 0
    uniformExtent = 0.0
  }

  /// Sum of extents in `0 ..< index`.
  func prefixSum(before index: Int) -> Double {
    let clamped = min(max(0, index), count)
    if isUniform {
      return Double(clamped) * uniformExtent
    }
    var i = clamped
    var sum = 0.0
    while i > 0 {
      sum += tree[i]
      i -= i & -i
    }
    return sum
  }

  /// Smallest index `i` in `0 ..< count` whose trailing edge `prefixSum(before: i + 1)`
  /// exceeds `offset`, or `count - 1` if `offset >= total`. Returns `nil` when empty.
  func index(atOffset offset: Double) -> Int? {
    let n = count
    guard n > 0 else { return nil }
    if offset <= 0.0 {
      return 0
    }
    if offset >= total {
      return n - 1
    }
    if isUniform {
      guard uniformExtent > 0.0 else { return n - 1 }
      let raw = offset / uniformExtent
      var idx = raw >= Double(n - 1) ? (n - 1) : max(0, Int(raw))
      while idx + 1 < n && Double(idx + 1) * uniformExtent <= offset {
        idx += 1
      }
      while idx > 0 && Double(idx) * uniformExtent > offset {
        idx -= 1
      }
      return idx
    }
    var idx = 0
    var bit = 1
    while (bit << 1) <= n {
      bit <<= 1
    }
    var remaining = offset
    while bit > 0 {
      let next = idx + bit
      if next <= n && tree[next] <= remaining {
        remaining -= tree[next]
        idx = next
      }
      bit >>= 1
    }
    return min(idx, n - 1)
  }
}
