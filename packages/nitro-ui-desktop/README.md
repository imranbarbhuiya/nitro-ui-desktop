> [!IMPORTANT]
> This is an unofficial community project. It is not made by or affiliated with Margelo or the NitroUI team. If the NitroUI team wants this package name, I will transfer it to them.

# nitro-ui-desktop

Desktop-specific APIs and native AppKit controls for NitroUI apps running on macOS via [`nitro-ui-macos`](https://github.com/imranbarbhuiya/nitro-ui/blob/desktop/macos/packages/nitro-ui-macos/README.md).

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

Importing `nitro-ui-desktop` in shared iOS, Android, and macOS code is safe: module initialization does not look up desktop native HybridObjects on mobile. Guard desktop calls with `isDesktopSupported()` or `isMacOS()`.

## What works

- **Multi-window management**: `DesktopWindow`, `DesktopWindowManager`, `createDesktopWindow` (frameless/hidden titlebar, vibrancy, frames, fullscreen, levels, display info, autosave frame names, close interception)
- **Menus and tray**: `DesktopMenu` (application menus with Edit menu preservation, dock menus, context menus, accelerators, dynamic item updates), `DesktopTray` (status bar icon, title, click handlers, menu)
- **System integration**: `DesktopDialog` (sheet-attached and modal open/save panels, message boxes), `DesktopClipboard`, `DesktopNotifications`, `DesktopShell`, `DesktopApp` (dock badge, activation policy, quit policies, launch at login, power events, system paths), `DesktopShortcuts` (global hotkeys)
- **Desktop interactions**: `useDesktopInteraction` / `DesktopViewAttachment` (hover, mouse buttons, keyboard events, focus rings, cursors, tooltips, drag and drop)
- **Native AppKit controls**: `Button`, `SegmentedControl`, `Switch`, `Checkbox`, `RadioGroup`, `Slider`, `Stepper`, `ProgressIndicator`, `PopUpButton`, `ComboBox`, `SearchField`, `DatePicker`, `ColorWell`, `SourceList`, `WindowToolbar`
- **Platform guards**: `isDesktopSupported()`, `isMacOS()`, `assertDesktopSupported()`, `assertMacOSSupported()`

## What does not work / limitations

- macOS only; Windows and Linux backends are not implemented. On iOS and Android, `isDesktopSupported()` and `isMacOS()` return `false` and calling desktop APIs throws a descriptive error without touching desktop native modules.
- Native notification authorization and delivery require a properly bundled macOS `.app` with a valid `CFBundleIdentifier` and user authorization.
- Global shortcuts use Carbon hotkeys, require a non-modifier key, and may be restricted by macOS system shortcuts.

## License

MIT. See [LICENSE](https://github.com/imranbarbhuiya/nitro-ui/blob/desktop/macos/packages/nitro-ui-desktop/LICENSE).
