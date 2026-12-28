# NitroUI macOS Example

Native macOS (AppKit) gallery and self-test app for `nitro-ui-macos` and `nitro-ui-desktop`. The React app in `src/App.tsx` covers 17 screens: Counter, Transforms, Scroll, Inputs, Images, Visuals, Gestures, Windows, Menus, System, Pointer, List, Glass, Controls, Split, Parity, and Focus.

See [PARITY.md](../../packages/nitro-ui-macos/PARITY.md) for the complete NitroUI spec parity matrix and [the shipped guides](../../packages/nitro-ui-macos/docs/getting-started.md) for user documentation.

`widgets/focus.widget.tsx` is a widget for the Focus screen, in small, medium and large. After `bun run run`, add it from the widget gallery, then start a session in the app.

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

- **Run upstream NitroUI's harness tests** in the Debug app (fetches the suite for the pinned NitroUI version into `upstream/`, which is gitignored; the app runs in the background):
  ```sh
  bun run test:upstream
  ```

Optional environment variables for `self-test`:

- `NITRO_MACOS_SELF_TEST_OUTPUT`: write the structured JSON self-test report to this path.
- `NITRO_MACOS_SCREENSHOT_PATH`: override the primary screenshot output path.
- `NITRO_MACOS_APPEARANCE_CAPTURE_DIR`: where the Light and Dark readability checks write each tab's capture and per-label contrast listing, and the Liquid Glass merge check writes its summary (default `/tmp/nitro-macos-appearance`).
- `NITRO_MACOS_SHADOW_BENCH=1`: run the live window resize box-shadow benchmark instead of the full suite.
- `NITRO_MACOS_LIST_BENCH=1`: run the 100,000-row DisplayLink scroll benchmark instead of the full suite.
- `NITRO_MACOS_QUIT_TEST=<mode>`: exercise the quit lifecycle test mode.
