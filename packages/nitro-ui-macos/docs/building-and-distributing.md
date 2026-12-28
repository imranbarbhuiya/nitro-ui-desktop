# Building and distributing

Build a Release app, set its icon and `Info.plist`, and ship it as a signed, notarized `.dmg`.

## Release builds

Build the Release configuration:

```sh
bunx nitro-ui-macos build --release
```

The app is written to `macos/build/release/<Name>.app`. A Release build differs from a Debug build in four ways:

- It leaves out NitroUI's dev tools (`NitroUIDev`) completely.
- It compiles your JavaScript to Hermes bytecode (`main.hbc`) and links a Static Hermes framework object, compiled with `clang -O3` and linked with `-dead_strip`. That object is rebuilt only when its source or flags change.
- It strips the executable inside the `.app` with `strip -rSTx`. The unstripped executable stays in the SwiftPM build directory for symbolicating crash reports.
- It loads its JavaScript from the app bundle, never from a dev server.

### Release source maps

A Release build also writes a source map for the app's Hermes bytecode to `.nitro/macos/bundle/release/main.hbc.map`, outside the `.app`. It maps bytecode offsets to your original sources, includes their contents and Hermes function offsets, and is replaced by each Release build. Code in the Static Hermes framework object is native code: symbolicate it with the unstripped executable instead.

Keep the map with the `main.hbc` and the executable from the same build, and upload it to your crash reporting service as the source map for that bytecode. It contains your source code, so don't ship it inside the app.

To run it, pass `--release` to `run`. Add `--attach` to stream its logs and wait for it to quit:

```sh
bunx nitro-ui-macos run --release --attach
```

## What a build does

Both configurations run the same steps:

