# Configuration

Reference for `macos/config.json` and the `app.json` fields the macOS target reads.

`macos/config.json` describes your macOS app: its name, bundle identifier, version, deployment target, and files. [`init`](cli.md#init) creates it, and every command that builds or runs the app reads it. It accepts JSON or JSONC, so comments and trailing commas are allowed.

```jsonc
{
  "name": "Field Notes",
  "product": "FieldNotes",
  "bundleId": "com.example.fieldnotes",
  "version": "1.2.0",
  "buildNumber": "42",
  "minimumMacOS": "14.0",
  "icon": "macos/AppIcon.icns",
  // Link a module that doesn't declare macOS support, and skip another.
  "nativeModules": {
    "include": ["nitro-sqlite"],
    "exclude": ["some-ios-only-module"]
  }
}
```

## Type

This is the shape the CLI validates. Unknown fields are errors, so a misspelled field is caught instead of ignored. `$schema` is allowed for editors and ignored.

```ts
type MacOSConfig = {
  $schema?: string
  name: string
  bundleId: string
  product?: string
  version?: string // default '1.0.0'
  buildNumber?: string // default '1'
  minimumMacOS?: string // default '13.0'
  nativeModules?: {
    include?: string[] // default []
    exclude?: string[] // default []
  }
  entry?: string
  icon?: string
  infoPlist?: string
  entitlements?: string
  appGroup?: string
}
```

## Fields

### `name`

Required. The display name of the app and the name of the `.app` bundle. `build` writes it to `CFBundleName` and `CFBundleDisplayName`.

It can't be empty or only whitespace, can't start with `.`, and can't contain `/` or control characters. Spaces and other characters are allowed.

### `bundleId`

Required. The reverse-DNS bundle identifier, written to `CFBundleIdentifier`. It needs at least two dot-separated parts made of letters, digits, and `-`, such as `com.example.fieldnotes`.

Notifications, launch at login, and the unified log all use the bundle identifier, so set a real one before you ship.

### `product`

The SwiftPM executable product and target name, also used as `CFBundleExecutable`. It must start with a letter and contain only letters, digits, and `_`.

Defaults to `name` with every other character removed. When what's left starts with a digit or `_`, it gets an `App` prefix, and when nothing is left it is `NitroMacOSApp`. If `macos/Package.swift` and `macos/Sources/<Product>/` already exist, change all three together.

### `version`

The marketing version, written to `CFBundleShortVersionString`. Defaults to `"1.0.0"`. [`package`](cli.md#package) also uses it in the default `.dmg` file name.

### `buildNumber`

The build number, written to `CFBundleVersion`. Defaults to `"1"`.

### `minimumMacOS`

The deployment target, written to `LSMinimumSystemVersion`. Defaults to `"13.0"`. It must look like `"14.0"` or `"14.2.1"` and be 13.0 or newer.

It must also match the `.macOS(...)` entry in `platforms` in `macos/Package.swift`. `prepare` stops with an error that names the clause to use when they differ:

```swift
// macos/Package.swift
platforms: [.macOS(.v14)],
```

`.v13`, `.v14`, `.v15`, and `.v26` are named versions. For any other version, use a string such as `.macOS("14.2")`.

### `nativeModules`

Override native module autolinking by npm package name.

- `include` links a module even when its `Package.swift` doesn't declare macOS or its sources import `UIKit`, `MessageUI`, or `CarPlay`.
- `exclude` skips a module even when it passes detection.

See [Native modules](native-modules.md#overriding-autolinking).

### `entry`

The JavaScript or TypeScript entry file, relative to the app root. Defaults to `entry` in `app.json`, then `src/index.tsx`. Set it when the macOS app should start from a different file than iOS and Android.

### `icon`

The app icon, relative to the app root: an `.icns` file, an `.iconset` directory, or a `.png`. When it isn't set, `build` uses `macos/AppIcon.icns` if that file exists. When it is set and the file is missing, the build stops instead of building without an icon. See [App icon](building-and-distributing.md#app-icon).

### `infoPlist`

The `Info.plist` template, relative to the app root. When it isn't set, `build` uses `macos/Info.plist` if that file exists, and writes a minimal `Info.plist` otherwise. When it is set and the file is missing, the build stops. See [`Info.plist` and entitlements](building-and-distributing.md#infoplist-and-entitlements).

### `entitlements`

The entitlements file used when signing, relative to the app root. When it isn't set, `build` uses `macos/Entitlements.plist` if that file exists. When it is set and the file is missing, the build stops, so a mistyped path can't ship an app without its entitlements.

### `appGroup`

The App Group the app shares with its [widgets](macos-only-code.md#widgets), starting with your Team ID, such as `TEAMID1234.com.example.fieldnotes`. Only a sandboxed app needs one. `package --sign` adds it to the entitlements of the app and the widget extension. Builds without `--sign` don't use it, because macOS opens a group only to apps signed by its team; they share a folder in Application Support instead.

## `app.json`

The macOS target reads these fields from the `app.json` that NitroUI apps already have. All of them are optional.

| Field | Default | Used for |
| --- | --- | --- |
| `name` | None | The app name `init` uses when you don't pass `--name`. |
| `entry` | `"src/index.tsx"` | The entry file, unless `entry` is set in `macos/config.json`. |
| `layoutEngine` | `"nitro-ui-layout-starlight"` | The layout engine package. The CLI checks its version along with the other NitroUI packages. |
| `reactCompiler` | `true` | Whether the bundler runs the React Compiler. |
| `bundler.plugins` | `[]` | Module paths or package names, each optionally as `[specifier, options]`. Each module default-exports a function that returns Rolldown plugins, which the bundler runs in every build, before NitroUI's own. `start` and `build` pass them to the macOS bundle too. A plugin's context reports `platform` as `'ios'`, because the macOS bundle is an iOS bundle that the macOS transform rewrites later. |
| `widgets` | `"widgets"` | The directory with the app's `*.widget.tsx` files. See [Widgets](macos-only-code.md#widgets). |
| `scheme` | None | The URL scheme that opens the app, such as `"myapp"`. `build` registers it unless your `Info.plist` has `CFBundleURLTypes`. |
| `modules` | `["Modules/*"]` | Globs for local native modules. See [Native modules](native-modules.md). |
| `ios.project` | `"ios/NitroUI.xcodeproj"` | Passed to the dev server, which expects it. |
| `ios.scheme` | `"NitroUI"` | Passed to the dev server, which expects it. |

## Validation errors

Every command that reads `macos/config.json` validates the whole file. A problem stops the command and lists every problem, prefixed with its field when it belongs to one:

```text
Invalid macos/config.json:
  bundleId: bundleId must be a reverse-DNS identifier (e.g. com.example.myapp)
  minimumMacOS: minimumMacOS must be 13.0 or newer
```

The field messages are:

```text
name must not be empty or whitespace-only
name must not start with "."
name must not contain "/" (macOS app bundle names cannot contain path separators)
name must not contain control characters
product must be a valid Swift identifier
bundleId must be a reverse-DNS identifier (e.g. com.example.myapp)
minimumMacOS must be a version like "13.0"
minimumMacOS must be 13.0 or newer
appGroup must be an App Group identifier (e.g. TEAMID.com.example.myapp)
```

A malformed `minimumMacOS`, such as `"13"`, gets both `minimumMacOS` messages. An unknown field, such as a misspelled `bundleID`, is reported without a field prefix as `  Unrecognized key: "bundleID"`. `app.json` is checked the same way, but it may contain other fields. A file that isn't valid JSON or JSONC stops with `Could not parse <path>: <reason>`.

A configured `icon`, `infoPlist`, or `entitlements` file that doesn't exist stops the build with:

```text
macos/config.json sets entitlements to "macos/App.entitlements", but macos/App.entitlements does not exist.
```

A missing file stops the command with:

```text
Missing <app>/macos/config.json. Run `nitro-ui-macos init` first to add macOS support to this app.
```
