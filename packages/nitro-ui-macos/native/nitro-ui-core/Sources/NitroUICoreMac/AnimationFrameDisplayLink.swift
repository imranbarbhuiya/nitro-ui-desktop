internal import CoreGraphics
internal import CoreVideo
internal import Foundation
internal import NitroModules
internal import QuartzCore

/// Delivers native display timestamps on the main queue on macOS.
///
/// Uses `CVDisplayLinkCreateWithActiveCGDisplays` first, falls back to
/// `CVDisplayLinkCreateWithCGDisplay(CGMainDisplayID())` when the display is asleep
/// (where active-display links fail and `NSScreen.displayLink` pauses), and falls back
/// to a 60 Hz dispatch timer if no CoreVideo display link can be started (e.g. headless CI).
final class AnimationFrameDisplayLink: NSObject, @unchecked Sendable {
  private let callback: (Double) -> Void
  private var displayLink: CVDisplayLink?
  private var fallbackTimer: DispatchSourceTimer?
  private var running = false

  init(callback: @escaping (Double) -> Void) throws {
    self.callback = callback
    super.init()
    self.displayLink = Self.createDisplayLink(callback: { [weak self] timestamp in
      self?.callback(timestamp)
    })
  }

  private static func createDisplayLink(callback: @escaping @Sendable (Double) -> Void) -> CVDisplayLink? {
    var link: CVDisplayLink?
    var result = CVDisplayLinkCreateWithActiveCGDisplays(&link)
    if result != kCVReturnSuccess || link == nil {
      link = nil
      result = CVDisplayLinkCreateWithCGDisplay(CGMainDisplayID(), &link)
    }
    guard result == kCVReturnSuccess, let resolvedLink = link else {
      return nil
    }
    let handlerResult = CVDisplayLinkSetOutputHandler(resolvedLink) { _, now, _, _, _ in
      let hostFrequency = CVGetHostClockFrequency()
      let timestamp = hostFrequency > 0
        ? Double(now.pointee.hostTime) / hostFrequency
        : CACurrentMediaTime()
      DispatchQueue.main.async(execute: DispatchWorkItem {
        callback(timestamp)
      })
      return kCVReturnSuccess
    }
    guard handlerResult == kCVReturnSuccess else {
      return nil
    }
    return resolvedLink
  }

  func start() throws {
    guard running == false else { return }

    if displayLink == nil {
      displayLink = Self.createDisplayLink(callback: { [weak self] timestamp in
        self?.callback(timestamp)
      })
    }

    if let link = displayLink {
      if CVDisplayLinkIsRunning(link) {
        running = true
        return
      }
      let result = CVDisplayLinkStart(link)
      if result == kCVReturnSuccess {
        running = true
        return
      }
      // The active display link could not start (for example, display state changed);
      // retry once with the main display ID before falling back to a 60 Hz timer.
      var mainLink: CVDisplayLink?
      if CVDisplayLinkCreateWithCGDisplay(CGMainDisplayID(), &mainLink) == kCVReturnSuccess,
         let fallbackLink = mainLink,
         CVDisplayLinkSetOutputHandler(fallbackLink, { [weak self] _, now, _, _, _ in
           let hostFrequency = CVGetHostClockFrequency()
           let timestamp = hostFrequency > 0
             ? Double(now.pointee.hostTime) / hostFrequency
             : CACurrentMediaTime()
           DispatchQueue.main.async(execute: DispatchWorkItem { [weak self] in
             self?.callback(timestamp)
           })
           return kCVReturnSuccess
         }) == kCVReturnSuccess,
         CVDisplayLinkStart(fallbackLink) == kCVReturnSuccess {
        displayLink = fallbackLink
        running = true
        return
      }
      displayLink = nil
    }

    startFallbackTimer()
    running = true
  }

  func stop() {
    running = false
    if let link = displayLink, CVDisplayLinkIsRunning(link) {
      CVDisplayLinkStop(link)
    }
    if let timer = fallbackTimer {
      timer.cancel()
      fallbackTimer = nil
    }
  }

  private func startFallbackTimer() {
    if let existing = fallbackTimer {
      existing.cancel()
      fallbackTimer = nil
    }
    let timer = DispatchSource.makeTimerSource(queue: .main)
    timer.schedule(deadline: .now() + .milliseconds(16), repeating: .milliseconds(16), leeway: .milliseconds(2))
    timer.setEventHandler { [weak self] in
      self?.callback(CACurrentMediaTime())
    }
    fallbackTimer = timer
    timer.resume()
  }

  deinit {
    stop()
  }
}
