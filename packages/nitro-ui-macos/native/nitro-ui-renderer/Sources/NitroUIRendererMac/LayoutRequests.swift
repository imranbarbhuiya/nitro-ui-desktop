internal import AppKit
internal import NitroModules

/// The layout passes that native views asked for with ``View/invalidateLayout()``. Main thread only.
///
/// A pass has to run before the frame that shows the changed content is drawn. A request marks the view of the view
/// controller above it for layout. AppKit lays that view out in the display pass, ahead of drawing, and the view
/// controller runs the pending passes there.
///
/// A request also runs in the next turn of the run loop if no layout picked it up by then. That covers a view that
/// is not in a window, which no display pass lays out, and it keeps frames that code reads back from being stale for
/// long. It makes no promise about the draw.
final class LayoutRequests {
  static let shared = LayoutRequests()

  private struct Request {
    weak var view: (any View)?
  }

  // Edits and updates do not add up to this many passes within one turn of the run loop. A view that calls
  // `invalidateLayout()` every time it receives a frame, in `setFrame` or `layout()`, does, and would otherwise
  // never let the display pass finish.
  private static let layoutPassLimit = 8

  private var requests: [Request] = []
  private var followUps: [() -> Void] = []
  private var isFlushScheduled = false
  /// Whether a pass is laying out a tree right now.
  private(set) var isRunning = false
  // The passes that ran from a view controller's layout in this turn of the run loop.
  private var layoutPasses = 0
  #if DEBUG
    private var reportedViewTypes: Set<ObjectIdentifier> = []
  #endif

  func add(_ view: any View) {
    // Nothing here is locked. A view that asks from another thread would race with a pass on the main thread.
    dispatchPrecondition(condition: .onQueue(.main))
    if layoutPasses < Self.layoutPassLimit {
      viewController(above: view.view)?.view.needsLayout = true
    } else {
      reportPassLimit(reachedBy: view)
    }
    // Typing can change the text more than once per edit. One request covers the view until its pass ran.
    if let last = requests.last, last.view === view { return }
    let request = Request(view: view)
    requests.append(request)
    scheduleFlush()
  }

  /// Runs the pending passes from the layout of a view controller's view.
  ///
  /// AppKit lays that view out in a display pass, and also when code asks for layout synchronously, which can happen
  /// in the middle of a React update. The pass then lays the tree out as it is at that point. The update runs layout
  /// again at its end, before anything is drawn.
  func runFromLayout() {
    if requests.isEmpty || isRunning { return }
    layoutPasses += 1
    runPending()
  }

  private func scheduleFlush() {
    if isFlushScheduled { return }
    isFlushScheduled = true
    let runLoop = CFRunLoopGetMain()
    CFRunLoopPerformBlock(runLoop, CFRunLoopMode.commonModes.rawValue) {
      LayoutRequests.shared.flush()
    }
    // A block does not wake the run loop, and a request can come from an observer that runs just before it sleeps.
    CFRunLoopWakeUp(runLoop)
  }

  private func flush() {
    isFlushScheduled = false
    layoutPasses = 0
    if requests.isEmpty || isRunning { return }
    runPending()
  }

  /// Runs `work` once the pass that is running has laid its trees out, in the same display pass. For a view that
  /// has to follow a frame the pass applied, such as a list whose row changed size, and can't do so while the
  /// layout engine is still applying frames. Call it only while ``isRunning`` is true.
  func afterPass(_ work: @escaping () -> Void) {
    followUps.append(work)
  }

  private func runPending() {
    // A request that one of these passes causes gets a pass of its own.
    let current = requests
    requests = []
    // AppKit also lays a view out inside its own animation groups, and code can ask for layout inside
    // `View.animate`. The new frames belong to the content and must not animate along.
    NitroAnimationContext.performApplyingModel {
      isRunning = true
      for request in current {
        // A React update that ran first left the tree clean, and this does nothing.
        request.view?.layoutNode.layoutIfNeeded()
      }
      isRunning = false
      let work = followUps
      followUps = []
      for item in work {
        item()
      }
    }
  }

  private func reportPassLimit(reachedBy view: any View) {
    #if DEBUG
      let viewType = type(of: view.view)
      let identifier = ObjectIdentifier(viewType)
      let isFirstReport = reportedViewTypes.insert(identifier).inserted
      if !isFirstReport { return }
      let limit = Self.layoutPassLimit
      let message =
        "\(viewType) asked for layout again after each of \(limit) layout passes in one turn of the run loop. "
        + "Call invalidateLayout() only when the content's size changed, not every time the view receives a frame "
        + "in setFrame or layout()."
      let error = RuntimeError(message)
      UIErrorHandler.report(error)
    #endif
  }

  /// The renderer's nearest view controller whose view holds `view`.
  private func viewController(above view: NSView) -> CustomViewController? {
    var responder: NSResponder? = view
    while let current = responder {
      if let controller = current as? CustomViewController { return controller }
      responder = current.nextResponder
    }
    return nil
  }
}
