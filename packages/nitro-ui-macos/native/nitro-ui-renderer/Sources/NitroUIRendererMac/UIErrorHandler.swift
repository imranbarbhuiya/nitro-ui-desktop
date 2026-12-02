internal import NitroModules
internal import NitroModulesCxx

/// Reports errors from UI callbacks that cannot propagate errors to their callers.
public enum UIErrorHandler {
  /// Forwards the error to the global error handler without throwing.
  public static func report(_ error: any Error) {
    let cppError = error.toCpp()
    margelo.nitro.GlobalErrorHandler.reportError(.uiCallback, cppError)
  }
}
