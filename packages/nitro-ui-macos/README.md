# nitro-ui-macos

Out-of-tree native macOS (AppKit) target, bundler platform plugin, and CLI for NitroUI applications. Add it to an existing NitroUI `0.3.0` app without modifying upstream packages or touching your iOS and Android builds.

For desktop-specific APIs (multiple windows, menus, tray icons, file dialogs, clipboard, notifications, global shortcuts, and native AppKit controls), install [`nitro-ui-desktop`](https://github.com/imranbarbhuiya/nitro-ui-desktop/blob/main/packages/nitro-ui-desktop/README.md) alongside this package.

## Supported versions

- **NitroUI**: `0.3.0` (exact)
- **nitro-core / nitrogen**: `1.0.0-alpha.nightly.137.gd4793c40b8b8` (exact)
- **Host toolchain**: macOS with Xcode 27+ and Swift 6.4+
- **Runtime**: Bun on `PATH` (projects may be installed with `bun`, `npm`, or `pnpm`)

`nitro-ui-macos prepare` checks the installed versions of NitroUI packages and `nitro-core` and stops with a clear error if they do not match the supported release.

## Install

### Create a new app

```sh
bunx nitro-ui-macos create MyApp
cd MyApp
bun run macos:start
```

In a second terminal:

```sh
bun run macos
```

### Add macOS to an existing NitroUI 0.3.0 app

```sh
bun add nitro-ui-macos
bunx nitro-ui-macos init
bun run macos:start
```

In a second terminal:

```sh
bun run macos
```

If your project uses `npm` or `pnpm`, install `nitro-ui-macos` with your package manager and run `npx nitro-ui-macos init` or `pnpm exec nitro-ui-macos init`. The CLI wrapper delegates automatically to `bun` on `PATH`.

## Commands

| Command | Description |
| --- | --- |
| `nitro-ui-macos create <AppName> [--no-install]` | Scaffolds a fresh NitroUI 0.3.0 app via `create-nitro-ui`, installs `nitro-ui-macos`, and initializes `macos/`. |
| `nitro-ui-macos init [--name <Name>] [--bundle-id <id>]` | Creates `macos/` (`config.json`, `Package.swift`, `Sources/<Product>/main.swift`, `Info.plist`, `Entitlements.plist`, `AppIcon.icns`), updates `.gitignore`, and adds `macos*` scripts to `package.json`. Existing files and scripts are never overwritten. |
| `nitro-ui-macos prepare [--clean]` | Validates installed NitroUI versions and `minimumMacOS`, discovers macOS-capable Nitro modules (dependencies and `Modules/*`), stages `.nitro/macos/native/` overlays, and generates `.nitro/macos/NitroUIApp/`. |
| `nitro-ui-macos start [--port <port>]` | Verifies the port is free and starts the installed `nitro-ui-bundler` dev server with the macOS platform plugin preloaded. |
| `nitro-ui-macos build [--release] [--arch arm64\|x86_64] [--jobs <n>] [--scratch-path <dir>] [--clean]` | Runs `prepare`, bundles JS and assets (and compiles the Static Hermes framework object in Release), builds the native app via `swift build`, stamps the macOS SDK version with `vtool`, compiles asset catalogs, and signs the `.app`. |
| `nitro-ui-macos run [--release] [--skip-build] [--jobs <n>] [--scratch-path <dir>] [--server <url>] [--no-dev-server] [-- <args...>]` | Verifies the dev server is reachable (in Debug unless `--no-dev-server` is passed), builds (unless `--skip-build`), and launches `macos/build/<config>/<Name>.app`. |
| `nitro-ui-macos package [--sign <identity>] [--notarize <keychain-profile>] [--jobs <n>] [--scratch-path <dir>] [--output <path.dmg>] [--no-dmg]` | Builds a Release `.app` and creates a `.dmg` via `hdiutil`. Uses ad-hoc signing by default; `--sign` enables hardened runtime signing and `--notarize` submits through `xcrun notarytool` and staples the ticket. |

By default, `swift build` picks its own parallel job count. Pass `--jobs <n>` (or `-j <n>`) to cap parallelism on shared machines, and `--scratch-path <dir>` to share a SwiftPM build cache across builds.

## Platform detection in TypeScript

When bundling for macOS, `nitro-ui-macos` replaces `Platform.OS` with `'macos'` and resolves `Platform.select` to `macos`, falling back to `ios` when no `macos` key is provided. This applies to both inlined and dynamic uses of `Platform` imported from `nitro-ui-core` or `nitro-ui-macos`.

On iOS and Android, `Platform` from `nitro-ui-macos` delegates directly to `nitro-ui-core` and returns `'ios'` or `'android'` (including `Platform.select({ ios, android, macos })`), so cross-platform app code can import `Platform` from `nitro-ui-macos` everywhere without affecting mobile builds.

```ts
import { Platform } from 'nitro-ui-macos'

const label = Platform.select({
  ios: 'iOS',
  android: 'Android',
  macos: 'macOS',
})

if (Platform.OS === 'macos') {
  // Typechecks cleanly
}
```

## Configuration

`macos/config.json` is owned by your app and validated with Zod:

```json
{
  "name": "MyApp",
  "product": "MyApp",
  "bundleId": "com.example.myapp",
  "version": "1.0.0",
  "buildNumber": "1",
  "minimumMacOS": "13.0",
  "icon": "macos/AppIcon.icns"
}
```

`minimumMacOS` must match the `.macOS(...)` platform declaration in `macos/Package.swift`. `nitro-ui-macos prepare` checks that both agree and propagates the same deployment target to the generated `.nitro/macos/NitroUIApp/Package.swift`, `Info.plist` (`LSMinimumSystemVersion`), `vtool`, and `actool`.

## How it works

1. **Staging overlays**: `nitro-ui-macos prepare` symlinks the shared C++, Nitrogen-generated bridges, and cross-platform Swift sources from your installed upstream NitroUI packages into `.nitro/macos/native/`, then overlays the AppKit implementations shipped in `nitro-ui-macos/native/`. Upstream files in `node_modules` are never modified.
2. **Bundling without a forked bundler**: `nitro-ui-macos start` and `build` load the installed `nitro-ui-bundler` with a Bun `--preload` hook (`nitro-ui-macos/preload`) that swaps in the macOS `inlinePlatform` transform so `Platform.OS` and `Platform.select` resolve for macOS while iOS and Android keep using unmodified `nitro-ui-bundler`.
3. **App assembly**: `swift build` compiles the `macos/` SwiftPM executable linking `.nitro/macos/NitroUIApp` and any autolinked macOS modules. `build` then packages the `.app` bundle, stamps the macOS SDK version with `vtool` (required for macOS 26+ Liquid Glass), compiles `.xcassets` with `actool`, copies the app icon, and ad-hoc signs the bundle.

## Autolinking native modules

`nitro-ui-macos prepare` finds bare Nitro modules in your `package.json` dependencies and the `modules` globs in `app.json`, such as `Modules/*`. It links a module when:

- its `Package.swift` declares `.macOS(...)`, and
- its Swift and Objective-C sources don't import UIKit, MessageUI or CarPlay outside of an `#if`. NitroUI's module template declares macOS for every module, so the manifest alone doesn't show that it builds there.

`nitro-ui-glass` always links, with the implementation from this package. Other modules are skipped, and `prepare` prints why. Importing a skipped module's JavaScript on macOS can throw, so guard it with `Platform.OS`.

Override the choice in `macos/config.json`:

```json
{
  "nativeModules": {
    "include": ["nitro-sqlite"],
    "exclude": ["some-module"]
  }
}
```

`include` links a module even if it doesn't declare macOS. `exclude` leaves out a module that doesn't compile.

Tested on macOS:

| Library | Result |
| --- | --- |
| `nitro-networking` 0.3.0, `nitro-ui-glass` 0.3.0 | Work |
| `nitro-mmkv` 0.3.0 | Works. Data is stored in Application Support, under the app's bundle identifier |
| `nitro-sqlite` 11.0.0-alpha.1 | Works with `nativeModules.include`. Outside the App Sandbox it stores databases in Documents, so set `NitroSQLite_DatabaseLocation` to `ApplicationSupport` in `macos/Info.plist` and pass your own `location` |
| `nitro-motion` 0.1.0, `@nitro-ui-native-components/pressable` 0.1.0 | JavaScript only. Load and render; not tested further |
| `nitro-keychain` 0.1.0 | Compiles and links; not run |

Libraries for React Native's `react-native-nitro-modules` don't work in NitroUI on any platform unless they also ship a bare module.

## What works

See the complete member-by-member NitroUI `0.3.0` matrix in [`PARITY.md`](https://github.com/imranbarbhuiya/nitro-ui-desktop/blob/main/packages/nitro-ui-macos/PARITY.md) (verified automatically against every `.nitro.ts` spec).

- **AppKit renderer**: `View`, `Text`, `Image` (bitmaps, SVGs, WebP, SF Symbols, animated tintColor, drop shadows, corner radius), custom fonts, `ScrollView`, `TextInput` (IME marked text, undo, standard Edit menu, Tab focus ring), `ListView` (virtualized recycling, self-sizing, anchor alignment, animated snapshot mutations, trackpad overscroll pull-to-refresh), `MaskedView`, GPU and inset box shadows, animated gradients/shadows/borders/corners, tap/pan/long-press gestures, `Window.showSplashScreen`/`hideSplashScreen`, `Keyboard.dismiss` (blurring text first responder when `keepFocus` is false), accessibility roles/labels/`AXPress`, and keyboard focus/Tab order for inputs and pressables
- **Native macOS navigation**: `NavigationSplit`, `NavigationStack` (with `NavigationSharedElement` snapshot zoom transitions, `headerShown`, `headerTintColor`, modal sheet detents/grabber/cornerRadius), `NavigationTabs`, and `NavigationScreen`
- **Liquid Glass**: `nitro-ui-glass` via `NSGlassEffectView` and `NSGlassEffectContainerView` on macOS 26+ with automatic SDK version stamping
- **Core and networking**: `nitro-ui-core` (`Linking` via `NSWorkspace`, `Timers`, `AnimationFrameScheduler` via `CVDisplayLink` with asleep/headless fallback, `Logger`, `Performance`, `URL`), `nitro-networking` (`fetch`, `WebSocket`), and `nitro-mmkv`
- **Debug dev tools**: dev server connection, Fast Refresh, full reload (`Cmd+R`), adaptive Light/Dark AppKit dev menu (`Cmd+D`), error overlay with symbolicated stack traces and Open in Editor, loading HUD, connection retry launcher, and `-NitroUIDevServerURL` launch argument
- **Release builds**: Static Hermes native framework object, Hermes bytecode (`main.hbc`), asset catalogs, app icon, ad-hoc or Developer ID signing, `.dmg` creation, and notarization, with all dev code excluded from Release builds
- **Mobile compatibility**: unmodified iOS and Android builds in the same app

## What does not work / limitations

- Requires exact NitroUI `0.3.0` and `nitro-core` `1.0.0-alpha.nightly.137.gd4793c40b8b8` (see [`CONTRIBUTING.md`](https://github.com/imranbarbhuiya/nitro-ui-desktop/blob/main/packages/nitro-ui-macos/CONTRIBUTING.md) for upgrading to newer NitroUI releases)
- Native modules without macOS support are skipped (see [Autolinking native modules](#autolinking-native-modules))
- No `.macos.ts(x)` file extension resolution (matching upstream NitroUI 0.3.0, which uses `Platform.OS` and `Platform.select`)
- Hardware/mobile-only APIs are intentional no-ops or return platform-appropriate values: `Screen.brightness` returns `NaN`, `Screen.displayCornerRadii` returns zeros, `WindowScene.homeIndicatorAutoHidden` and `statusBarStyle` are no-ops, `NavigationScreen` Android back hooks are no-ops, and `TextInput` touch-keyboard props (`keyboardType`, `returnKeyType`, `enablesReturnKeyAutomatically`, `textContentType`, `autoCapitalize`, `autoComplete`) are no-ops on macOS; full details are in [`PARITY.md`](https://github.com/imranbarbhuiya/nitro-ui-desktop/blob/main/packages/nitro-ui-macos/PARITY.md)
- `package --sign` and `--notarize` wrap Apple's `codesign`, `notarytool`, and `stapler` tools and require your own Apple Developer ID certificate and notarytool keychain profile

## Troubleshooting

- **`No macOS project found at .../macos/config.json`**: Run `nitro-ui-macos init` from your NitroUI app root before running `prepare`, `build`, or `run`.
- **`Unsupported Swift version ... (requires Swift 6.4+)`**: Select Xcode 27 or newer with `sudo xcode-select -s /Applications/Xcode.app/Contents/Developer` and check `swift --version`.
- **`Unsupported NitroUI version` / `nitro-core` mismatch**: Check that your app installs exact NitroUI `0.3.0` packages and `nitro-core` `1.0.0-alpha.nightly.137.gd4793c40b8b8`.
- **`minimumMacOS` mismatch between `macos/config.json` and `macos/Package.swift`**: Update the `.macOS(...)` version in `macos/Package.swift` to match `minimumMacOS` in `macos/config.json`.
- **`Port 8081 is already in use`**: Stop the existing dev server or pass `--port <port>` to `nitro-ui-macos start` (and `--server http://localhost:<port>` to `nitro-ui-macos run`).
- **`Dev server is not running at http://localhost:8081`**: Start it in another terminal with `bun run macos:start`, or launch with `--no-dev-server` to run the bundled JS directly.

## License

MIT. See [LICENSE](https://github.com/imranbarbhuiya/nitro-ui-desktop/blob/main/packages/nitro-ui-macos/LICENSE).

---

This is an unofficial community project. It is not made by or affiliated with Margelo or the NitroUI team. If the NitroUI team wants this package name, I will transfer it to them.
