---
name: nitro-ui-macos
description: Add, configure, run, build, package, or debug macOS support in a NitroUI app, write macOS-only code, autolink macOS native modules, or use nitro-ui-desktop APIs and native controls.
---

# NitroUI on macOS

Use this skill when working on the macOS target of a NitroUI app (`nitro-ui-macos` and `nitro-ui-desktop`).

## Shipped guides

Read the relevant guide in `node_modules/nitro-ui-macos/docs/` before making changes:

- `node_modules/nitro-ui-macos/docs/getting-started.md` — create or add the macOS target, run, debug, and build
- `node_modules/nitro-ui-macos/docs/cli.md` — every CLI command and flag, with defaults
- `node_modules/nitro-ui-macos/docs/configuration.md` — `macos/config.json` fields, defaults, and validation
- `node_modules/nitro-ui-macos/docs/macos-only-code.md` — `Platform`, conditional code, cross-platform import safety, Liquid Glass checks
- `node_modules/nitro-ui-macos/docs/widgets.md` — WidgetKit widgets from `widgets/*.widget.tsx`, their sizes, data and links
- `node_modules/nitro-ui-macos/docs/desktop-apis/index.md` — overview of `nitro-ui-desktop`, with one page per API in `docs/desktop-apis/` (windows, menus, tray, dialogs, clipboard, notifications, shell, app, shortcuts, interactions)
- `node_modules/nitro-ui-macos/docs/controls/index.md` — native controls (AppKit on macOS, WinUI 3 on Windows), with one page per control in `docs/controls/` and its exact props
- `node_modules/nitro-ui-macos/docs/native-modules.md` — autolinking rules, overrides, tested libraries, writing macOS modules
- `node_modules/nitro-ui-macos/docs/building-and-distributing.md` — Release builds, icons, `Info.plist`, signing, `.dmg`, notarization
- `node_modules/nitro-ui-macos/docs/troubleshooting.md` — error messages and fixes
- `node_modules/nitro-ui-macos/PARITY.md` — member-by-member NitroUI spec parity matrix

If `node_modules` is not hoisted (for example in a workspace or pnpm project), locate the installed package from the app root:

```sh
bun -e 'console.log(require.resolve("nitro-ui-macos/package.json"))'
```

Read `docs/` and `PARITY.md` next to that `package.json`.

## Project layout and ownership

- `macos/` is permanent and owned by the app (`config.json`, `Package.swift`, `Sources/<Product>/main.swift`, `Info.plist`, `Entitlements.plist`, `AppIcon.icns`).
- `.nitro/macos/` is disposable staged native packages, codegen hashes, and build output. Never edit files under `.nitro/`.
- Never modify upstream packages in `node_modules`.
- Keep `minimumMacOS` in `macos/config.json` (13.0 or newer) matching `platforms: [.macOS(...)]` in `macos/Package.swift`. `build` syncs `CFBundleName`, `CFBundleDisplayName`, `CFBundleExecutable`, `CFBundleIdentifier`, `CFBundleShortVersionString`, `CFBundleVersion`, `LSMinimumSystemVersion`, and `CFBundleIconFile` from `macos/config.json` into the built `Contents/Info.plist`.

## Common commands

- Create a new app: `bunx nitro-ui-macos create MyApp`
- Add macOS to an existing app: `bun add nitro-ui-macos && bunx nitro-ui-macos init` (never overwrites existing files or scripts)
- Add desktop APIs and native controls: `bun add nitro-ui-desktop@<installed nitro-ui-macos version> && bun run macos:prepare` (`prepare` rejects a mismatched pair)
- Stage native overlays and run local module codegen: `bun run macos:prepare` (pass `--clean` to clear `.nitro/macos/build` and force codegen)
- Start dev server: `bun run macos:start` (default port `8081`; override with `--port <port>` or `NITRO_DEV_SERVER_URL`). Leave it running; it reads single keys from its terminal, including `d` (build and launch the Debug app) and `shift+d` (launch the last build).
- `macos:start` and `nitro-ui start` both default to `8081` but serve different platforms' bundles. To run iOS and macOS at once, give the macOS server its own port (`bunx nitro-ui-macos start --port 8082`, then `bunx nitro-ui-macos run --server http://localhost:8082`). If `run` warns that the dev server wasn't started by `nitro-ui-macos start`, the Mac app is about to load the iOS bundle.
- Build and launch Debug app: press `d` in the `macos:start` terminal, or run `bun run macos` from another shell when you can't type into that terminal (supports `--server <url>`, `--no-dev-server`, `--skip-build`, `--build-only`, `--attach`, `--arch arm64|x86_64`, `--jobs <n>`, `--scratch-path <dir>`, and `-- <app args...>`). It launches the app and returns, like `nitro-ui ios`; a second run replaces the running app.
- Read logs: JS `console` output and the app's own native log messages print in the `macos:start` terminal for Debug builds. For Release, scripts, or checks that need the app's exit code, use `bunx nitro-ui-macos run --release --attach`, which streams stdout, stderr, and JS logs until the app quits and exits with its code (Ctrl+C and `SIGTERM` go to the app). stdout and stderr are also in `.nitro/macos/logs/<debug|release>.log`.
- Run in-app tests: `bunx nitro-ui-macos test [file patterns...]` builds the Debug app and runs the app's `*.harness.ts(x)` files (written with `nitro-ui-harness`, installed at the supported NitroUI version) inside it, in the background, and exits `1` on a failure. It needs no dev server. Supports `--skip-build`, `-t <regex>`, `--test-timeout <ms>`, `--launch-timeout <ms>`, and `--reuse-servers`; test servers come from `harness.servers` in `app.json`. The app's stdout and stderr go to `.nitro/macos/logs/test.log`.
- Build Debug or Release `.app`: `bun run macos:build` or `bunx nitro-ui-macos build --release` (add `--verbose` to see every tool command and its full output)
- Package `.dmg` (and optional Developer ID signing/notarization): `bun run macos:package` (supports `--sign <identity>`, `--notarize <keychain-profile>`, `--output <path.dmg>`, `--no-dmg`)

