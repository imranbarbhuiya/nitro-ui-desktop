internal import Foundation
internal import NitroModules
internal import NitroUIRenderer

/// Calls every listener registered when the event starts, also those an earlier one removes meanwhile, and reports
/// the errors they throw.
func emit<Value>(_ value: Value, to listeners: [UUID: any Callback<Value, Void>]) {
  for listener in Array(listeners.values) {
    do {
      try listener.callSync(value)
    } catch {
      UIErrorHandler.report(error)
    }
  }
}
