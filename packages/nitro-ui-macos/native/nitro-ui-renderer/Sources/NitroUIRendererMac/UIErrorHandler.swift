internal import NitroModules
internal import NitroModulesCxx

/// Reports errors from UI callbacks that cannot propagate errors to their callers.
public enum UIErrorHandler {
  /// Optional hook for in-process diagnostics/tests to observe reported UI callback errors.
  nonisolated(unsafe) public static var observer: ((any Error) -> Void)?

  /// Forwards the error to the global error handler without throwing.
  public static func report(_ error: any Error) {
    observer?(error)
    let cppError = error.toCpp()
    margelo.nitro.GlobalErrorHandler.reportError(.uiCallback, cppError)
  }
}
