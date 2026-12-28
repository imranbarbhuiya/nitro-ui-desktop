# Native modules on macOS

Learn how `prepare` finds and links Nitro modules for macOS, how to override it, and how to write a module that supports macOS.

[`prepare`](cli.md#prepare) links bare Nitro modules into the macOS app the same way `nitro-ui prepare` does for iOS and Android. Your iOS and Android projects are not affected. Libraries built for React Native's `react-native-nitro-modules` don't work in NitroUI on any platform unless they also ship a bare Nitro module.

## How autolinking works

`prepare` looks for modules in two places:

1. **Dependencies.** Every package in `dependencies` and `optionalDependencies` of your app's `package.json` that has a `nitro.json` or `nitro-macos.json` with `"environment": "bare"`. A missing optional dependency is skipped; a missing regular dependency stops `prepare` until you install it.
2. **Local modules.** Directories that match the `modules` globs in `app.json` (default `["Modules/*"]`) and contain `nitro.json` or `nitro-macos.json`.

When a directory has both files, `nitro.json` wins.

A module is linked when both of these are true:

- Its `Package.swift` declares macOS in `platforms`, such as `.macOS(.v13)`. Comments and strings are ignored when `prepare` looks for it.
- None of its `.swift`, `.m`, `.mm`, or `.h` files import `UIKit`, `MessageUI`, or `CarPlay` outside an `#if` block. `prepare` skips `node_modules`, `nitrogen`, `android`, `example`, `examples`, `Tests`, and `tests` when it checks.

NitroUI's module template already declares macOS in `Package.swift`, so a module made from it passes the first check even if its Swift code only works on iOS. The import check catches most of those.

Every other module is skipped, and `prepare` prints why:

```text
[nitro-ui-macos] Skipping native module "example-haptics" (ExampleHaptics): ios/HybridHaptics.swift imports UIKit, which macOS doesn't have.
```

Guard JavaScript that uses a skipped module. See [macOS-only code](macos-only-code.md#guard-native-modules-that-macos-skips).

### Names and namespaces

Each module needs an `apple.moduleName` that doesn't start with `NitroUI` or `NitroModules`, and a `cxxNamespace` that no other module uses. Otherwise `prepare` stops with:

```text
Native module <path>/nitro.json must have a unique module name and C++ namespace, distinct from the framework.
```

### Modules with built-in support

| Package | How it links |
| --- | --- |
| `nitro-ui-glass` | Links when it is installed, unless you list it in `nativeModules.exclude`, using the AppKit implementation that ships in `nitro-ui-macos`. |
| `nitro-ui-widgets` | Links when it is installed, with Mac data storage, and builds the app's [widgets](widgets.md). Windows leaves it out. |
| `nitro-links` | Links with an AppKit replacement for its `ios/HybridLinking.swift`, which opens URLs with `NSWorkspace`. See [Open links with `Linking.openURL`](macos-only-code.md#open-links-with-linkingopenurl). |
| `nitro-mmkv` | Links with a replacement for its `ios/MMKVPlatform.mm`. Data goes to `~/Library/Application Support/<bundleId>/mmkv`, or a folder named after the process when the app has no bundle ID, instead of `Documents`. |
| `nitro-ui-desktop` | Both desktop CLIs read its `nitro-macos.json`. Upstream `nitro-ui prepare` ignores it on iOS and Android. |

### Nitrogen code generation

- **Dependencies** that ship `nitrogen/generated/hybrid-classes.json` are linked as they are, and `--clean` doesn't regenerate them. A dependency without it gets Nitrogen run in its own directory, which writes `nitrogen/generated/` there, inside `node_modules`.
- **Local modules** are fingerprinted: Nitrogen's `package.json`, the module's `nitro.json` or `nitro-macos.json`, its `package.json`, and all of its `.ts` and `.tsx` files. The hash is saved in `.nitro/macos/codegen/app-<modulename>.sha256`, named after the module's Apple module name in lowercase. `prepare` runs Nitrogen only when the hash changes, the generated files are missing, or you pass `--clean`.
- A module that resolves its own `nitro-core` must use the exact version `nitro-ui-macos` pins. Otherwise `prepare` stops with `<module> resolves nitro-core@<version>. Update its dependency to <version> and run bun install.`

## Overriding autolinking

Force a module in or out with `nativeModules` in `macos/config.json`. Use npm package names:

```json
{
  "nativeModules": {
    "include": ["nitro-sqlite"],
    "exclude": ["some-ios-only-module"]
  }
}
```

- `include` links the module even when its `Package.swift` doesn't declare macOS or its sources import iOS-only frameworks. When macOS is missing from `platforms`, `prepare` adds your `minimumMacOS` to a staged copy of `Package.swift` in `.nitro/macos/native/`. That needs an existing `platforms: [...]` list.
- `exclude` skips the module even when it passes detection. Use it when a linked module fails to compile for macOS.

Run `bun run macos:prepare` after you change either list.

## Tested libraries

| Library | Result |
| --- | --- |
| `nitro-links` 0.8.0, `nitro-networking` 0.8.0, `nitro-ui-glass` 0.8.0 | Work. |
| `nitro-mmkv` 0.8.0 | Works. Data is stored in Application Support under the app's bundle identifier, in `mmkv/`. |
| `nitro-sqlite` 11.0.0-alpha.1 | Works with `nativeModules.include`. Outside the App Sandbox it defaults to Documents, so set `NitroSQLite_DatabaseLocation` to `ApplicationSupport` in `macos/Info.plist` and pass your own `location`. |
| `nitro-motion` 0.1.0, `@nitro-ui-native-components/pressable` 0.1.0 | JavaScript only. They load and render. |
| `nitro-keychain` 0.1.0 | Links. Saving needs a keychain access group in the app's entitlements. |

## Writing a macOS implementation

### A module for iOS, Android, and macOS (`nitro.json`)

Use this for a local module under `Modules/`, or a package you publish for every platform.

1. Declare macOS in `Package.swift`:

   ```swift
   platforms: [.iOS(.v16), .macOS(.v13)],
   ```

2. Guard imports of iOS-only frameworks:

   ```swift
   #if os(macOS)
   import AppKit
   #elseif canImport(UIKit)
   import UIKit
   #endif
   ```

3. Give the module a bare `nitro.json` with a unique namespace and module name:

   ```json
   {
     "environment": "bare",
     "cxxNamespace": ["fieldnotes"],
     "apple": { "moduleName": "FieldNotesStorage" }
   }
   ```

   Keep the other fields Nitrogen needs for your module as they are.

4. Run `bun run macos:prepare` after you change specs or `nitro.json`.

### A macOS-only module (`nitro-macos.json`)

Use this when the module should link on macOS and stay invisible to `nitro-ui prepare` on iOS and Android.

1. Name the config `nitro-macos.json` and don't keep a `nitro.json` next to it. With both files, `nitro-ui prepare` links the module on iOS and Android when it's installed from a workspace or a git checkout.
2. For local modules under `Modules/`, `nitro-ui-macos prepare` runs Nitrogen with a temporary `nitro.json` copy of `nitro-macos.json` and removes it afterwards.
3. For npm packages, run Nitrogen the same way in your own codegen script, and list `nitro-macos.json` and the generated `nitrogen/generated/` folder in `files` in `package.json`.
4. Make the JavaScript entry safe to import on iOS and Android: don't look up native objects while the module loads, and check the platform before each call.

`nitro-ui-desktop` uses this layout. Its `specs` script copies `nitro-macos.json` to `nitro.json` only while Nitrogen runs. The Windows CLI also reads `nitro-macos.json` for this package specifically.

### Measure a native view

A native view gets its frame from the `layout` prop. A view whose content has a size of its own, such as a system control, can report that size to the layout engine, which uses it for each dimension `layout` leaves open. Create the view's `LayoutNode` with a measure function. It receives the space available for the content in points, without the node's padding and border, and a constraint for each dimension: `NLMeasureExactly` fixes it, `NLMeasureAtMost` limits it, and `NLMeasureUndefined` leaves it open.

```swift
internal import AppKit
internal import NitroLayout
internal import NitroUIRenderer

// FlippedView gives the control a top-left origin and the renderer's view hooks.
final class SegmentsHost: FlippedView {
  let control = NSSegmentedControl()

  override init(frame: NSRect) {
    super.init(frame: frame)
    control.autoresizingMask = [.width, .height]
    addSubview(control)
  }

  required init?(coder: NSCoder) { nil }
}

final class HybridSegments: HybridSegmentsSpec {
  typealias AllowedChildrenType = Never

  let view: SegmentsHost
  let layoutNode: LayoutNode
  var parentReference: (any HybridViewSpec)?
  var gestureRecognizers: [any HybridGestureRecognizerSpec] = []

  override init() throws {
    let host = SegmentsHost(frame: .zero)
    let control = host.control
    view = host
    layoutNode = LayoutNode(measure: { width, widthMode, height, heightMode in
      let size = control.fittingSize
      var measured = NLSize(width: Float(ceil(size.width)), height: Float(ceil(size.height)))
      if widthMode == NLMeasureExactly {
        measured.width = width
      } else if widthMode == NLMeasureAtMost {
        measured.width = min(measured.width, width)
      }
      if heightMode == NLMeasureExactly {
        measured.height = height
      } else if heightMode == NLMeasureAtMost {
        measured.height = min(measured.height, height)
      }
      return measured
    })
    try super.init()
  }
}
```

Subclass `FlippedView` for every native view that takes transforms. `setTranslation`, `setScale`, `setRotation`, and `getFrameInWindow` then match iOS, at rest and while `View.animate` runs: transforms turn and scale the view about its center and go the same way under any parent. [PARITY.md](../PARITY.md) lists the few exceptions, such as the center of a view that turns or scales, which stays on a straight line here. On a plain `NSView` they turn and scale it about a corner, `y` points up when the parent isn't flipped, and changes inside `View.animate` apply at once.

The node keeps the measure function for as long as it lives, so capture the AppKit control in it, not the hybrid view that owns the node. To place content inside the padding, read `layoutNode.contentInsets` in `setFrame`.

The engine keeps a measured size until the node is marked dirty. Call `layoutNode.markDirty()` in each prop setter that changes the content's size; the renderer runs layout at the end of the React update and measures the view again. `nitro-ui-desktop`'s controls measure themselves this way. The same `LayoutNode` API exists on iOS since NitroUI 0.5.0, with `UIEdgeInsets` for `contentInsets`.

Some content changes size without a React update, such as text the user types. There, call `invalidateLayout()` on the view. It marks the node dirty and lays the view's tree out again before the next frame is drawn. Call it only when the content's size changed: a view that calls it every time it receives a frame, such as in `setFrame`, lays its tree out over and over.

Call `invalidateLayout()` on the main thread. A call from any other thread stops the app, in Release builds too. A view that learns of a change on another thread, such as from a decoder's callback, hops to the main thread first.
