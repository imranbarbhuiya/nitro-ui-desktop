# NitroUI macOS Example

Native macOS (AppKit) gallery and self-test app for `nitro-ui-macos` and `nitro-ui-desktop`. The React app in `src/App.tsx` covers 16 screens: Counter, Transforms, Scroll, Inputs, Images, Visuals, Gestures, Windows, Menus, System, Pointer, List, Glass, Controls, Split, and Parity.

See [PARITY.md](../../packages/nitro-ui-macos/PARITY.md) for the complete NitroUI spec parity matrix and [the shipped guides](../../packages/nitro-ui-macos/docs/getting-started.md) for user documentation.

## Commands

Run from this directory (`apps/macos-example`) or with `bun run --cwd apps/macos-example <script>`:

- **Step 0 link test** (starts Hermes + Nitro + Starlight layout and calls `core.Platform` and `core.Performance`):
  ```sh
  bun run step0
  ```
- **Build the `.app` bundle** (runs `nitro-ui-macos build`, assembling `macos/build/<config>/NitroUIExample.app`):
  ```sh
  bun run build
  bun run build:release
  ```
- **Start the dev server** (`nitro-ui-macos start`):
  ```sh
  bun run start
  ```
- **Build and run the app interactively** (`nitro-ui-macos run`):
  ```sh
  bun run run
  ```
- **Build and run the in-process self-test** (drives gallery screens with real `NSEvent` mouse/scroll/keyboard events and `NSTextInputClient` IME calls, checks runtime reload teardown, and exits `0` when all pass or `2` when zero fail with display-asleep skips):
  ```sh
  bun run self-test
  bun run self-test:release
  ```

Optional environment variables for `self-test`:

- `NITRO_MACOS_SELF_TEST_OUTPUT`: write the structured JSON self-test report to this path.
- `NITRO_MACOS_SCREENSHOT_PATH`: override the primary screenshot output path.
- `NITRO_MACOS_SHADOW_BENCH=1`: run the live window resize box-shadow benchmark instead of the full suite.
- `NITRO_MACOS_LIST_BENCH=1`: run the 100,000-row DisplayLink scroll benchmark instead of the full suite.
- `NITRO_MACOS_QUIT_TEST=<mode>`: exercise the quit lifecycle test mode.

## Needs a human check

Automated in-process self-tests cannot drive WindowServer-composited desktop UI or system-authorized prompts without host input/permissions. These behaviors still need an on-screen check when changed:

- **Live menu-bar tray click**: `DesktopTray` status item click delivery is simulated in-process via `NSStatusBarButton.performClick`.
- **Drag-out to another app**: `DesktopViewAttachment` drag source construction is inspected in-process rather than dragged into Finder or another app.
- **Local notification delivery**: `DesktopNotifications` verifies `UNUserNotificationCenter` status and unauthorized error handling, not interactive user consent and banner display.
- **Live Liquid Glass refraction and merging**: in-process `CARenderer` captures do not composite WindowServer backdrop blur.
