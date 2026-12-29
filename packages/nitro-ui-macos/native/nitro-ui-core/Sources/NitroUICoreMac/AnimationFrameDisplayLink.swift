internal import AppKit
internal import CoreGraphics
internal import CoreVideo
internal import Foundation
internal import os
internal import QuartzCore

/// Delivers native display timestamps on the main queue on macOS.
///
/// Uses `CVDisplayLinkCreateWithActiveCGDisplays` first, falls back to
/// `CVDisplayLinkCreateWithCGDisplay(CGMainDisplayID())` when the display is asleep
/// (where active-display links fail and `NSScreen.displayLink` pauses), and falls back
/// to a 60 Hz dispatch timer if no CoreVideo display link can be started (e.g. headless CI).
///
/// At most one frame waits on the main queue: when a frame overruns, the next one carries the
/// newest timestamp instead of a backlog of stale ones. Frames pause while the app is hidden.
/// `start()` and `stop()` apply on the main thread; calls from other threads hop to it.
///
/// `init` and `start()` never throw; upstream's scheduler calls both with `try`.
final class AnimationFrameDisplayLink: NSObject, @unchecked Sendable {
  private let callback: (Double) -> Void
  /// Written on the Core Video thread, read on main.
  private let pendingTimestamp = OSAllocatedUnfairLock<Double?>(initialState: nil)
  private var displayLink: CVDisplayLink?
  private var fallbackTimer: DispatchSourceTimer?
  private var isRequested = false
  private var isAppHidden: Bool
  private var observers: [NSObjectProtocol] = []

  init(callback: @escaping (Double) -> Void) throws {
    self.callback = callback
    isAppHidden = MainActor.assumeIsolated { NSApplication.shared.isHidden }
    super.init()
    let center = NotificationCenter.default
    observers = [
      center.addObserver(forName: NSApplication.didHideNotification, object: nil, queue: .main) { [weak self] _ in
        self?.setAppHidden(true)
      },
      center.addObserver(forName: NSApplication.didUnhideNotification, object: nil, queue: .main) { [weak self] _ in
        self?.setAppHidden(false)
      },
    ]
  }

  deinit {
    for observer in observers {
      NotificationCenter.default.removeObserver(observer)
    }
    pauseOutput()
  }

  func start() throws {
    onMain {
      self.isRequested = true
      self.updateOutput()
    }
  }

  func stop() {
    onMain {
      self.isRequested = false
      self.updateOutput()
    }
  }

  private func onMain(_ body: @escaping () -> Void) {
    if Thread.isMainThread {
      body()
    } else {
      DispatchQueue.main.async(execute: body)
    }
  }

  private func setAppHidden(_ hidden: Bool) {
    isAppHidden = hidden
    updateOutput()
  }

  private func updateOutput() {
    if isRequested && !isAppHidden {
      resumeOutput()
    } else {
      pauseOutput()
    }
  }

  private func resumeOutput() {
    if fallbackTimer != nil { return }
    if let link = displayLink, CVDisplayLinkIsRunning(link) { return }
    if displayLink == nil {
      displayLink = makeDisplayLink(display: nil) ?? makeDisplayLink(display: CGMainDisplayID())
    }
    if let link = displayLink, CVDisplayLinkStart(link) == kCVReturnSuccess {
      return
    }
    // The active display link could not start (for example, display state changed);
    // retry once with the main display ID before falling back to a 60 Hz timer.
    if let mainLink = makeDisplayLink(display: CGMainDisplayID()), CVDisplayLinkStart(mainLink) == kCVReturnSuccess {
      displayLink = mainLink
      return
    }
    displayLink = nil
    startFallbackTimer()
  }

  private func pauseOutput() {
    if let link = displayLink, CVDisplayLinkIsRunning(link) {
      CVDisplayLinkStop(link)
    }
    fallbackTimer?.cancel()
    fallbackTimer = nil
    pendingTimestamp.withLock { $0 = nil }
  }

  /// Creates a link for the active displays when `display` is nil.
  private func makeDisplayLink(display: CGDirectDisplayID?) -> CVDisplayLink? {
    var link: CVDisplayLink?
    let result = display.map { CVDisplayLinkCreateWithCGDisplay($0, &link) }
      ?? CVDisplayLinkCreateWithActiveCGDisplays(&link)
    guard result == kCVReturnSuccess, let link else { return nil }
    let handlerResult = CVDisplayLinkSetOutputHandler(link) { [weak self] _, now, _, _, _ in
      let hostFrequency = CVGetHostClockFrequency()
      let timestamp = hostFrequency > 0
        ? Double(now.pointee.hostTime) / hostFrequency
        : CACurrentMediaTime()
      self?.enqueueFrame(timestamp: timestamp)
      return kCVReturnSuccess
    }
    return handlerResult == kCVReturnSuccess ? link : nil
  }

  /// Runs on the Core Video thread.
  private func enqueueFrame(timestamp: Double) {
    let isFirstPending = pendingTimestamp.withLock { pending in
      defer { pending = timestamp }
      return pending == nil
    }
    guard isFirstPending else { return }
    DispatchQueue.main.async(execute: DispatchWorkItem { [weak self] in
      self?.deliverPendingFrame()
    })
  }

  private func deliverPendingFrame() {
    let timestamp = pendingTimestamp.withLock { pending in
      defer { pending = nil }
      return pending
    }
    // A frame queued just before `stop()` or the app hiding is dropped.
    guard let timestamp, isRequested, !isAppHidden else { return }
    callback(timestamp)
  }

  private func startFallbackTimer() {
    let timer = DispatchSource.makeTimerSource(queue: .main)
    timer.schedule(deadline: .now() + .milliseconds(16), repeating: .milliseconds(16), leeway: .milliseconds(2))
    timer.setEventHandler { [weak self] in
      self?.callback(CACurrentMediaTime())
    }
    fallbackTimer = timer
    timer.resume()
  }
}