Debug shortcuts inside the running app: `Cmd+R` reloads JS, `Cmd+D` (or `m` in the dev server terminal) toggles the Dev Menu, and `Shift+Cmd+D` switches dev server URL. Pass `-NitroUIDevServerURL <url>` when launching the Debug binary directly. Release builds omit `NitroUIDev` entirely.

## macOS-only code patterns

- For a larger difference, add a platform file: a macOS bundle takes `Header.macos.tsx`, then `Header.desktop.tsx`, then `Header.ios.tsx`, then `Header.tsx`. Import `./Header`, and keep a file that iOS and Android bundles can use.
- Import `Platform` from `nitro-ui-macos` (not `nitro-ui-core`) when checking `'macos'` so TypeScript accepts `'macos'`. On macOS, `Platform.select` falls back to `ios` if `macos` is omitted. On iOS and Android it delegates to `nitro-ui-core`.
- Do not put `Platform.OS` inside `Platform.select(...)` and do not nest `Platform.select(...)` calls; the `inlinePlatform` plugin rejects both at bundle time.
- Importing `nitro-ui-desktop` is safe on iOS and Android. Guard shared desktop calls and native controls with `isDesktopSupported()`, which is true on macOS and Windows, and macOS-only calls with `isMacOS()`.
- Guard JS imports/calls to native modules that `prepare` skips on macOS using `Platform.OS`.
- Check `isLiquidGlassSupported` from `nitro-ui-glass` before assuming Liquid Glass rendering (macOS 26+, interactive on macOS 27+).
- `widgets/*.widget.tsx` files (`nitro-ui-widgets`) become a WidgetKit extension in the `.app`; no Xcode target is needed. Call `Widgets.setData` in the app and `Widgets.getData` in the widget. Rebuild with `bun run macos` after changing a widget. Set `appGroup` in `macos/config.json` only for a sandboxed app.

## Key requirements and limitations

- Host toolchain requires macOS, Xcode 27+ (Swift 6.4+), and Bun on `PATH`.
- `nitro-ui-macos` enforces exact versions of upstream NitroUI packages and `nitro-core` (see `dependencies` in `node_modules/nitro-ui-macos/package.json`).
- Native modules are skipped if `Package.swift` lacks `.macOS(...)` or if Swift/Objective-C sources import `UIKit`, `MessageUI`, or `CarPlay` outside `#if`. Override per package with `nativeModules.include` / `nativeModules.exclude` in `macos/config.json`.
- For macOS-only npm modules that upstream `nitro-ui prepare` should ignore on mobile, ship `nitro-macos.json` instead of `nitro.json`.
- Intentional no-ops/differences on macOS: `Screen.brightness` returns `NaN`, `ViewController.keyboardInset` returns `0` (and its listener never emits), `NavigationSplit.preferredSplitBehavior` is stored as a no-op, and Android-only hooks are no-ops.
- `DesktopNotifications` requires launching a bundled `.app` with `CFBundleIdentifier` and user authorization.
- `DesktopShortcuts` uses Carbon hotkeys (no Accessibility permission needed), requires a non-modifier key, and cannot override system-reserved shortcuts.
- First build compiles Hermes and takes several minutes; later builds are incremental.