1. Check for macOS, `xcrun`, the macOS SDK, and Swift 6.4 or newer.
2. Run [`prepare`](cli.md#prepare).
3. Bundle the JavaScript and collect imported images into an asset catalog.
4. Run `swift build` for your app's product.
5. Copy the executable into `Contents/MacOS/` and stamp it with the macOS SDK version using `xcrun vtool`. macOS 26 and newer use that version to decide whether the app gets the current appearance, including Liquid Glass.
6. Install the [app icon](#app-icon), write [`Info.plist`](#infoplist-and-entitlements), and compile the asset catalog with `xcrun actool` when it contains images.
7. For an app with [widgets](macos-only-code.md#widgets), compile and sign the widget extension in `Contents/PlugIns/`.
8. Sign the bundle. `build` signs ad hoc; [`package --sign`](#code-signing-and-notarization) signs with your identity.

Each build replaces the previous `.app` at the same path.

### Architecture, parallel jobs, and build cache

| Option | Default | What it does |
| --- | --- | --- |
| `--arch arm64` or `--arch x86_64` | The host architecture | The architecture to build. |
| `--jobs <n>`, `-j <n>` | SwiftPM's default | Maximum parallel compile jobs. Lower it to keep the Mac responsive. |
| `--scratch-path <dir>` | `.nitro/macos/build` | SwiftPM build directory, relative to the app root. |
| `--clean` | Off | Delete `.nitro/macos/build/` and run Nitrogen again for local modules. With `--scratch-path`, that directory is deleted too, but only when it is a SwiftPM build directory. |

`build`, `run`, and `package` all accept `--arch`, `--jobs`, and `--scratch-path`. Only `build` and `prepare` accept `--clean`.

`--clean` refuses to delete a `--scratch-path` that isn't a SwiftPM build directory, or that contains the app, and stops with `Not cleaning <dir>: it isn't a SwiftPM build directory. Delete it yourself or pass another --scratch-path.`

### Universal binaries

The CLI builds one architecture at a time. To ship a universal app:

1. Build `--arch arm64`, copy the `.app` somewhere safe, then build `--arch x86_64`.
2. Combine the two `Contents/MacOS/<Product>` executables with `lipo -create`.
3. Sign and notarize the combined `.app` (and `.dmg`) yourself, as in [Signing by hand](#signing-by-hand).

## App icon

Set `icon` in `macos/config.json` to a path relative to the app root. When it isn't set, `build` uses `macos/AppIcon.icns` if that file exists, and the app has no custom icon otherwise.

| Format | What `build` does |
| --- | --- |
| `.icns` | Copies it to `Contents/Resources/AppIcon.icns`. |
| `.iconset` directory | Compiles it with `iconutil -c icns`. |
| `.png` | Resizes it with `sips` to every size from 16×16 to 1024×1024, then compiles the set with `iconutil`. Start from a square 1024×1024 image. |

Any other format fails the build with `Unsupported icon format "<path>". Provide a .icns, .iconset directory, or .png file.` A configured path that doesn't exist fails with `macos/config.json sets icon to "<path>", but <path> does not exist.` A `.png` icon is converted once and reused until the `.png` changes.

## `Info.plist` and entitlements

Every build copies `macos/Info.plist`, or the file set in [`infoPlist`](configuration.md#infoplist), to `Contents/Info.plist`. Without either, it writes a minimal `Info.plist`. It then replaces these keys with values from `macos/config.json`:

| Key | From |
| --- | --- |
| `CFBundleName`, `CFBundleDisplayName` | `name` |
| `CFBundleExecutable` | `product` |
| `CFBundleIdentifier` | `bundleId` |
| `CFBundleShortVersionString` | `version` |
| `CFBundleVersion` | `buildNumber` |
| `LSMinimumSystemVersion` | `minimumMacOS` |
| `CFBundleIconFile` | `"AppIcon"`, when an icon was installed |

The widget extension's `CFBundleVersion` is also `buildNumber` in a build signed with `--sign`. Other builds append a number that changes with the widgets' metadata, because macOS reads the widget list again only for a new version.

Change these values in `macos/config.json`, not in `Info.plist`; a build overwrites them. For one URL scheme, set [`scheme`](configuration.md#appjson) in `app.json`. Add every other key, such as document types and usage descriptions, directly to `macos/Info.plist`. For example, these entries let the app receive `myapp://` links with [`DesktopApp.onOpenUrl`](desktop-apis/app.md#files-and-urls-opened-with-the-app):

```xml
<key>CFBundleURLTypes</key>
<array>
  <dict>
    <key>CFBundleURLName</key>
    <string>com.example.fieldnotes</string>
    <key>CFBundleURLSchemes</key>
    <array>
      <string>myapp</string>
    </array>
  </dict>
</array>
```

Debug builds also get what the dev tools need to reach a dev server, keeping any value your `Info.plist` already sets:

- `NSAppTransportSecurity` → `NSAllowsLocalNetworking` set to `YES`, for plain HTTP to `localhost` and the local network. This one is always set, even when your `Info.plist` sets it to `NO`
- `_nitroui._tcp` in `NSBonjourServices`, to find dev servers on the network
- an `NSLocalNetworkUsageDescription`

Release builds don't connect to a dev server and get none of these. Add them to `macos/Info.plist` yourself if the app itself talks to local network services.

When `macos/Entitlements.plist`, or the file set in [`entitlements`](configuration.md#entitlements), exists, `codesign` embeds it. The file `init` creates grants only `com.apple.security.network.client`. Add entitlements such as the App Sandbox there.

When `macos/config.json` sets `infoPlist`, `entitlements`, or `icon`, that file must exist. The build stops with `macos/config.json sets <field> to "<path>", but <path> does not exist.` instead of falling back to the default, so a mistyped path can't ship an app without its entitlements.

## Packaging a `.dmg`

`package` builds a Release app and creates a compressed (`UDZO`) disk image that contains the app and a link to `/Applications`:

```sh
bun run macos:package
```

The image is written to `macos/build/release/<Name>-<version>.dmg`.

| Option | What it does |
| --- | --- |
| `--output <path.dmg>` | Write the image to this path, relative to the app root. |
| `--no-dmg` | Skip the image and produce only the signed `.app`. Can't be combined with `--output`. |
| `--arch`, `--jobs`, `--scratch-path` | Passed to the Release build. |

## Code signing and notarization

> [!IMPORTANT]
> Without `--sign`, `package` signs the app ad hoc. That runs on your Mac, but Gatekeeper blocks it on other Macs.

To distribute the app, you need a Developer ID Application certificate in your keychain and a `notarytool` keychain profile.

### 1. Store notarization credentials

Do this once per Mac. Use an app-specific password for your Apple ID.

```sh
xcrun notarytool store-credentials "my-notary-profile" \
  --apple-id "you@example.com" \
  --team-id "TEAMID1234" \
  --password "app-specific-password"
```

Find the exact name of your signing identity:

```sh
security find-identity -v -p codesigning
```

### 2. Sign and notarize with `package`

```sh
bunx nitro-ui-macos package \
  --sign "Developer ID Application: Your Name (TEAMID1234)" \
  --notarize "my-notary-profile"
```

With `--sign` and `--notarize`, `package` runs four steps, first on the app and then on the disk image:

| Step | Runs |
| --- | --- |
| 1. Sign the app | `codesign --force --deep --options runtime --timestamp --sign <identity>` on the app, with `--entitlements` when an entitlements file exists. An app with widgets has its extension signed first, and then no `--deep` |
| | `codesign --verify --deep --strict` |
| 2. Notarize the app | `ditto -c -k --keepParent` to zip the signed app |
| | `xcrun notarytool submit <zip> --keychain-profile <profile> --wait` |
| | `xcrun stapler staple` on the `.app` |
| 3. Make and sign the image | `hdiutil create` to make the `.dmg` from the stapled app |
| | `codesign --force --timestamp --sign <identity>` on the `.dmg` |
| 4. Notarize the image | `xcrun notarytool submit <dmg> --keychain-profile <profile> --wait` |
| | `xcrun stapler staple` on the `.dmg` |

The app carries its own ticket, so Gatekeeper accepts it offline even after users copy it out of the disk image. With `--no-dmg`, `package` stops after step 2.

Two flag combinations stop before building:

| Flags | Message |
| --- | --- |
| `--output` together with `--no-dmg` | `--output names the .dmg, so it can't be used with --no-dmg.` |
| `--notarize` without `--sign` | `--notarize requires --sign <Developer ID Application identity>.` |

### Check the result

```sh
spctl -a -vv -t exec "macos/build/release/Field Notes.app"
xcrun stapler validate "macos/build/release/Field Notes-1.2.0.dmg"
```

If notarization fails, read the log for the submission ID that `notarytool` printed:

```sh
xcrun notarytool log <submission-id> --keychain-profile "my-notary-profile"
```

### Signing by hand

For the Mac App Store, an installer `.pkg`, or a custom `.dmg` layout, build with `build --release` or `package --no-dmg`, then run `codesign`, `productbuild`, and `xcrun notarytool` yourself with your own profile and entitlements. Mac App Store builds need the App Sandbox entitlement.
