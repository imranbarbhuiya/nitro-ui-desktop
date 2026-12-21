internal import QuartzCore

/// The motion of a view that turns or scales, and where it needs keyframes. Core Animation fills in between them.
struct NitroTransformMotion {
  let interpolation: NitroTransformInterpolation
  private let fromCenter: SIMD2<Double>
  private let toCenter: SIMD2<Double>

  /// How far off what Core Animation fills in may be, in points. Close to it, not a limit: with several changes in one
  /// block it can be off by a little more, and very bouncy springs on large views by up to 1% of the motion.
  private static let tolerance = 0.1
  /// The part of the duration around a moment the view is flat that has no keyframe.
  private static let flatMoment = 1e-6

  init(interpolation: NitroTransformInterpolation, fromSize: CGSize, toSize: CGSize) {
    self.interpolation = interpolation
    fromCenter = SIMD2(fromSize.width / 2, fromSize.height / 2)
    toCenter = SIMD2(toSize.width / 2, toSize.height / 2)
  }

  /// The view's center in its bounds.
  func center(at progress: Double) -> CGPoint {
    let center = halfSize(at: progress)
    return CGPoint(x: center.x, y: center.y)
  }

  /// When to have keyframes, from 0 to 1.
  func keyTimes(timing: NitroAnimatorTiming) -> [Double] {
    let (speed, curvature) = measure()
    // A straight line over a step h misses a curve by up to h²/8 of its second derivative.
    let steps = (curvature / (8 * Self.tolerance)).squareRoot()
    var times: [Double]
    switch timing {
    case .curve:
      let count = Int(min(120, max(4, steps.rounded(.up))))
      times = (0 ... count).map { Double($0) / Double(count) }
    case .spring(let duration, let dampingRatio):
      let spring = NitroAnimatorTiming.Spring(duration: duration, dampingRatio: dampingRatio)
      // The motion fades out, so the keyframes get further apart. Half its decay would do for a bouncy spring; near a
      // damping ratio of 1 it fades more slowly than its exponent says.
      let decay = spring.dampingRatio * spring.frequency * spring.duration * 0.35
      let covered = 1 - exp(-decay)
      let springSteps = (speed / (8 * Self.tolerance)).squareRoot() * spring.frequency * spring.duration / decay * covered
      let count = Int(min(600, max(8, springSteps.rounded(.up), 2 * steps.rounded(.up))))
      times = (0 ... count).map { index in
        index == count ? 1 : -log(1 - covered * Double(index) / Double(count)) / decay
      }
    }
    return refined(times, timing: timing)
  }

  /// The largest speed and acceleration of the view's corners about its center, and of the center, over the progress.
  private func measure() -> (speed: Double, curvature: Double) {
    let count = 12
    let step = 1 / Double(count)
    let samples = (0 ... count).map { points(at: Double($0) * step) }
    var speed = 0.0
    var curvature = 0.0
    for index in 1 ... count {
      for point in 0 ..< 3 {
        let move = samples[index][point] - samples[index - 1][point]
        speed = max(speed, (move * move).sum().squareRoot() / step)
        if index < count {
          let bend = samples[index + 1][point] - 2 * samples[index][point] + samples[index - 1][point]
          curvature = max(curvature, (bend * bend).sum().squareRoot() / (step * step))
        }
      }
    }
    return (speed, curvature)
  }

  private func halfSize(at progress: Double) -> SIMD2<Double> {
    fromCenter + (toCenter - fromCenter) * progress
  }

  /// Two corners next to each other, from the center, and the center in the superview. The others mirror them.
  private func points(at progress: Double) -> [SIMD2<Double>] {
    let transform = interpolation.transform(at: progress)
    let half = halfSize(at: progress)
    let x = SIMD2(Double(transform.m11), Double(transform.m12)) * half.x
    let y = SIMD2(Double(transform.m21), Double(transform.m22)) * half.y
    return [x + y, x - y, half + SIMD2(Double(transform.m41), Double(transform.m42))]
  }

  /// Adds keyframes where Core Animation would fill in something else between two of them.
  ///
  /// A view that flips, or that a spring takes past a scale of 0, is flat for a moment. Core Animation can't tell how a
  /// flat view is turned, and it takes a view that shrinks to nothing and comes out inverted for one that turns by half.
  /// So no keyframe is on such a moment, and two are close around it. A skewed view, such as one that turns while it
  /// scales unevenly, changes its angle at an uneven pace, by far the most when it is almost flat, so its steps are split
  /// until they fit.
  private func refined(_ times: [Double], timing: NitroAnimatorTiming) -> [Double] {
    func shape(at time: Double) -> Shape {
      Shape(interpolation.transform(at: timing.progress(at: time)))
    }
    var result = [times[0]]
    var previous = shape(at: times[0])

    func add(_ time: Double, _ next: Shape, depth: Int = 0) {
      if previous.isSkewed || next.isSkewed, depth < 18 {
        let middle = (result[result.count - 1] + time) / 2
        let shown = shape(at: middle)
        let half = halfSize(at: timing.progress(at: middle))
        if shown.distance(from: Shape(previous.parts.filledInHalfway(to: next.parts)), half: half) > Self.tolerance {
          add(middle, shown, depth: depth + 1)
          add(time, next, depth: depth + 1)
          return
        }
      }
      result.append(time)
      previous = next
    }

    for time in times.dropFirst() {
      var time = time
      var current = shape(at: time)
      if current.isFlat, time < 1 {
        time += Self.flatMoment
        current = shape(at: time)
      }
      if current.isFlipped(from: previous) {
        var before = result[result.count - 1]
        var after = time
        while after - before > Self.flatMoment {
          let middle = (before + after) / 2
          if shape(at: middle).isFlipped(from: previous) {
            after = middle
          } else {
            before = middle
          }
        }
        // Even closer, rounding would decide the angle of the view.
        before -= Self.flatMoment
        after += Self.flatMoment
        if before > result[result.count - 1] {
          add(before, shape(at: before))
        }
        if after < time {
          // Nothing is seen of the step across the flat moment.
          result.append(after)
          previous = shape(at: after)
        }
      }
      add(time, current)
    }
    return result
  }
}

/// A view as a transform draws it, from its center.
private struct Shape {
  private let transform: CATransform3D
  private let x: SIMD2<Double>
  private let y: SIMD2<Double>
  private let determinant: Double

  init(_ transform: CATransform3D) {
    self.transform = transform
    x = SIMD2(transform.m11, transform.m12)
    y = SIMD2(transform.m21, transform.m22)
    determinant = x.x * y.y - x.y * y.x
  }

  var parts: NitroTransformParts { NitroTransformParts(transform) }

  private var scales: Double { ((x * x).sum() * (y * y).sum()).squareRoot() }

  var isFlat: Bool { abs(determinant) <= 1e-9 * scales }

  var isSkewed: Bool { abs((x * y).sum()) > 1e-6 * scales }

  /// Whether the view is mirrored in one of the two and not in the other, or inverted.
  func isFlipped(from other: Shape) -> Bool {
    determinant * other.determinant < 0 || (x * other.x).sum() < 0 || (y * other.y).sum() < 0
  }

  /// The largest distance between the corners of two views of the same size.
  func distance(from other: Shape, half: SIMD2<Double>) -> Double {
    let alongX = (x - other.x) * half.x
    let alongY = (y - other.y) * half.y
    let corners = [alongX + alongY, alongX - alongY]
    return corners.map { ($0 * $0).sum().squareRoot() }.max() ?? 0
  }
}
