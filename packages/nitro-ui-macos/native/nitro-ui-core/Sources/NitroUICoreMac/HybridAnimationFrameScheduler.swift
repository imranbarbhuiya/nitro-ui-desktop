internal import Foundation
internal import NitroModules
internal import NitroModulesCxx
internal import QuartzCore

/// Owns frame requests separately from the platform display link.
/// Tracks the link's running state explicitly so a failed start never leaves future requests stuck.
final class HybridAnimationFrameScheduler: HybridAnimationFrameSchedulerSpec {
  private let timeOrigin = CACurrentMediaTime()
  private let lock = NSLock()
  private var callbacks: [Double: any Callback<(Double), Void>] = [:]
  private var nextId: Double = 1
  private var displayLink: AnimationFrameDisplayLink?
  private var isLinkRunning = false

  func requestAnimationFrame(callback: any Callback<(Double), Void>) throws -> Double {
    lock.lock()
    defer { lock.unlock() }

    if displayLink == nil {
      displayLink = try AnimationFrameDisplayLink { [weak self] timestamp in
        self?.fire(timestamp: timestamp)
      }
    }
    if isLinkRunning == false {
      do {
        try displayLink?.start()
        isLinkRunning = true
      } catch {
        displayLink?.stop()
        displayLink = nil
        isLinkRunning = false
        throw error
      }
    }
    let id = nextId
    nextId += 1
    callbacks[id] = callback
    return id
  }

  func cancelAnimationFrame(id: Double) throws {
    lock.lock()
    defer { lock.unlock() }
    callbacks.removeValue(forKey: id)
    if callbacks.isEmpty && isLinkRunning {
      displayLink?.stop()
      isLinkRunning = false
    }
  }

  private func fire(timestamp: Double) {
    lock.lock()
    let ids = callbacks.keys.sorted()
    lock.unlock()

    let timestampMs = max(0, timestamp - timeOrigin) * 1_000
    for id in ids {
      lock.lock()
      let callback = callbacks.removeValue(forKey: id)
      lock.unlock()
      // Remove each request just before calling it so cancellation can affect
      // later callbacks, and newly requested callbacks wait for the next frame.
      do {
        try callback?.callSync(timestampMs)
      } catch {
        margelo.nitro.GlobalErrorHandler.reportError(.animationFrame, error.toCpp())
      }
    }

    lock.lock()
    if callbacks.isEmpty && isLinkRunning {
      displayLink?.stop()
      isLinkRunning = false
    }
    lock.unlock()
  }

  func dispose() {
    lock.lock()
    callbacks.removeAll()
    displayLink?.stop()
    displayLink = nil
    isLinkRunning = false
    lock.unlock()
  }

  deinit {
    dispose()
  }
}
