# nitro-ui-desktop

Desktop APIs for NitroUI apps on [macOS](https://github.com/imranbarbhuiya/nitro-ui-desktop/blob/main/packages/nitro-ui-macos/README.md) and [Windows](https://github.com/imranbarbhuiya/nitro-ui-desktop/blob/main/packages/nitro-ui-windows/README.md), plus native AppKit controls on macOS.

## Requirements

- Install the versions of NitroUI and `nitro-core` pinned in `package.json`.
- For macOS, target macOS 13.0+ and build with Xcode 27+ and Swift 6.4+. `ColorWell.supportsAlpha` requires macOS 14+. `Button` with `variant="glass"` falls back to `'push'` before macOS 26.
- For Windows, follow the [Windows toolchain requirements](https://github.com/imranbarbhuiya/nitro-ui-desktop/blob/main/packages/nitro-ui-windows/README.md#requirements).

## Install

For an app with a macOS target, run

```sh
bun add nitro-ui-macos nitro-ui-desktop
bun run macos:prepare
```

`macos:prepare` is one of the scripts `nitro-ui-macos init` adds; run `bunx nitro-ui-macos init` first in an app without a macOS target.

For an app with a Windows target, run

```sh
bun add nitro-ui-windows nitro-ui-desktop
bunx nitro-ui-windows prepare
```

If the app has no Windows target yet, [add Windows](https://github.com/imranbarbhuiya/nitro-ui-desktop/blob/main/packages/nitro-ui-windows/README.md#add-windows-to-an-existing-app) with `bunx nitro-ui-windows init` before running `prepare`.

Install the renderer for each target you build. Both `nitro-ui-macos` and `nitro-ui-windows` are optional peers. Each renderer must match the version of `nitro-ui-desktop` or its `prepare` command will stop.

`nitro-ui-desktop` ships `nitro-macos.json` instead of `nitro.json`, so the two desktop CLIs can link it while upstream `nitro-ui prepare` ignores it on iOS and Android.

You can import `nitro-ui-desktop` in shared code on iOS, Android, macOS and Windows. The package waits until you use an API to look up its native implementation.

### Platform support

`isDesktopSupported()` returns `true` on macOS and Windows. Both support `DesktopApp`, `DesktopShell`, `getDesktopClipboard()`, `DesktopShortcuts`, `createDesktopWindow()`, `DesktopMenu`, `DesktopTray`, `DesktopDialog`, `DesktopNotifications`, `DesktopViewAttachment` and the native controls. See [platform coverage](PARITY.md) for individual methods.

On Windows the Dock badge and bounce methods use the taskbar. Each window gets the application menu, and tray icons appear in the notification area. Use `isMacOS()` for activation policy, named pasteboards, Dock menus, tray titles, tray symbols and the `'copy'` cursor.

## Guides

The desktop API guides cover both platforms. You can read them on GitHub or, with the macOS target installed, in `node_modules/nitro-ui-macos/docs/`.

- [Desktop APIs](https://github.com/imranbarbhuiya/nitro-ui-desktop/blob/main/packages/nitro-ui-macos/docs/desktop-apis/index.md) — one page per API, with examples and types
- [Native controls](https://github.com/imranbarbhuiya/nitro-ui-desktop/blob/main/packages/nitro-ui-macos/docs/controls/index.md) — one page per control, with props
- [Getting started on Windows](https://github.com/imranbarbhuiya/nitro-ui-desktop/blob/main/packages/nitro-ui-windows/README.md#start) and [packaging a Windows app](https://github.com/imranbarbhuiya/nitro-ui-desktop/blob/main/packages/nitro-ui-windows/README.md#ship-your-app)
- [Getting started on macOS](https://github.com/imranbarbhuiya/nitro-ui-desktop/blob/main/packages/nitro-ui-macos/docs/getting-started.md)
- [macOS-only code](https://github.com/imranbarbhuiya/nitro-ui-desktop/blob/main/packages/nitro-ui-macos/docs/macos-only-code.md)
- [Native modules on macOS](https://github.com/imranbarbhuiya/nitro-ui-desktop/blob/main/packages/nitro-ui-macos/docs/native-modules.md)
- [Building and distributing on macOS](https://github.com/imranbarbhuiya/nitro-ui-desktop/blob/main/packages/nitro-ui-macos/docs/building-and-distributing.md)
- [Troubleshooting](https://github.com/imranbarbhuiya/nitro-ui-desktop/blob/main/packages/nitro-ui-macos/docs/troubleshooting.md)

## API overview

- **Platform guards**: `isDesktopSupported`, `isMacOS`, `assertDesktopSupported`, `assertMacOSSupported`
- **Windows**: `DesktopWindow`, `DesktopWindowManager`, `createDesktopWindow`, `addWindowDragRegion`
- **Menus and tray**: `DesktopMenu`, `DesktopTray`
- **System integration**: `DesktopDialog`, `DesktopClipboard`, `getDesktopClipboard`, `DesktopNotifications`, `DesktopShell`, `DesktopApp`, `DesktopShortcuts`
- **View interactions**: `useDesktopInteraction`, `attachDesktopInteraction`, `DesktopViewAttachment`
- **Native controls** (AppKit on macOS, WinUI 3 on Windows): `Button`, `SegmentedControl`, `Switch`, `Checkbox`, `RadioGroup`, `Slider`, `Stepper`, `ProgressIndicator`, `PopUpButton`, `ComboBox`, `SearchField`, `DatePicker`, `ColorWell`, `SourceList`, `WindowToolbar`

## Good to know

- On iOS and Android, `isDesktopSupported()` and `isMacOS()` return `false`. Desktop calls throw or return a rejected promise before accessing native modules.
- On Windows, each `DesktopDialog.showOpenDialog()` call opens either a file picker or a folder picker. To select folders, set `canChooseFiles: false` and `canChooseDirectories: true`.
- Windows keeps one [interaction attachment](https://github.com/imranbarbhuiya/nitro-ui-desktop/blob/main/packages/nitro-ui-macos/docs/desktop-apis/interactions.md) per view. To change options on an existing attachment, call `update()`. Creating another attachment replaces it.
- On macOS, `DesktopNotifications` requires a bundled `.app` with a non-empty `CFBundleIdentifier` and user authorization. On Windows, run without administrator privileges. `requestPermission()` reads the Windows setting without prompting.
- `DesktopShortcuts` requires a non-modifier key and cannot override shortcuts reserved by the system. Use `CmdOrCtrl` for Command on macOS and Ctrl on Windows.

## License

MIT. See [LICENSE](https://github.com/imranbarbhuiya/nitro-ui-desktop/blob/main/packages/nitro-ui-desktop/LICENSE).
