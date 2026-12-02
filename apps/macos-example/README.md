# NitroUI macOS Example

Experimental native macOS (AppKit) host for NitroUI. The React app in `src/App.tsx` uses the unmodified `registerApp`, `View`, `Text`, and `TapGestureRecognizer` APIs from `nitro-ui-renderer` and `Platform` from `nitro-ui-core`.

## Commands

Run from this directory (`apps/macos-example`) or with `bun run --cwd apps/macos-example <script>`:

- **Step 0 link test** (starts Hermes + Nitro + Starlight layout and calls `core.Platform` and `core.Performance`):
  ```sh
  bun run step0
  ```
- **Bundle JavaScript only** (writes `build/main.js` with `platform: 'macos'`):
  ```sh
  bun run bundle
  ```
- **Build the `.app` bundle** (bundles JS, builds `NitroMacOSExample` with `NITRO_UI_PLATFORM=macos`, assembles and ad-hoc signs `build/NitroUIExample.app`):
  ```sh
  bun run build
  ```
- **Build and run the app interactively**:
  ```sh
  bun run start
  ```
- **Build and run the in-process self-test** (sends real `NSEvent` mouse clicks via `NSWindow.sendEvent`, resizes the window, tests close/reopen, captures `/tmp/nitro-macos-example.png`, and exits):
  ```sh
  bun run self-test
  ```

Optional environment variables for `self-test`:
- `NITRO_MACOS_SCREENSHOT_PATH`: output PNG path (defaults to `/tmp/nitro-macos-example.png`).
- `NITRO_MACOS_SELF_TEST_OUTPUT`: optional JSON file path for the structured self-test report.

## Implemented on macOS

- `nitro-ui-core`: `Platform` (`'macos'`), `Linking` (`NSWorkspace.shared.open`), `Performance`, `Logger`, `Timers`, `AnimationFrameScheduler` (`CVDisplayLink`), `NativeURL`, `NativeURLSearchParams`.
- `nitro-networking`: full C++/Apple networking stack.
- `nitro-ui-renderer` (`Sources/NitroUIRendererMac`): `Application` (`createView`, `registerRoot`, `reloadRuntime`), `WindowScene` (`MacWindowScene`), `Window` (`NSWindow`), `ViewController` (`NSViewController`), `View` / `ContainerView` (flipped top-left `NSView`, background color, linear gradients, border width/color, corner radius/curve/masked corners, opacity, clipsToBounds, frames, transforms, child mutations, gesture ownership), `Label` (TextKit measurement and drawing), `TapGestureRecognizer` (`NSClickGestureRecognizer`), `Screen` (`NSScreen`; `brightness` returns `1.0` because AppKit has no public display brightness API), `Appearance` (`NSApp.effectiveAppearance` + KVO).
- `nitro-ui-runtime` (`Sources/NitroUIRuntimeMac`): `NitroUIAppDelegate` (`NSApplicationDelegate` with menu bar Quit/Show Window/Close/Minimize and close/reopen lifecycle).

## Stubbed on macOS

Every stubbed class or method throws a `RuntimeError` stating it is not implemented on macOS yet:

- `nitro-ui-renderer` (`Sources/NitroUIRendererMac/Stubs/`):
  - `Animator` (`View.animate`, `View.animateSpring`, `HybridAnimator`)
  - `ContainerView.setBoxShadows` (non-empty shadow arrays)
  - `Fonts.registerFont`
  - `Image`, `ImageFactory`, `ImageLoader`, `ImageView`
  - `Keyboard.dismiss`
  - `ListView`
  - `LongPressGestureRecognizer`, `PanGestureRecognizer`
  - `MaskedView`
  - `ScrollView`, `ScrollViewContent`
  - `TextInput` (`Application.createTextInput`, `HybridTextInput`)
  - `ViewController.addOnKeyPressedListener`
  - `Window.showSplashScreen`, `Window.hideSplashScreen`
- `nitro-ui-navigation` (`Sources/NitroUINavigationMac/Stubs/`):
  - `NavigationScreen`, `NavigationSharedElement`, `NavigationSplit`, `NavigationStack`, `NavigationTabs`
- Dev server and hot reload (`nitro-ui-dev`) are out of scope for this experiment.
