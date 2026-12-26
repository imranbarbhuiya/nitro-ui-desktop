# nitro-ui-desktop

Desktop APIs and native AppKit controls for NitroUI apps running on macOS via [`nitro-ui-macos`](https://github.com/imranbarbhuiya/nitro-ui-desktop/blob/main/packages/nitro-ui-macos/README.md).

## Requirements

- **macOS target**: install the matching release of `nitro-ui-macos`
- **NitroUI and `nitro-core`**: exact versions pinned in `package.json` (same as `nitro-ui-macos`)
- **Platform**: macOS 13.0+ deployment target (Xcode 27+ / Swift 6.4+ to build). `ColorWell.supportsAlpha` requires macOS 14+; `Button` `variant="glass"` requires macOS 26+ (falls back to `'push'` on older macOS).

## Install

```sh
bun add nitro-ui-macos nitro-ui-desktop
bun run macos:prepare
```

`macos:prepare` is one of the scripts `nitro-ui-macos init` adds; run `bunx nitro-ui-macos init` first in an app without a macOS target.

Install the renderer for each target you build. Both `nitro-ui-macos` and `nitro-ui-windows` are optional peers. Each renderer must match the version of `nitro-ui-desktop` or its `prepare` command will stop.

`nitro-ui-desktop` ships `nitro-macos.json` instead of `nitro.json`, so the two desktop CLIs can link it while upstream `nitro-ui prepare` ignores it on iOS and Android.

You can import `nitro-ui-desktop` in shared code on iOS, Android, macOS and Windows. The package waits until you use an API to look up its native implementation.

### Windows preview

`isDesktopSupported()` returns `true` on both desktop targets. The Windows build currently links throwing stubs. When upgrading, replace `isDesktopSupported()` with `isMacOS()` wherever you guard AppKit controls or macOS-only calls. See [platform coverage](https://github.com/imranbarbhuiya/nitro-ui-desktop/blob/main/packages/nitro-ui-desktop/PARITY.md) for individual methods.

## Guides

Full documentation ships inside `node_modules/nitro-ui-macos/docs/` and on GitHub:

- [Desktop APIs](https://github.com/imranbarbhuiya/nitro-ui-desktop/blob/main/packages/nitro-ui-macos/docs/desktop-apis/index.md) — one page per API, with examples and types
- [Native controls](https://github.com/imranbarbhuiya/nitro-ui-desktop/blob/main/packages/nitro-ui-macos/docs/controls/index.md) — one page per AppKit control, with props
- [Getting started](https://github.com/imranbarbhuiya/nitro-ui-desktop/blob/main/packages/nitro-ui-macos/docs/getting-started.md)
- [macOS-only code](https://github.com/imranbarbhuiya/nitro-ui-desktop/blob/main/packages/nitro-ui-macos/docs/macos-only-code.md)
- [Native modules on macOS](https://github.com/imranbarbhuiya/nitro-ui-desktop/blob/main/packages/nitro-ui-macos/docs/native-modules.md)
- [Building and distributing](https://github.com/imranbarbhuiya/nitro-ui-desktop/blob/main/packages/nitro-ui-macos/docs/building-and-distributing.md)
- [Troubleshooting](https://github.com/imranbarbhuiya/nitro-ui-desktop/blob/main/packages/nitro-ui-macos/docs/troubleshooting.md)

## API overview

- **Platform guards**: `isDesktopSupported`, `isMacOS`, `assertDesktopSupported`, `assertMacOSSupported`
- **Windows**: `DesktopWindow`, `DesktopWindowManager`, `createDesktopWindow`, `addWindowDragRegion`
- **Menus and tray**: `DesktopMenu`, `DesktopTray`
- **System integration**: `DesktopDialog`, `DesktopClipboard`, `getDesktopClipboard`, `DesktopNotifications`, `DesktopShell`, `DesktopApp`, `DesktopShortcuts`
- **View interactions**: `useDesktopInteraction`, `attachDesktopInteraction`, `DesktopViewAttachment`
- **Native AppKit controls**: `Button`, `SegmentedControl`, `Switch`, `Checkbox`, `RadioGroup`, `Slider`, `Stepper`, `ProgressIndicator`, `PopUpButton`, `ComboBox`, `SearchField`, `DatePicker`, `ColorWell`, `SourceList`, `WindowToolbar`

## Limitations

- On iOS and Android, `isDesktopSupported()` and `isMacOS()` return `false` and calling desktop APIs throws a descriptive error without touching native modules.
- `DesktopNotifications` requires a bundled `.app` with a non-empty `CFBundleIdentifier` and user authorization (`getPermissionStatus()` returns `'unavailable'` without a bundle identifier, and `'notDetermined'` or `'denied'` until the user authorizes).
- `DesktopShortcuts` uses Carbon hotkeys (`RegisterEventHotKey`), requires a non-modifier key, and cannot override shortcuts reserved by macOS.

## License

MIT. See [LICENSE](https://github.com/imranbarbhuiya/nitro-ui-desktop/blob/main/packages/nitro-ui-desktop/LICENSE).
