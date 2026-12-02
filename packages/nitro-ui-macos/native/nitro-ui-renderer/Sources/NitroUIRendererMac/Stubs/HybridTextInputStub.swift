internal import AppKit
internal import NitroModules

final class HybridTextInput: HybridTextInputSpec {
  typealias AllowedChildrenType = Never

  let view = FlippedView()
  let layoutNode = LayoutNode()
  var parentReference: (any HybridViewSpec)?
  var gestureRecognizers: [any HybridGestureRecognizerSpec] = []

  var multiline: Bool {
    fatalError("TextInput is not implemented on macOS yet.")
  }

  var text: String {
    fatalError("TextInput is not implemented on macOS yet.")
  }

  var selectedTextRange: TextRange? {
    fatalError("TextInput is not implemented on macOS yet.")
  }

  var markedTextRange: TextRange? {
    fatalError("TextInput is not implemented on macOS yet.")
  }

  var placeholder: String? {
    get { fatalError("TextInput is not implemented on macOS yet.") }
    set { fatalError("TextInput is not implemented on macOS yet.") }
  }

  var isFocused: Bool {
    fatalError("TextInput is not implemented on macOS yet.")
  }

  override init() throws {
    throw RuntimeError("TextInput is not implemented on macOS yet.")
  }

  func setText(text: String) throws {
    throw RuntimeError("TextInput is not implemented on macOS yet.")
  }

  func setOnBeforeTextChange(callback: (any Callback<TextInputEdit, String>)?) throws {
    throw RuntimeError("TextInput is not implemented on macOS yet.")
  }

  func focus() throws -> Bool {
    throw RuntimeError("TextInput is not implemented on macOS yet.")
  }

  func blur() throws -> Bool {
    throw RuntimeError("TextInput is not implemented on macOS yet.")
  }

  func addOnTextChangedListener(
    listener: any Callback<TextInputChange, Void>
  ) throws -> ListenerSubscription {
    throw RuntimeError("TextInput is not implemented on macOS yet.")
  }

  func addOnSelectionChangedListener(
    listener: any Callback<TextInputChange, Void>
  ) throws -> ListenerSubscription {
    throw RuntimeError("TextInput is not implemented on macOS yet.")
  }

  func addOnLayoutInvalidatedListener(
    listener: any Callback<(), Void>
  ) throws -> ListenerSubscription {
    throw RuntimeError("TextInput is not implemented on macOS yet.")
  }
}
