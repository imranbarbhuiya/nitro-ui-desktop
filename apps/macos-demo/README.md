# NitroUI Desktop Lab

Demo app built on NitroUI, showcasing the native macOS AppKit target (`nitro-ui-renderer`, `nitro-ui-navigation`, `nitro-ui-glass`, and `nitro-ui-desktop`) in a standalone desktop demo app (`dev.parbez.nitrodesktoplab`). The same `src/` also builds for Windows with four of the screens: see [Windows](#windows).

## Navigation & Chrome

- **Native Split View**: `createSplitNavigator` backed by `NSSplitViewController` with a full-height Liquid Glass sidebar item on macOS 26+, resizable divider, collapse/expand, and trailing Inspector column.
- **Native Sidebar**: `SourceList` (`NSOutlineView` with `.sourceList` style, sections, SF Symbols, badges, keyboard selection, and type-select).
- **Unified Toolbar**: `WindowToolbar` (`NSToolbar` with `.unified` style, sidebar toggle, sidebar tracking separator, title/subtitle, appearance `NSSegmentedControl`, and `NSSearchToolbarItem` filtering the Inbox).
- **Menu Bar**: the app menu (About, Hide, Quit), a View menu with screen shortcuts (`Cmd+1`..`Cmd+6`), Toggle Sidebar (`Opt+Cmd+S`), Toggle Inspector (`Opt+Cmd+I`), Appearance actions and Full Screen, and the Edit and Window menus.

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
- `bun run captures`: build Release, run the capture run, and refresh the website's images of the app in `site/src/assets/captures/` (see [Website captures](#website-captures)).

Optional environment variables when running the built `.app` directly with `NITRO_DEMO_AUTOPILOT=1`:

- `NITRO_DEMO_CAPTURE_DIR=/path/to/dir`: runs the capture run instead of the tour. It saves 2x PNGs of the whole window for all 6 screens and a padded crop of each documented control, in Light and Dark, plus `capture-info.json`, then quits.
- `NITRO_DEMO_HEADLESS=1`: runs with `.accessory` activation policy to avoid stealing focus.
- `NITRO_DEMO_FAST=1`: compresses tour pacing for quick verification.

## Windows

On Windows the app has the Inbox, Glass, Composer and Desktop screens, from the same screen files. The macOS app's Overview and Controls screens are galleries of AppKit controls, so they are left out. Files ending in `.windows.tsx` replace the ones without it:

- `src/App.windows.tsx`: the split view with a drawn sidebar and search field, and a View menu with `Ctrl+1` to `Ctrl+4`.
- `src/controls.windows.tsx`: the button, segmented control, switch, slider, progress bar and pop-up button that the screens use, drawn with NitroUI views.
- `src/components/ListMetrics.windows.tsx`: the Inbox's figures from JavaScript instead of the macOS app's native host.

Run from `apps/macos-demo`, with the [Windows toolchain](../../packages/nitro-ui-windows/README.md):

- `bun run windows`: build Debug and launch.
- `bun run windows:build:release`: build `windows/build/Release/NitroUIDesktopLab.exe`.

## Website captures

The images of the app on nitrodesktop.com are captures of this app, not drawings. Refresh them on a Mac when a release changes how the app or a control looks:

```sh
bun install                # at the repository root
(cd site && bun install)   # the converter uses the website's dependencies
cd apps/macos-demo
bun run captures           # --skip-build reuses macos/build/release; --jobs and --scratch-path go to the build
```

The command builds Release, runs the app with `NITRO_DEMO_AUTOPILOT=1 NITRO_DEMO_HEADLESS=1 NITRO_DEMO_CAPTURE_DIR=<temp dir>` in US English, and passes the PNGs to `site/scripts/captures.ts`, which writes the WebP files and `manifest.json`. The run takes about 20 seconds after the build, shows no Dock icon, takes no focus, moves its window behind every other window, and needs no system permission. Look at the changed images, then commit them. The `Captures` workflow runs the same command on the CI Mac and uploads the result as an artifact.

What the capture run saves:

- `screen-<name>-<light|dark>.png` for `overview`, `inbox`, `controls`, `liquid-glass`, `composer` and `desktop`: the whole 1200x800 window at 2x (2400x1600 pixels), with the title bar, toolbar and sidebar, transparent outside the window's rounded corners.
- `control-<slug>-<light|dark>.png` for each guide in `packages/nitro-ui-macos/docs/controls/`: the control at 2x with 14 points of window background around it. They are cropped from a screen that only exists during a capture run (`src/screens/CaptureStageScreen.tsx`), where each control sits alone, so a crop never shows a neighbour. A new control guide needs a specimen there and its slug in `DemoAutopilot+Captures.swift`; `site/scripts/captures.ts` fails when a guide has no capture.
- `control-window-toolbar-*` is the top strip of a 900-point-wide window on the Inbox screen, because the toolbar belongs to the window frame. Pop-up buttons, combo boxes and color wells are captured closed: their menus and pickers are separate windows.

The window is rendered in-process by Core Animation from its own layer tree (`CARenderer`), which keeps Liquid Glass, the sidebar material and glass bezels; nothing is recorded from the screen. The window's corners come from AppKit's private `NSWindow._cornerMask`, and the run fails if a future macOS drops it. The captures use the accent color of the Mac they are made on, and readouts such as the Inbox's measured FPS show what that Mac measured.

### Windows captures

In a signed-in desktop session on Windows, at 100% display scale:

```powershell
bun run windows:build:release
powershell -ExecutionPolicy Bypass -File scripts\captures-windows.ps1 -Out C:\captures
```

The script opens the app, presses its sidebar and appearance buttons through UI Automation, and saves each screen as a 1200x800 PNG plus `capture-info.json`. Then convert them in `site/` with `bun scripts/captures.ts <dir> --windows`, on any computer.
