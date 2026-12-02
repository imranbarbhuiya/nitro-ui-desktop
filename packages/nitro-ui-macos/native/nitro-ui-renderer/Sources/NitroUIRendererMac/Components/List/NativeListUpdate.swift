internal import NitroModules

enum NativeListUpdate {
  case snapshot(
    NativeListSnapshot,
    animated: Bool,
    renderer: any Callback<(Double, any HybridViewSpec, String, Double), Void>,
    onApplied: any Callback<(), Void>
  )
  case clear
}
