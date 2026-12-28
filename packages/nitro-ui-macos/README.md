# nitro-ui-macos

Out-of-tree native macOS (AppKit) target, bundler platform plugin, and CLI for NitroUI applications. Add it to an existing NitroUI `0.8.0` app without modifying upstream packages or touching your iOS and Android builds.

For desktop-specific APIs (multiple windows, menus, tray icons, file dialogs, clipboard, notifications, shell actions, global shortcuts, drag and drop, and native AppKit controls), install [`nitro-ui-desktop`](https://github.com/imranbarbhuiya/nitro-ui-desktop/blob/main/packages/nitro-ui-desktop/README.md) alongside this package.

## Requirements

- **NitroUI**: `0.8.0` (exact; see `dependencies` in `package.json`)
- **nitro-core / nitrogen**: `1.0.0-alpha.nightly.137.gd4793c40b8b8` (exact)
- **Host toolchain**: macOS with Xcode 27+ and Swift 6.4+
- **Deployment target**: macOS 13.0+ (configurable via `minimumMacOS` in `macos/config.json`)
- **Runtime**: Bun 1.4.4+ on `PATH` (projects may be installed with `bun`, `npm`, or `pnpm`)

## Install

Create a new app:

```sh
bunx nitro-ui-macos create MyApp
cd MyApp
bun run macos:start   # dev server: press d to build and launch the app, or run `bun run macos` in a second terminal
```

Or add macOS to an existing NitroUI app:

```sh
bun add nitro-ui-macos
bunx nitro-ui-macos init
bun run macos:start   # dev server: press d to build and launch the app, or run `bun run macos` in a second terminal
```

`create` and `init` also install `.agents/skills/nitro-ui-macos/SKILL.md` and add a `## macOS` section to `AGENTS.md` without overwriting existing files or scripts.

## Guides

Shipped in `docs/` inside this package (`node_modules/nitro-ui-macos/docs/`):

- [Getting started](docs/getting-started.md) — create or add the macOS target, run, debug, and build
- [CLI reference](docs/cli.md) — every command and flag
- [Configuration](docs/configuration.md) — `macos/config.json` and the `app.json` fields the target reads
- [macOS-only code](docs/macos-only-code.md) — `Platform.OS`, `Platform.select`, desktop guards, Liquid Glass checks
- [Widgets](docs/widgets.md) — WidgetKit widgets for the desktop and Notification Center, from the same files as on iOS
- [Desktop APIs](docs/desktop-apis/index.md) — windows, menus, menu bar icon, dialogs, clipboard, notifications, shell, app and system, global shortcuts, interactions and drag and drop
- [Native controls](docs/controls/index.md) — AppKit buttons, segmented controls, switches, sliders, pickers, source lists, and window toolbars
- [Native modules on macOS](docs/native-modules.md) — autolinking rules, `nativeModules` overrides, tested libraries, writing macOS modules
- [Building and distributing](docs/building-and-distributing.md) — Release builds, app icons, `Info.plist`, code signing, `.dmg`, notarization
- [Troubleshooting](docs/troubleshooting.md) — error messages and fixes

## Commands

| Command | Summary |
| --- | --- |
| `nitro-ui-macos create <AppName> [--no-install] [--package <spec>]` | Scaffolds a NitroUI app via `create-nitro-ui`, adds `nitro-ui-macos`, and initializes `macos/` and agent docs. |
| `nitro-ui-macos init [--name <Name>] [--bundle-id <id>]` | Creates `macos/`, `.agents/skills/nitro-ui-macos/SKILL.md`, and updates `.gitignore`, `package.json`, and `AGENTS.md`. Never overwrites existing files or scripts. |
| `nitro-ui-macos prepare [--clean]` | Validates versions and `minimumMacOS`, autolinks macOS Nitro modules, generates local bindings, and stages `.nitro/macos/`. |
| `nitro-ui-macos start [--port <port>]` | Verifies the port is free, starts `nitro-ui-bundler` with the macOS platform plugin preloaded, and prints the Debug app's JS logs and output. `d` builds and launches the app, `shift+d` launches the last build. |
| `nitro-ui-macos build [--release] [--arch arm64\|x86_64] [--jobs <n>] [--scratch-path <dir>] [--clean]` | Prepares, bundles JS/assets (and Static Hermes in Release), compiles via `swift build`, stamps SDK version, compiles asset catalogs, and signs the `.app`. |
| `nitro-ui-macos run [--release] [--attach] [--build-only] [--skip-build] [--arch arm64\|x86_64] [--jobs <n>] [--scratch-path <dir>] [--server <url>] [--no-dev-server] [-- <args...>]` | Checks dev server reachability (in Debug unless `--no-dev-server`), builds (unless `--skip-build`), replaces a running instance, launches `macos/build/<config>/<Name>.app`, and returns like `nitro-ui ios` (alias `macos`). `--attach` streams the app's output and JS logs until it quits. |
| `nitro-ui-macos test [file patterns...] [--skip-build] [-t <regex>] [--test-timeout <ms>] [--launch-timeout <ms>] [--reuse-servers]` | Builds the Debug app and runs the app's `*.harness.ts(x)` files inside it with `nitro-ui-harness`, in the background, with the test servers from `app.json`. Exits `1` when a test fails. |
| `nitro-ui-macos package [--arch arm64\|x86_64] [--jobs <n>] [--scratch-path <dir>] [--sign <identity>] [--notarize <keychain-profile>] [--output <path.dmg>] [--no-dmg]` | Builds a Release `.app` and creates a `.dmg` via `hdiutil`, with optional Developer ID signing and notarization. |

Global options: `--root <directory>`, `--verbose`, `--version` / `-v`, `--help` / `-h`. See the [CLI reference](docs/cli.md) for every flag.

## What works

See [`PARITY.md`](PARITY.md) for the member-by-member NitroUI spec matrix (checked automatically against every `.nitro.ts` spec).

- **AppKit renderer**: `View`, `Text`, `Image` (bitmaps, SVGs, WebP, SF Symbols, animated `tintColor`, drop shadows, corner radius), custom fonts, `ScrollView`, `TextInput` (IME marked text, undo, Edit menu, Tab focus ring), `ListView` (virtualized recycling, self-sizing, anchor alignment, animated snapshot mutations, trackpad overscroll pull-to-refresh), `MaskedView`, GPU and inset box shadows, animated gradients/shadows/borders/corners, tap/pan/long-press gestures, `Window.showSplashScreen`/`hideSplashScreen`, `Keyboard.dismiss`, accessibility roles/labels/`AXPress`, and keyboard focus/Tab order
- **Native macOS navigation**: `NavigationSplit`, `NavigationStack` (with `NavigationSharedElement` snapshot zoom transitions, `headerShown`, `headerTintColor`, modal sheet detents/grabber/cornerRadius), `NavigationTabs`, and `NavigationScreen`
- **Liquid Glass**: `nitro-ui-glass` via `NSGlassEffectView` and `NSGlassEffectContainerView` on macOS 26+ (interactive on macOS 27+) with automatic SDK version stamping
- **Widgets**: `nitro-ui-widgets` on the desktop and in Notification Center, from the same files as on iOS (see [Widgets](docs/widgets.md))
- **Core and networking**: `nitro-ui-core` (`Timers`, `AnimationFrameScheduler`, `Logger`, `Performance`, `URL`), `nitro-links` (`Linking`), `nitro-networking` (`fetch` with cookies, `WebSocket`), and `nitro-mmkv`
- **Debug dev tools**: dev server connection, Fast Refresh, full reload (`Cmd+R`), AppKit Dev Menu (`Cmd+D` / terminal `m`), Change Dev Server (`Shift+Cmd+D`), symbolicated error overlay with Open in Editor, loading HUD, launcher window, and `-NitroUIDevServerURL` launch argument
- **Release builds**: Static Hermes framework object, `main.hbc` bytecode with a source map, asset catalogs, app icon, ad-hoc or Developer ID signing, `.dmg` packaging, and notarization, with `NitroUIDev` omitted
- **Platform files**: `.macos.tsx`, `.desktop.tsx` and `.ios.tsx` files replace the plain file (see [macOS-only code](docs/macos-only-code.md#platform-files))
- **Mobile compatibility**: unmodified iOS and Android builds in the same app

## Good to know

- Requires exact pinned NitroUI and `nitro-core` versions (see [`CONTRIBUTING.md`](CONTRIBUTING.md) for upgrading to newer NitroUI releases).
- Native modules lacking `.macOS(...)` or containing unconditional `UIKit`, `MessageUI`, or `CarPlay` imports are skipped unless overridden in `macos/config.json` (see [Native modules on macOS](docs/native-modules.md)).
- Hardware or mobile-only spec members are intentional no-ops or return platform-appropriate values: `Screen.brightness` returns `NaN`, `ViewController.keyboardInset` returns `0` (and `addOnKeyboardInsetChangedListener` never emits), `NavigationSplit.preferredSplitBehavior` is stored without throwing, and Android-only members (`ScrollView.isNestedScrollingEnabled`, `NavigationScreen.onAndroidBackPress`, `NavigationScreen.androidBackTransition`) are no-ops. See [`PARITY.md`](PARITY.md).
- `package --sign` and `--notarize` wrap Apple's `codesign`, `notarytool`, and `stapler` tools and require your own Apple Developer ID Application certificate and `notarytool` keychain profile.
- `build` and `package` compile one architecture (`arm64` or `x86_64`) per invocation.

## License

MIT. See [LICENSE](LICENSE).
