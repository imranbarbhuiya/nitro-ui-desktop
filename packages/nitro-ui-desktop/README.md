> This is an unofficial community project. It is not made by or affiliated with Margelo or the NitroUI team. If the NitroUI team wants this package name, I will transfer it to them.

# nitro-ui-desktop

Desktop-specific APIs and native AppKit controls for NitroUI apps running on macOS via [`nitro-ui-macos`](../nitro-ui-macos/README.md).

## Supported versions

- **NitroUI**: `0.3.0` (`nitro-ui-core`, `nitro-ui-renderer`)
- **nitro-core**: `1.0.0-alpha.nightly.137.gd4793c40b8b8`
- **macOS target**: `nitro-ui-macos` `0.0.1`
- **Platform**: macOS 13.0+ (Swift 6.4+ / Xcode 27+)

## Install

Install alongside `nitro-ui-macos` in a NitroUI 0.3.0 app:

```sh
bun add nitro-ui-macos nitro-ui-desktop
bun run macos:prepare
```

`nitro-ui-desktop` is autolinked on macOS by `nitro-ui-macos prepare` and ignored by upstream `nitro-ui prepare` on iOS and Android so mobile builds remain untouched.

## What works

- **Multi-window management**: `DesktopWindow`, `DesktopWindowManager`, `createDesktopWindow` (frameless/hidden titlebar, vibrancy, frames, fullscreen, levels, display info)
- **Menus and tray**: `DesktopMenu` (application menus, context menus, accelerators), `DesktopTray` (status bar icon, title, click handlers, menu)
- **System integration**: `DesktopDialog` (open/save panels, message boxes), `DesktopClipboard`, `DesktopNotifications`, `DesktopShell`, `DesktopApp` (dock badge, activation policy, quit policies, launch at login, power events, system paths), `DesktopShortcuts` (global hotkeys)
- **Desktop interactions**: `useDesktopInteraction` / `DesktopViewAttachment` (hover, mouse buttons, keyboard events, focus rings, cursors, tooltips, drag and drop)
- **Native AppKit controls**: `Button`, `SegmentedControl`, `Switch`, `Checkbox`, `RadioGroup`, `Slider`, `Stepper`, `ProgressIndicator`, `PopUpButton`, `ComboBox`, `SearchField`, `DatePicker`, `ColorWell`, `SourceList`, `WindowToolbar`
- **Platform guards**: `isDesktopSupported()`, `isMacOS()`, `assertDesktopSupported()`, `assertMacOSSupported()`

## What does not work / limitations

- macOS only; Windows and Linux backends are not implemented. On non-macOS platforms, `isDesktopSupported()` and `isMacOS()` return `false` and desktop APIs throw a descriptive error.
- Native notification authorization and delivery require a properly bundled macOS `.app` with a valid `CFBundleIdentifier`.
- Global shortcuts use Carbon hotkeys and may be restricted by macOS permissions depending on key combinations.

## License

MIT. See [LICENSE](./LICENSE).
