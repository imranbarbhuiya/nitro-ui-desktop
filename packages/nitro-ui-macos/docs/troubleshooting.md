# Troubleshooting

Find the error message you got and the fix for it, from setup and builds to runtime errors from desktop APIs.

Add `--verbose` to `build`, `run`, or `package` to print every tool command the CLI runs and all of its output.

## Setup

### Missing `macos/config.json` or `macos/Package.swift`

```text
Missing <app>/macos/config.json. Run `nitro-ui-macos init` first to add macOS support to this app.
Missing <app>/macos/Package.swift. Run `nitro-ui-macos init` first to create the macOS project.
```

Run `bunx nitro-ui-macos init` from your app root, or pass `--root <dir>` to point the CLI at the app. `init` only creates missing files, so it restores one you deleted without touching the rest.

### Swift or Xcode not found

```text
nitro-ui-macos native builds require macOS with Xcode and Swift 6.4 or newer.
Xcode Command Line Tools (`xcrun`) were not found. ...
Could not locate the macOS SDK via `xcrun --sdk macosx --show-sdk-version`. ...
`swift` was not found in PATH. Install Xcode 27+ with Swift 6.4+.
Found Swift <version>, but NitroUI requires Swift 6.4+ (Xcode 27+). ...
```

Native builds need a Mac with Xcode 27 or newer. Install it, select it, and check the Swift version:

```sh
sudo xcode-select -s /Applications/Xcode.app/Contents/Developer
swift --version
```

### `env: bun: No such file or directory`

