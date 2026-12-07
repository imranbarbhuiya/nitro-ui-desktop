# Building and distributing

## Release builds

Build a Release `.app` bundle:

```sh
bunx nitro-ui-macos build --release
```

Output path: `macos/build/release/<Name>.app`.

What a Release build does differently from Debug:

- Excludes `NitroUIDev` completely (`prepare` omits it from `.nitro/macos/NitroUIApp`).
- Compiles the JS bundle to Hermes bytecode (`main.hbc`) and generates `NitroUIFramework.c`, compiled incrementally with `xcrun clang -O3 -DSTATIC_HERMES` and linked with `-dead_strip`.
- Stamps the active macOS SDK version onto the executable with `xcrun vtool` (required for macOS 26+ Liquid Glass appearance).
- Strips the `.app` copy of the executable with `xcrun strip -rSTx`. The unstripped binary remains in the SwiftPM build directory (`.nitro/macos/build/` by default, or `--scratch-path`) for symbolicating crash reports.
- Compiles non-empty `.xcassets` catalogs with `xcrun actool`.
- Ad-hoc signs the bundle (`--sign -`) unless a signing identity is passed via `package --sign`.

### Architecture, parallelism, and build cache

- `--arch arm64|x86_64` — defaults to the host architecture (`x86_64` on Intel, `arm64` on Apple Silicon).
- `--jobs <n>` / `-j <n>` — caps `swift build` parallel jobs.
- `--scratch-path <dir>` — stores SwiftPM build artifacts outside `.nitro/macos/build` so you can share a cache across builds.
- `--clean` — cleans the SwiftPM build directory (`.nitro/macos/build`, or `--scratch-path` when it is a SwiftPM build directory) and re-runs Nitrogen codegen for local modules.

The CLI builds one architecture at a time. To ship a universal binary, build both slices separately (`--arch arm64` and `--arch x86_64`), combine the two `Contents/MacOS/<Product>` executables with `lipo -create`, then re-sign and notarize the `.app` (and `.dmg`) by hand.

## App icon

Set `"icon"` in `macos/config.json` (relative to the app root). If omitted, `build` uses `macos/AppIcon.icns` when present.

Supported formats:

- `.icns` — copied directly to `Contents/Resources/AppIcon.icns`
- `.iconset` directory — compiled via `iconutil -c icns`
- `.png` — resized to all standard macOS icon sizes (`16x16` through `512x512@2x` / `1024px`) with `sips` and compiled via `iconutil -c icns`

Provide a square 1024×1024 PNG if using `.png` input.

## `Info.plist` and entitlements

During every build, `build` copies `macos/Info.plist` (or `config.infoPlist`) into `Contents/Info.plist` and overwrites these keys from `macos/config.json` via `plutil`:

- `CFBundleName` and `CFBundleDisplayName` → `name`
- `CFBundleExecutable` → `product`
- `CFBundleIdentifier` → `bundleId`
- `CFBundleShortVersionString` → `version`
- `CFBundleVersion` → `buildNumber`
- `LSMinimumSystemVersion` → `minimumMacOS`
- `CFBundleIconFile` → `"AppIcon"` (when an icon is installed)

Debug builds also get what the dev tools need to reach a dev server, keeping any value `macos/Info.plist` already sets: `NSAppTransportSecurity` → `NSAllowsLocalNetworking` (plain HTTP to `localhost` and the local network), `_nitroui._tcp` in `NSBonjourServices`, and an `NSLocalNetworkUsageDescription`. Release builds don't connect to a dev server and get none of these; add them to `macos/Info.plist` yourself if the app itself talks to local network services.

Edit version, bundle ID, display name, and `minimumMacOS` in `macos/config.json` (and keep `macos/Package.swift`'s `.macOS(...)` matching `minimumMacOS`). Add custom keys (such as URL schemes, usage descriptions, or document types) directly to `macos/Info.plist`.

If `macos/Entitlements.plist` exists, `codesign` embeds it when signing. The scaffolded file grants only `com.apple.security.network.client`.

When `macos/config.json` sets `infoPlist`, `entitlements`, or `icon`, that file must exist: the build stops with an error instead of falling back to the default, so a mistyped path can't ship an app without its entitlements. Without `macos/Info.plist` or `infoPlist`, `build` writes a minimal `Info.plist`.

## Packaging a `.dmg`

`nitro-ui-macos package` builds a Release `.app` and creates a compressed `UDZO` `.dmg` containing the `.app` and a symlink to `/Applications`:

```sh
bun run macos:package
```

Default DMG path: `macos/build/release/<Name>-<version>.dmg`.

Options:

- `--output <path.dmg>` — custom output path for the `.dmg`
- `--no-dmg` — skip `.dmg` creation and produce only the signed (and optionally notarized) `.app`
- `--arch`, `--jobs`, `--scratch-path` — forwarded to the Release build

## Code signing and notarization

By default, `package` ad-hoc signs the `.app`. Distribution outside your machine requires an Apple **Developer ID Application** certificate and a `notarytool` keychain profile.

### 1. Store notarization credentials (once per machine)

```sh
xcrun notarytool store-credentials "my-notary-profile" \
  --apple-id "you@example.com" \
  --team-id "TEAMID1234" \
  --password "app-specific-password"
```

Find your signing identity name with:

```sh
security find-identity -v -p codesigning
```

### 2. Sign and notarize with `package`

```sh
bunx nitro-ui-macos package \
  --sign "Developer ID Application: Your Name (TEAMID1234)" \
  --notarize "my-notary-profile"
```

What the CLI runs when `--sign` and `--notarize` are provided:

- Signs the `.app` with `codesign --force --deep --options runtime --timestamp` (plus `--entitlements` if present) and checks it with `codesign --verify --deep --strict`.
- Archives the signed `.app` into a temporary `.zip` via `ditto -c -k --keepParent`, submits the `.zip` with `xcrun notarytool submit <zip> --keychain-profile <profile> --wait`, and staples the `.app` with `xcrun stapler staple`.
- With `.dmg` (default): then creates the `.dmg` from the stapled `.app`, signs it, submits it to `notarytool --wait`, and staples it. The `.app` keeps its ticket after users copy it out of the disk image, so Gatekeeper accepts it offline.
- With `--no-dmg`: stops after stapling the `.app`.

`--notarize` requires `--sign`.

### Verifying or signing by hand

Verify Gatekeeper acceptance after notarizing:

```sh
spctl -a -vv -t exec "macos/build/release/MyApp.app"
xcrun stapler validate "macos/build/release/MyApp-1.0.0.dmg"
```

To inspect a notarization failure log:

```sh
xcrun notarytool log <submission-id> --keychain-profile "my-notary-profile"
```

For Mac App Store distribution, installer `.pkg` creation, or custom DMG window layouts, build with `--no-dmg` (or `build --release`) and run `codesign`, `productbuild`, and `xcrun notarytool` manually with your distribution profile and sandbox entitlements.
