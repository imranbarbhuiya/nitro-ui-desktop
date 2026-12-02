internal import Foundation

/// Binary Indexed Tree (Fenwick tree) storing per-row main-axis extents for O(log N)
/// offset lookup, O(log N) prefix sums, and O(log N) dynamic size updates across 100k+ rows.
struct NativeListFenwickTree {
  private(set) var values: [Double]
  private var tree: [Double]
  private(set) var total: Double

  var count: Int {
    values.count
  }

  init() {
    values = []
    tree = [0.0]
    total = 0.0
  }

  init(values: [Double]) {
    let n = values.count
    self.values = values
    var bit = [Double](repeating: 0.0, count: n + 1)
    var sum = 0.0
    if n > 0 {
      for i in 1 ... n {
        let v = max(0.0, values[i - 1])
        sum += v
        bit[i] += v
        let parent = i + (i & -i)
        if parent <= n {
          bit[parent] += bit[i]
        }
      }
    }
    self.tree = bit
    self.total = sum
  }

  mutating func set(at index: Int, to newValue: Double) {
    guard index >= 0 && index < values.count else { return }
    let sanitized = max(0.0, newValue)
    let delta = sanitized - values[index]
    guard delta != 0.0 else { return }
    values[index] = sanitized
    total += delta
    let n = values.count
    var i = index + 1
    while i <= n {
      tree[i] += delta
      i += i & -i
    }
  }

  /// Sum of extents in `0 ..< index`.
  func prefixSum(before index: Int) -> Double {
    let clamped = min(max(0, index), values.count)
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
    let n = values.count
    guard n > 0 else { return nil }
    if offset <= 0.0 {
      return 0
    }
    if offset >= total {
      return n - 1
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