The CLI runs with `bun`, even when your app uses npm or pnpm. [Install Bun](https://bun.com/docs/installation) and make sure `bun` is on your `PATH`.

### Unsupported package version or cannot find required package

```text
Unsupported <package> version <installed> (expected <supported>). nitro-ui-macos only supports NitroUI <version> and nitro-core <version>.
Cannot find required package "<package>" from <app>. Run `bun install` and ensure NitroUI <version> is installed.
```

`nitro-ui-macos` supports exactly one NitroUI release. It checks every required NitroUI package, the layout engine from `app.json`, `nitro-core`, and these packages when installed: `nitro-links`, `nitro-mmkv`, `nitro-ui-cli`, `nitro-ui-glass`, `nitro-ui-layout-starlight`, `nitro-ui-layout-yoga`, and `nitro-ui-widgets`.

Compare your app's versions with `dependencies` in `node_modules/nitro-ui-macos/package.json`, set them to match, and install again.

### `nitro-ui-desktop` and the desktop target versions don't match

```text
nitro-ui-desktop <version> needs nitro-ui-macos <version>, but nitro-ui-macos <version> is installed. Install the same version of both, for example `bun add nitro-ui-macos@<version> nitro-ui-desktop@<version>`.
nitro-ui-desktop <version> needs nitro-ui-windows <version>, but nitro-ui-windows <version> is installed. Install the same version of both, for example `bun add nitro-ui-windows@<version> nitro-ui-desktop@<version>`.
```

Install the same version of `nitro-ui-desktop` and each target you use. Then run [`prepare` on each platform](desktop-apis/index.md#install).

### App name rejected by `create`

```text
Cannot create an app named "<name>". Use a name containing only letters and numbers, starting with a letter.
```

The last segment of the path you pass to `create` becomes the app name. Use letters and digits only, such as `FieldNotes`. You can set a display name with spaces later in [`macos/config.json`](configuration.md#name).

### `minimumMacOS` doesn't match `Package.swift`

```text
macos/config.json sets minimumMacOS "14.0", but macos/Package.swift declares macOS "13.0". Update macos/Package.swift to .macOS(.v14) or change minimumMacOS in macos/config.json so they match.
```

Change `platforms` in `macos/Package.swift` to the clause in the message, or change [`minimumMacOS`](configuration.md#minimummacos). If `Package.swift` has no `.macOS(...)` entry at all, `prepare` tells you which clause to add. `minimumMacOS` must be 13.0 or newer.

## Dev server and running

### Port already in use

```text
Port 8081 is already in use. Stop the process using it or pass `--port <port>`.
```

Another dev server, often the iOS one, is using the port. Stop it, or run the macOS dev server on another port and point `run` at it:

```sh
bunx nitro-ui-macos start --port 8082
bunx nitro-ui-macos run --server http://localhost:8082
```

### Port already used by `nitro-ui start`

`macos:start` and upstream `nitro-ui start` both default to port `8081`. Give the macOS dev server its own port, as above, to run both. See [macOS and iOS dev servers](getting-started.md#macos-and-ios-dev-servers).

### Dev server is not running

```text
Dev server is not running at http://localhost:8081. Start the dev server with `nitro-ui-macos start` (`bun run macos:start`), pass `--server <url>` if it runs elsewhere, or pass `--no-dev-server` to use the bundled JS.
```

A Debug `run` checks the dev server before it builds. Do one of these:

- Start it in another terminal with `bun run macos:start`.
- Pass `--server <url>`, or set `NITRO_DEV_SERVER_URL`, when it runs on another port.
- Pass `--no-dev-server` to launch with the JavaScript bundled at build time.

### `The dev server at <url> wasn't started by nitro-ui-macos start`

`run` found a dev server, but not this app's `nitro-ui-macos start`. It is usually upstream `nitro-ui start`, which serves the iOS bundle: in the Mac app, `Platform.OS` is `'ios'`, `isDesktopSupported()` is `false`, and every desktop API throws. Stop it, or keep it and run the macOS server on another port:

```sh
bunx nitro-ui-macos start --port 8082
bunx nitro-ui-macos run --server http://localhost:8082
```

The reverse also happens: an iOS app opened from the `macos:start` terminal with `i` gets the macOS bundle. Open it from `nitro-ui start` instead.

### `console.log` output doesn't appear

`run` launches the app and returns. JavaScript `console` output goes to the macOS unified log, not to the terminal that ran `run`.

- Debug: watch the `bun run macos:start` terminal. It prints the output as `[JS] info ...` lines.
- Release, or without a dev server: run `bunx nitro-ui-macos run --release --attach` to stream it, or open Console.app, turn on Action > Include Info Messages (and Include Debug Messages for `console.debug`), and filter by your bundle ID.

The app's stdout and stderr are in `.nitro/macos/logs/debug.log` or `.nitro/macos/logs/release.log`.

### The app exited right after launch

```text
The app exited right after launch with status 1. Its output is above and in .nitro/macos/logs/debug.log.
```

The app quit within a second of launching. Its stdout and stderr are printed above the message. Run `bunx nitro-ui-macos run --attach` to watch it start, including its JS and native log messages. Errors that system frameworks log only appear in Console.app.

### No build to launch

```text
No build at <path>. Build the app first with `nitro-ui-macos build`.
```

`--skip-build` launches the last build of the same configuration. Build once without it, or pass `--release` only if you built Release.

### Invalid flags

```text
Invalid --port "abc". Expected an integer between 1 and 65535.
Unsupported architecture "arm64e". Use "arm64" or "x86_64".
Invalid --jobs value "0". Expected a positive integer.
Pass either --build-only or --skip-build, not both.
Invalid dev server URL "<url>". Pass an http URL such as --server http://localhost:8081.
build doesn't take --port. Run `nitro-ui-macos --help` for each command's options.
Unexpected argument for build: <value>
Only run takes app arguments after --.
--output names the .dmg, so it can't be used with --no-dmg.
Directory not found: <path>
Unknown command: <name>. Run `nitro-ui-macos --help` for available commands.
Unknown option '--<name>'. To specify a positional argument starting with a '-', place it at the end of the command after '--', as in '-- "--<name>"
```

The last message comes from Node's argument parser for an option no command knows. Check its spelling against the [CLI reference](cli.md); arguments after `--` go to the app, and only `run` takes them.

Each command accepts only its own options; the CLI stops instead of ignoring the rest.

See the [CLI reference](cli.md) for the accepted values.

## Bundling

### `Platform.select` errors

```text
Platform.OS can't be used inside Platform.select. Use the value for each platform instead.
Platform.select calls can't be nested. Use a single Platform.select instead.
```

The macOS bundler transform rejects both patterns. Pass plain values for each platform in a single `Platform.select({ ios, android, macos })` call. See [macOS-only code](macos-only-code.md#rules-the-transform-enforces).

### A `.macos.tsx` file is ignored

Import the file without the suffix: `./Header`, not `./Header.macos`. `nitro-ui start` and `nitro-ui build` make iOS and Android bundles, which ignore `.macos` and `.desktop` files. Use the `nitro-ui-macos` commands. See [macOS-only code](macos-only-code.md#platform-files).

## Native build

### Native module skipped

```text
[nitro-ui-macos] Skipping native module "<package>" (<module>): <reason>.
```

`prepare` prints the reason:

| Reason | Fix |
| --- | --- |
| `no Package.swift found` | The module has no Swift package for Apple platforms. It can't link on macOS. |
| `Package.swift does not declare macOS support. ...` | If the module works on macOS anyway, add it to `nativeModules.include`. |
| `<file> imports UIKit, which macOS doesn't have` | The module uses iOS-only frameworks. Guard its JavaScript with `Platform.OS`, or add it to `nativeModules.include` if the import is unused on macOS. |
| `excluded in macos/config.json` | You listed it in `nativeModules.exclude`. |
| `missing generated Apple autolinking header` | Its Nitrogen output is incomplete. For a local module, run `bunx nitro-ui-macos prepare --clean`. A dependency that ships `nitrogen/generated/hybrid-classes.json` is never regenerated, so reinstall it or ask its maintainer to publish the Apple output. |

If importing a skipped module throws at runtime on macOS, guard it as shown in [macOS-only code](macos-only-code.md#guard-native-modules-that-macos-skips). See [Native modules](native-modules.md) for the detection rules.

### `macOS native build failed`

```text
macOS native build failed. See the Swift compiler diagnostics above. If they are in a native module that doesn't support macOS, add its package to nativeModules.exclude in macos/config.json (linked: <packages>).
```

The errors are printed above the message, and the full compiler output is in `.nitro/macos/logs/build-debug.log` or `build-release.log`. `build` shows warnings only for your app's own sources; the log file has the rest.

When the errors are in a third-party module, add its package name to `nativeModules.exclude` in `macos/config.json` and guard its JavaScript.

### Native module setup errors

```text
Native module <path> must have a unique module name and C++ namespace, distinct from the framework.
Module <name> at <path> has no nitro.json or nitro-macos.json and no pre-generated nitrogen/generated bindings.
<module> resolves nitro-core@<version>. Update its dependency to <version> and run `bun install`.
Cannot find app dependency <package>. Install dependencies before preparing the app.
Package.swift has no platforms list to add macOS to.
```

Module names can't start with `NitroUI` or `NitroModules`, and each module needs its own C++ namespace. Every module must resolve the same `nitro-core` version as `nitro-ui-macos`. A module in `nativeModules.include` whose `Package.swift` declares no macOS platform gets one added to its `platforms` list; a manifest without a `platforms:` list can't be patched, so add `platforms: [.macOS(.v13)]` to it yourself. See [Native modules](native-modules.md#writing-a-macos-implementation).

### `<tool> exited with status <code>`

```text
codesign exited with status 1: codesign --force --deep --sign - <app>
```

A build tool such as `actool`, `codesign`, `vtool`, `strip`, `iconutil`, or `hdiutil` failed. Its full output is printed above the message. Run the command again with `--verbose` to see every command and its output.

### Configured file or icon errors

```text
macos/config.json sets icon to "<path>", but <path> does not exist.
Unsupported icon format "<path>". Provide a .icns, .iconset directory, or .png file.
```

A configured `icon`, `infoPlist`, or `entitlements` path must exist; the build doesn't fall back to the default. Fix the path in `macos/config.json`, or remove the field to use the file in `macos/`. See [App icon](building-and-distributing.md#app-icon).

### Invalid `macos/config.json`

```text
Invalid macos/config.json:
  bundleId: Invalid input: expected string, received undefined
  Unrecognized key: "bundleID"
```

Every command that reads the file lists each problem, prefixed with its field when it belongs to one. Unknown fields are errors, reported without a field prefix, so check the spelling against [Configuration](configuration.md#type). A misspelled required field, as here, also reports the real field as missing.

### Stale build or codegen state

Clear the SwiftPM build directory and run Nitrogen again for local modules:

```sh
bunx nitro-ui-macos build --clean
```

If `.nitro/macos` contains broken links after you moved the project, delete `.nitro/macos` and run `bun run macos:prepare`.

## Distribution

### `--notarize requires --sign`

```text
--notarize requires --sign <Developer ID Application identity>.
```

Apple's notary service rejects ad hoc signatures. Pass your Developer ID identity with `--sign`. See [Code signing and notarization](building-and-distributing.md#code-signing-and-notarization).

### Gatekeeper blocks the app on another Mac

Gatekeeper blocks an app signed ad hoc when it is downloaded to another Mac. Sign with a Developer ID identity and notarize with `package --sign ... --notarize ...`, then check with `spctl -a -vv -t exec <app>`.

## Desktop APIs

### A desktop API reports an unsupported platform

```text
DesktopMenu.setApplicationMenu is not supported on platform 'ios'.
DesktopApp.getActivationPolicy is only supported on macOS (current platform: 'android').
DesktopApp.getActivationPolicy is only supported on macOS (current platform: 'windows').
```

`isDesktopSupported()` returns `true` on both macOS and Windows. Use it for shared desktop calls and native controls. For macOS-only features such as activation policy, use `isMacOS()`. See [Guard `nitro-ui-desktop`](macos-only-code.md#guard-nitro-ui-desktop).

### A view stops receiving pointer or keyboard events on Windows

Windows keeps one [interaction attachment](desktop-apis/interactions.md#outside-react) per view. Calling `attachDesktopInteraction()` again on a view managed by `useDesktopInteraction` detaches the hook's listeners. Keep all the options in the hook, or use one attachment and call `update()` with the full options.

For key events, set `focusable: true` and check `isFocused`. A focused child handles its own keys. A matching window or menu shortcut can also consume a key before it reaches the view.

### Notifications return `'unavailable'` or fail to show

```text
Local notifications require running from a macOS .app bundle with a valid CFBundleIdentifier.
Notification delivery blocked: authorizationStatus=<n>. Grant notification permission first (ad-hoc signed .app bundles require explicit user authorization).
```

On macOS, launch the built `.app` with `run` and check its bundle identifier. Call `requestPermission()` before `show()`. If permission was denied, the user can allow notifications in System Settings > Notifications.

On Windows, launch the app without administrator privileges. `requestPermission()` reads the current setting without prompting. Check Settings > System > Notifications and any policy that disables notifications. If a click fails to launch an installed MSIX, check the [notification activation entries](desktop-apis/notifications.md#windows-activation).

### Global shortcut fails to register

```text
Global shortcut 'Cmd+Shift+K' is already registered.
Failed to register global shortcut 'Cmd+Space' (OSStatus=<n>). The shortcut may be reserved by the system.
Windows reserves F12 for the debugger. Choose another shortcut.
Accelerator 'Cmd+Shift' needs a key besides its modifiers.
Accelerator 'Cmd+K+J' names more than one key.
Unknown key '<key>' in accelerator '<accelerator>'.
Key '+' in 'Cmd++' has no fixed key and cannot be a global shortcut.
```

Include exactly one key from the [supported keys](desktop-apis/shortcuts.md#accelerators). `isRegistered()` checks only your app's registrations. Choose another combination if the system or another app already uses it. Menu shortcuts use the same parser, so an unknown key in a menu item's `shortcut` makes the menu call throw.

### Tray and menu bar icon errors

```text
Failed to load tray icon image from '<path>'.
No system symbol named '<name>' found for tray icon.
DesktopTray SF Symbols are available only on macOS. Use an image or file on Windows.
DesktopTray.title is available only on macOS. Use tooltip on Windows.
```

On macOS, use an absolute path to an image file or an SF Symbol name that exists on the oldest macOS version you support. On Windows, try a PNG or ICO next to the executable and pass its filename. Use `tooltip` for text. See [Icons and titles](desktop-apis/tray.md#icons-and-titles) for file location rules.

### Path errors from `DesktopShell`

```text
Path does not exist: '<path>'.
DesktopShell.openUrl needs an absolute URL with a scheme, such as 'https://example.com' (got '<url>').
DesktopShell.openUrl does not open file: URLs. Use DesktopShell.openPath for local files.
```

`openPath`, `revealInFileManager` and `moveToTrash` need an existing absolute path. On Windows, use a local drive path such as `C:\Documents\notes.txt`. Network drives and UNC paths are unsupported. `openUrl` needs a URL with a scheme, such as `https://`, and doesn't open `file:` URLs. `openUrl`, `openPath` and `moveToTrash` reject their promise. `revealInFileManager` throws. See [Shell](desktop-apis/shell.md).

### `'<name>' is a system pasteboard and cannot be released`

`DesktopClipboard.release()` only releases named pasteboards on macOS. Don't call it on the system clipboard. Windows supports only the system clipboard. See [Clipboard](desktop-apis/clipboard.md).

### Liquid Glass renders as a plain view

`LiquidGlassView` and `LiquidGlassContainerView` need macOS 26 or newer. On macOS 13 to 15 they render as plain views and `isLiquidGlassSupported` is `false`. On macOS 26, also check that `UIDesignRequiresCompatibility` isn't `true` in `macos/Info.plist`. Interactive glass needs macOS 27 or newer. See [Check for Liquid Glass](macos-only-code.md#check-for-liquid-glass).
