# Native modules on macOS

`nitro-ui-macos prepare` discovers and autolinks bare Nitro modules on macOS without affecting your iOS and Android projects.

## How autolinking works

`prepare` scans two sources:

1. Your app's `dependencies` and `optionalDependencies` in `package.json` for packages containing `nitro.json` or `nitro-macos.json` with `"environment": "bare"`.
2. The `modules` globs in `app.json` (default: `["Modules/*"]`) for directories containing `nitro.json` or `nitro-macos.json`.

A discovered module is linked when:

- It has a `Package.swift` whose `platforms` array explicitly declares `.macOS(...)` (comments and string literals are ignored).
- Its `.swift`, `.m`, `.mm`, and `.h` sources (excluding `node_modules`, `nitrogen`, `android`, `example`, `examples`, `Tests`, and `tests`) do not import `UIKit`, `MessageUI`, or `CarPlay` outside of an `#if` block. NitroUI's module template includes `.macOS(...)` in `Package.swift` by default, so the manifest alone does not guarantee macOS compatibility.

Module names must be unique and cannot start with `NitroUI` or `NitroModules`, and C++ namespaces (`cxxNamespace`) must be unique.

### Built-in overlays

- `nitro-ui-glass` always links using the AppKit overlay shipped in `nitro-ui-macos`.
- `nitro-mmkv` links with an overlay for `ios/MMKVPlatform.mm` that stores data in `~/Library/Application Support/<bundleId>/mmkv` (falling back to the process name if no bundle ID is set) instead of `Documents`.

Other incompatible modules are skipped, and `prepare` prints the reason. Guard any JavaScript that imports a skipped module using `Platform.OS` (see [macOS-only code](macos-only-code.md)).

### Nitrogen codegen

- Dependency modules that already ship `nitrogen/generated/hybrid-classes.json` are linked as-is so `node_modules` is never mutated.
- Local modules (for example under `Modules/*`) are fingerprinted across `nitrogen`'s `package.json`, `nitro.json` (or `nitro-macos.json`), `package.json`, and all `.ts`/`.tsx` sources. `prepare` saves the hash in `.nitro/macos/codegen/<wrapper>.sha256` and runs `nitrogen` only when inputs change, generated files are missing, or `--clean` is passed.
- If a linked module resolves its own `nitro-core`, its version must match the exact `SUPPORTED_NITRO_CORE_VERSION` pinned by `nitro-ui-macos`.

## Overriding autolinking

Use `nativeModules` in `macos/config.json` to force-include or exclude modules by package name:

```json
{
  "nativeModules": {
    "include": ["nitro-sqlite"],
    "exclude": ["some-ios-module"]
  }
}
```

- `include` links a module even if its `Package.swift` omits `.macOS(...)` or contains unconditional iOS imports. When `.macOS(...)` is missing, `prepare` patches the staged copy of `Package.swift` in `.nitro/macos/native/` to insert your `minimumMacOS` platform clause (requires an existing `platforms: [...]` array).
- `exclude` skips a module even if it passes detection.

## Tested libraries

| Library | Result |
| --- | --- |
| `nitro-networking` 0.3.0, `nitro-ui-glass` 0.3.0 | Work |
| `nitro-mmkv` 0.3.0 | Works. Data is stored in Application Support under the app's bundle identifier (`mmkv/`) |
| `nitro-sqlite` 11.0.0-alpha.1 | Works with `nativeModules.include`. Outside the App Sandbox it defaults to Documents, so set `NitroSQLite_DatabaseLocation` to `ApplicationSupport` in `macos/Info.plist` and pass your own `location` |
| `nitro-motion` 0.1.0, `@nitro-ui-native-components/pressable` 0.1.0 | JavaScript only. Load and render; not tested further |
| `nitro-keychain` 0.1.0 | Compiles and links; not run |

Libraries built for React Native's `react-native-nitro-modules` do not work in NitroUI on any platform unless they also ship a bare Nitro module.

## Writing a macOS implementation

### Cross-platform module (`nitro.json`)

For a module targeting iOS, Android, and macOS (such as a local module in `Modules/MyFeature`):

1. Declare `.macOS(.v13)` (or your minimum version) in `Package.swift` under `platforms`.
2. Guard any iOS-only framework imports in Swift or Objective-C with `#if`:

```swift
#if os(macOS)
import AppKit
#elseif canImport(UIKit)
import UIKit
#endif
```

3. Use `nitro.json` with `"environment": "bare"`, a unique `cxxNamespace`, and an `apple.moduleName` that does not start with `NitroUI` or `NitroModules`.
4. Run `bun run macos:prepare` after changing specs or `nitro.json`.

### macOS-only modules and npm packages (`nitro-macos.json`)

If you author a macOS-only Nitro module (either as an npm/workspace package or under `Modules/*`) and want upstream `nitro-ui prepare` to ignore it on iOS and Android:

1. Keep only `nitro-macos.json` in the repository — do not keep `nitro.json` alongside it, or upstream `nitro-ui prepare` will autolink the module when installed from a workspace or git checkout.
2. For local modules under `Modules/*`, `nitro-ui-macos prepare` reads `nitro-macos.json` and runs `nitrogen` with a temporary `nitro.json` copy that it removes afterward (upstream `nitrogen` ignores `--config`).
3. For npm packages, run `nitrogen` the same way in your codegen script and include `nitro-macos.json` and pre-generated `nitrogen/generated` in `package.json` `files`.
4. Guard JS entrypoints so importing the package on iOS or Android never touches native HybridObjects at module load time.

`nitro-ui-desktop` uses this pattern: `nitro-ui-macos prepare` reads `nitro-macos.json`, while upstream `nitro-ui prepare` skips the package on mobile in both npm tarball and workspace installs.
