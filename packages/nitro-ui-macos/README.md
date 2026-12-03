> This is an unofficial community project. It is not made by or affiliated with Margelo or the NitroUI team. If the NitroUI team wants this package name, I will transfer it to them.

# nitro-ui-macos

Out-of-tree native macOS (AppKit) target, bundler platform plugin, and CLI for NitroUI applications. Add it to an existing NitroUI 0.3.0 app without modifying upstream packages or touching your iOS and Android builds.

For desktop-specific APIs (multiple windows, menus, tray icons, file dialogs, clipboard, notifications, global shortcuts, and native AppKit controls), install [`nitro-ui-desktop`](../nitro-ui-desktop/README.md) alongside this package.

## Supported versions

- **NitroUI**: `0.3.0` (exact)
- **nitro-core / nitrogen**: `1.0.0-alpha.nightly.137.gd4793c40b8b8` (exact)
- **Host toolchain**: macOS with Xcode 27+ and Swift 6.4+
- **Runtime**: Bun

`nitro-ui-macos prepare` checks the installed versions of NitroUI packages and `nitro-core` and stops with an error if they do not match the supported release.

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

## Commands

| Command | Description |
| --- | --- |
| `nitro-ui-macos create <AppName> [--no-install]` | Scaffolds a fresh NitroUI 0.3.0 app via `create-nitro-ui`, installs `nitro-ui-macos`, and initializes `macos/`. |
| `nitro-ui-macos init [--name <Name>] [--bundle-id <id>]` | Creates `macos/` (`config.json`, `Package.swift`, `Sources/<Product>/main.swift`, `Info.plist`, `Entitlements.plist`, `AppIcon.icns`), updates `.gitignore`, and adds `macos*` scripts to `package.json`. Existing files and scripts are never overwritten. |
| `nitro-ui-macos prepare [--clean]` | Validates versions, discovers macOS-capable Nitro modules (dependencies and `Modules/*`), stages `.nitro/macos/native/` overlays, and generates `.nitro/macos/NitroUIApp/`. |
| `nitro-ui-macos start [--port <port>]` | Starts the installed `nitro-ui-bundler` dev server with the macOS platform plugin preloaded. |
| `nitro-ui-macos build [--release] [--arch arm64\|x86_64] [--clean]` | Runs `prepare`, bundles JS/assets (and compiles the Static Hermes framework object in Release), builds the native app via `swift build`, stamps the macOS SDK version with `vtool`, compiles asset catalogs, and signs the `.app`. |
| `nitro-ui-macos run [--release] [--skip-build] [--server <url>] [--no-dev-server] [-- <args...>]` | Builds (unless `--skip-build`) and launches `macos/build/<config>/<Name>.app`. |
| `nitro-ui-macos package [--sign <identity>] [--notarize <keychain-profile>] [--output <path.dmg>] [--no-dmg]` | Builds a Release `.app` and creates a `.dmg` via `hdiutil`. Uses ad-hoc signing by default; `--sign` enables hardened runtime signing and `--notarize` submits through `xcrun notarytool` and staples the ticket. |

## Platform detection in TypeScript

When bundling for macOS, `nitro-ui-macos` replaces `Platform.OS` with `'macos'` and resolves `Platform.select` to `macos`, falling back to `ios` when no `macos` key is provided. This applies to both inlined and dynamic uses of `Platform` imported from `nitro-ui-core` or `nitro-ui-macos`.

To get TypeScript types that include `'macos'`, import `Platform` from `nitro-ui-macos`:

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

## Autolinking native modules

`nitro-ui-macos prepare` discovers bare Nitro modules in your `package.json` dependencies and configured `app.json` `modules` globs (such as `Modules/*`):

- A module opts in to macOS by declaring `.macOS(...)` in its `Package.swift` `platforms` array (for example `nitro-mmkv` and `nitro-ui-desktop`).
- `nitro-ui-glass` is linked automatically through the `nitro-ui-macos` overlay.
- Modules without macOS support are skipped with a warning naming the package; calling them from JS fails cleanly at runtime.

## What works

- Full AppKit renderer (`View`, `Text`, `Image` with bitmaps/SVGs/WebP/SF Symbols, custom fonts, `ScrollView`, `TextInput`, `ListView`, `MaskedView`, box shadows, gestures, animations)
- Native macOS navigation (`NavigationSplit`, `NavigationStack`, `NavigationTabs`, `NavigationScreen`)
- macOS Liquid Glass (`nitro-ui-glass`) via `NSGlassEffectView` with SDK version stamping
- `nitro-ui-core` (`Linking` via `NSWorkspace`, `Timers`, `AnimationFrameScheduler` via `CVDisplayLink`, `Logger`, `Performance`, `URL`), `nitro-networking` (`fetch`, `WebSocket`), and `nitro-mmkv`
- Debug dev experience: dev server connection, Fast Refresh, full reload (`Cmd+R`), AppKit dev menu (`Cmd+D`), AppKit error overlay with symbolicated stack traces, syntax-highlighted source excerpts and Open in Editor, loading HUD, connection retry window, and `-NitroUIDevServerURL` launch argument
- Release builds with Static Hermes native framework object, Hermes bytecode (`main.hbc`), asset catalogs, app icon, ad-hoc or Developer ID signing, `.dmg` creation, and notarization support, with all dev code excluded from Release builds
- Unmodified iOS and Android builds in the same app

## What does not work / limitations

- Requires exact NitroUI `0.3.0` and `nitro-core` `1.0.0-alpha.nightly.137.gd4793c40b8b8`
- iOS-only Nitro modules that do not declare `.macOS(...)` in `Package.swift` are skipped on macOS
- No `.macos.ts(x)` file extension resolution (matching upstream NitroUI 0.3.0, which uses `Platform.OS` and `Platform.select` rather than platform file extensions)
- `Keyboard` hybrid API is a no-op stub on macOS (macOS uses hardware keyboards)
- `package --sign` and `--notarize` wrap standard Apple `codesign`, `notarytool`, and `stapler` tools and require your own Apple Developer ID certificate and notarytool keychain profile

## License

MIT. See [LICENSE](./LICENSE).
