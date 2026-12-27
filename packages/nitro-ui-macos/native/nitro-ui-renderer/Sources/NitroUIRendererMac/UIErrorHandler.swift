internal import NitroModules
internal import NitroModulesCxx
internal import NitroUIErrorReporting

/// Reports errors from UI callbacks that cannot propagate errors to their callers.
public enum UIErrorHandler {
  /// Lets in-process tests observe reported UI callback errors.
  @_spi(Testing) nonisolated(unsafe) public static var observer: ((any Error) -> Void)?

  /// Forwards the error to the app's uncaught error observer and the global error handler without throwing.
  public static func report(_ error: any Error) {
    observer?(error)
    UncaughtErrorReporter.report(.uiCallback, error)
  }

  /// Reports an image or font that didn't load. That can happen without a bug in the app, such as while offline, so
  /// the uncaught error observer doesn't hear about it.
  public static func reportAssetFailure(_ error: any Error) {
    observer?(error)
    UncaughtErrorReporter.reportAssetFailure(error)
  }
}
