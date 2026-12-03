# NitroUI Desktop Lab

Unofficial experiment built on NitroUI showcasing the native macOS AppKit target (`nitro-ui-renderer`, `nitro-ui-navigation`, `nitro-ui-glass`, and `nitro-ui-desktop`) in a standalone desktop demo app (`dev.parbez.nitrodesktoplab`).

## Navigation & Chrome

- **Native Split View**: `createSplitNavigator` backed by `NSSplitViewController` with a full-height Liquid Glass sidebar item on macOS 26+, resizable divider, collapse/expand, and trailing Inspector column.
- **Native Sidebar**: `SourceList` (`NSOutlineView` with `.sourceList` style, sections, SF Symbols, badges, keyboard selection, and type-select).
- **Unified Toolbar**: `WindowToolbar` (`NSToolbar` with `.unified` style, sidebar toggle, sidebar tracking separator, title/subtitle, appearance `NSSegmentedControl`, and `NSSearchToolbarItem` filtering the Inbox).
- **View Menu**: screen shortcuts (`Cmd+1`..`Cmd+6`), Toggle Sidebar (`Opt+Cmd+S`), Toggle Inspector (`Opt+Cmd+I`), and Appearance actions.

## Screens

1. **Overview**: native push buttons, stepper, segmented step selector, live window geometry with native progress bar, and Inspector toggle.
2. **Inbox**: 100,000-message mail-like list with procedural avatars, live toolbar search filtering, measured live FPS (`CVDisplayLink`), and measured live native cell counts.
3. **Controls**: full gallery of native AppKit controls (`Button` variants including macOS 26 glass bezel, `SegmentedControl`, `Switch`, `Checkbox`, `RadioGroup`, `Slider`, `Stepper`, `ProgressIndicator`, `PopUpButton`, `ComboBox`, `SearchField`, `DatePicker`, `ColorWell`, and nested `SourceList`) with live control-size switching and controlled-value snap-back.
4. **Liquid Glass**: high-contrast typography, color stripes, and moving gradients behind morphing and merging `LiquidGlassView` lenses inside `LiquidGlassContainerView`, a floating glass toolbar cluster, and native AppKit controls for material, tint, shape, scheme, merge spacing, and interactivity.
5. **Composer**: single-line and multiline `NSTextView` editor with IME marked-text readout and Edit menu Undo/Redo.
6. **Desktop**: companion `NSWindow`, View menu refresh, status-bar item (`Switch`), native right-click context menu, file/text drop zone, open/save/alert sheets, and Dock badge (`PopUpButton`).

## Commands

Run from `apps/macos-demo`:

- `bun run start`: start the macOS dev server (`nitro-ui-macos start`).
- `bun run run`: build Debug and launch interactively (`nitro-ui-macos run`).
- `bun run build:release`: build Release with Static Hermes, `AppIcon.icns`, and ad-hoc signing (`macos/build/release/NitroUI Desktop Lab.app`).
- `bun run package`: build Release `.app` and `.dmg` via `nitro-ui-macos package`.
- `bun run demo`: build Release and run the env-gated (`NITRO_DEMO_AUTOPILOT=1`) ~45-second in-process autopilot tour using real AppKit/`NSEvent` actions, printing section timestamps and restoring previous appearance, tray, badge, and clipboard state.

Optional environment variables when running the built `.app` directly with `NITRO_DEMO_AUTOPILOT=1`:

- `NITRO_DEMO_CAPTURE_DIR=/path/to/dir`: saves in-process light and dark PNG captures of all 6 screens at `1200x800` and `900x600`.
- `NITRO_DEMO_HEADLESS=1`: runs with `.accessory` activation policy to avoid stealing focus.
- `NITRO_DEMO_FAST=1`: compresses tour pacing for quick verification.

Note: in-process captures cannot composite WindowServer backdrop blur for `NSGlassEffectView` or macOS 26 sidebar glass; live Liquid Glass refraction and merging still need a human check on screen.
