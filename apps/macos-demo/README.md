# NitroUI Desktop Lab

Unofficial experiment built on NitroUI showcasing the native macOS AppKit target (`nitro-ui-renderer`, `nitro-ui-glass`, and `nitro-ui-desktop`) in a standalone desktop demo app (`dev.parbez.nitrodesktoplab`).

## Screens (`Cmd+1`..`Cmd+5`)

1. **Home**: interactive counter with hover/pressed/focus states, live window resize inspector (`900x600` minimum), and platform telemetry.
2. **Liquid Glass**: animated drawn backdrop (honours reduced motion), draggable `LiquidGlassView` shapes that merge inside `LiquidGlassContainerView`, interactive glass buttons (`effectIsInteractive` on macOS 27+), and style/tint/color-scheme/spacing controls.
3. **List**: 100,000 variable-height rows with procedurally generated pixel avatars, jump to Top/Middle/End, measured live FPS (`CVDisplayLink`), and measured live native cell count.
4. **Input**: single-line and multiline `NSTextView` composer with quick snippets, live IME composition readout, and native Edit menu Undo/Redo.
5. **Desktop**: second window (`createDesktopWindow`), custom menu bar, status-bar tray item, native right-click context menu, file/text drop zone, open/save/alert sheets, and Dock badge controls.

## Commands

Run from `apps/macos-demo`:

- `bun run start`: build Debug and launch interactively.
- `bun run build:release`: build arm64 Release with Static Hermes, procedurally generated `AppIcon.icns`, and ad-hoc signing (`build/NitroUI Desktop Lab.app`).
- `bun run demo`: build Release and run the env-gated (`NITRO_DEMO_AUTOPILOT=1`) 45-second in-process autopilot tour using real `NSEvent`s sent through the window, printing section timestamps and restoring previous appearance, tray, badge, and clipboard state.

Optional environment variables when running the built `.app` directly with `NITRO_DEMO_AUTOPILOT=1`:

- `NITRO_DEMO_CAPTURE_DIR=/path/to/dir`: saves in-process light and dark PNG captures of all 5 screens.
- `NITRO_DEMO_HEADLESS=1`: runs with `.accessory` activation policy to avoid stealing focus.
- `NITRO_DEMO_FAST=1`: compresses tour pacing for quick verification.

Note: in-process `CARenderer` captures cannot composite WindowServer backdrop blur for `NSGlassEffectView` or `NSVisualEffectView`; live Liquid Glass refraction and sidebar vibrancy need a human check on screen.
