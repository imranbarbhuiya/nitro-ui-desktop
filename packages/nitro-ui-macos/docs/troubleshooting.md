# Troubleshooting

## `Missing .../macos/config.json` or `Missing .../macos/Package.swift`

Run `nitro-ui-macos init` from your NitroUI app root (or pass `--root <dir>`) before running `prepare`, `build`, or `run`.

## `Found Swift <version>, but NitroUI requires Swift 6.4+ (Xcode 27+)`

Install Xcode 27 or newer, select it, and verify:

```sh
sudo xcode-select -s /Applications/Xcode.app/Contents/Developer
swift --version
```

The same command fixes `Xcode Command Line Tools (xcrun) were not found` and `Could not locate the macOS SDK`.

## `nitro-ui-macos requires Bun`

Even when your project uses `npm` or `pnpm`, the `nitro-ui-macos` CLI wrapper runs through `bun`. Install Bun from https://bun.com/docs/installation and make sure `bun` is on `PATH`.

## `Unsupported <package> version ...` or `Cannot find required package`

`nitro-ui-macos` checks exact versions of required NitroUI packages, optional installed NitroUI packages (`nitro-mmkv`, `nitro-ui-cli`, `nitro-ui-glass`, `nitro-ui-layout-starlight`, `nitro-ui-layout-yoga`), and `nitro-core`.

Compare the versions installed in your app against `dependencies` in `node_modules/nitro-ui-macos/package.json`, align them, and run `bun install` (or your package manager's install command).

## `minimumMacOS` mismatch

```text
macos/config.json sets minimumMacOS "14.0", but macos/Package.swift declares macOS "13.0".
```

Update `platforms: [.macOS(...)]` in `macos/Package.swift` to match `minimumMacOS` in `macos/config.json` (or vice versa). `minimumMacOS` must be `13.0` or newer.

## `Port <port> is already in use`

Stop the process using port `8081` (or the requested port), or run on another port:

```sh
bunx nitro-ui-macos start --port 8082
bunx nitro-ui-macos run --server http://localhost:8082
```

## `Dev server is not running at <url>`

In Debug mode, `nitro-ui-macos run` probes `/client.js` before building and launching. Either:

- Start the dev server in another terminal with `bun run macos:start`
- Pass `--server <url>` (or set `NITRO_DEV_SERVER_URL`) if the server runs on a non-default port
- Pass `--no-dev-server` to launch with the bundled Debug JS

## `The dev server at <url> wasn't started by nitro-ui-macos start`

`run` found a dev server, but not this app's `nitro-ui-macos start`. It is usually upstream `nitro-ui start`, which serves the iOS bundle: in the Mac app, `Platform.OS` is `'ios'`, `isDesktopSupported()` is `false`, and every desktop API throws. Stop it, or keep it and run the macOS server on another port:

```sh
bunx nitro-ui-macos start --port 8082
bunx nitro-ui-macos run --server http://localhost:8082
```

The reverse also happens: an iOS or Android app opened from the `macos:start` terminal with `i` or `a` gets the macOS bundle. Open them from `nitro-ui start` instead.

## `console.log` output doesn't appear

`run` launches the app and returns, like `nitro-ui ios`. JavaScript `console` output goes to the macOS unified log, not to the app's stdout:

- Debug: watch the `bun run macos:start` terminal, which prints it as `[JS] info ...` lines.
- Release, or without a dev server: pass `--attach` (`bunx nitro-ui-macos run --release --attach`) to stream it in the `run` terminal, or open Console.app and filter by the app's bundle ID.

The app's stdout and stderr are in `.nitro/macos/logs/debug.log` or `.nitro/macos/logs/release.log`.

## `The app exited right after launch`

The app quit within a second of launching. `run` prints what it wrote to stdout and stderr above the message. Run `bunx nitro-ui-macos run --attach` to watch it start, including its JS and native log messages. Errors that system frameworks log are only in Console.app.

## `<tool> exited with status <code>`

A build tool failed (for example `actool`, `codesign`, `vtool`, `strip`, or `hdiutil`). Its full output is printed above the message. Run the same command with `--verbose` to see every command the CLI runs and all of its output.

## Native module skipped or fails to compile

`prepare` prints a warning when it skips a native module (missing `Package.swift`, no `.macOS(...)` in `platforms`, or an unconditional import of `UIKit`, `MessageUI`, or `CarPlay`).

- `build` shows warnings only for your app's own sources. The full compiler output, including warnings in packages, is in `.nitro/macos/logs/build-debug.log` or `build-release.log`.
- If a linked third-party module fails to compile during `swift build`, add its package name to `nativeModules.exclude` in `macos/config.json`.
- If a module actually works on macOS despite omitting `.macOS(...)`, add its package name to `nativeModules.include` in `macos/config.json`.
- If importing a skipped module throws at runtime on macOS, guard the import/call with `Platform.OS`.

See [Native modules on macOS](native-modules.md) for details.

## `Platform.OS can't be used inside Platform.select` / `Platform.select calls can't be nested`

The `inlinePlatform` bundler transform rejects both patterns. Pass plain per-platform values inside a single `Platform.select({ ios, android, macos })` call.

## `--notarize requires --sign`

`nitro-ui-macos package --notarize <profile>` requires `--sign "Developer ID Application: ..."` because Apple's notarization service rejects unsigned or ad-hoc signed binaries.

## Local notifications return `'unavailable'` or reject

`DesktopNotifications` uses `UNUserNotificationCenter`, which only works inside a `.app` bundle with a non-empty `CFBundleIdentifier` (not a bare executable outside `.app`). Make sure you launch the built `.app` bundle and request permission with `DesktopNotifications.requestPermission()` before calling `DesktopNotifications.show()`.

## Global shortcut fails to register

`DesktopShortcuts.register` uses Carbon `RegisterEventHotKey`:

- Modifier-only shortcuts are not supported; include a non-modifier key (e.g. `CmdOrCtrl+Shift+K`).
- Duplicate registrations throw; check `DesktopShortcuts.isRegistered(accelerator)` or unregister first.
- Shortcuts reserved by macOS fail with an `OSStatus` error; choose a different key combination.

## Liquid Glass renders as a plain view

`LiquidGlassView` and `LiquidGlassContainerView` require macOS 26 or newer. On macOS 13–15 they fall back to plain views and `isLiquidGlassSupported` is `false`. On macOS 26, also confirm `UIDesignRequiresCompatibility` is not set to `true` in `macos/Info.plist`. Interactive glass (`interactive={true}`) requires macOS 27 or newer.

## Stale build or codegen state

Run a clean prepare or build to clear `.nitro/macos/build` and re-run Nitrogen codegen for local modules:

```sh
bunx nitro-ui-macos build --clean
```

If `.nitro/macos` has broken symlinks after moving the project directory, delete `.nitro/macos` and re-run `bun run macos:prepare`.
