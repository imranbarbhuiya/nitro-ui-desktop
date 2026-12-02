# NitroUI macOS Example

Experimental native macOS (AppKit) host for NitroUI. The React gallery app in `src/App.tsx` uses the unmodified `nitro-ui-renderer` and `nitro-ui-core` TypeScript APIs plus the private desktop workspace package `packages/nitro-ui-desktop` across eleven screens (Counter, Transforms & Text, ScrollView, TextInput, Images & Fonts, Box Shadows / MaskedView / Animator, Gestures & Key Listeners, Desktop Windows, Menus / Tray / Global Shortcuts, Dialogs / Clipboard / Shell / System Info, and Pointer / Keyboard / Focus Ring / Drag-and-Drop).

## Commands

Run from this directory (`apps/macos-example`) or with `bun run --cwd apps/macos-example <script>`:

- **Step 0 link test** (starts Hermes + Nitro + Starlight layout and calls `core.Platform` and `core.Performance`):
  ```sh
  bun run step0
  ```
- **Bundle JavaScript only** (Debug writes `build/main.js`; `--release` builds Static Hermes bytecode `build/main.hbc` + `build/NitroUIFramework.o` and asset catalog `build/NitroUIImages.xcassets`):
  ```sh
  bun run bundle
  bun run bundle:release
  ```
- **Build the `.app` bundle** (bundles JS/assets, compiles `Assets.car` with `actool`, builds `NitroMacOSExample` with `NITRO_UI_PLATFORM=macos`, assembles and ad-hoc signs `build/NitroUIExample.app`):
  ```sh
  bun run build
  bun run build:release
  ```
- **Build and run the app interactively**:
  ```sh
  bun run start
  ```
- **Build and run the in-process self-test** (drives all gallery screens with real `NSEvent` mouse/scroll/keyboard events and `NSTextInputClient` IME calls, verifies reload weak-ref teardown, captures `/tmp/nitro-macos-*.png`, and exits):
  ```sh
  bun run self-test
  bun run self-test:release
  ```

Optional environment variables for `self-test`:
- `NITRO_MACOS_SELF_TEST_OUTPUT`: optional JSON file path for the structured self-test report.
- `NITRO_MACOS_SHADOW_BENCH=1`: runs the 100-view live window resize box-shadow benchmark instead of the full gallery suite.

## Implemented on macOS

- `nitro-ui-core`: `Platform` (`'macos'`), `Linking` (`NSWorkspace.shared.open`), `Performance`, `Logger`, `Timers`, `AnimationFrameScheduler` (`CVDisplayLink`), `NativeURL`, `NativeURLSearchParams`.
- `nitro-networking`: full C++/Apple networking stack.
- `nitro-ui-renderer` (`Sources/NitroUIRendererMac`):
  - `Application` (`createView`, `createTextInput`, `registerRoot`, `reloadRuntime`, `supportsShadows = true`)
  - `WindowScene` (`MacWindowScene`), `Window` (`NSWindow`), `ViewController` (`NSViewController` with animated/non-animated modal `present`/`dismiss`, `addOnKeyPressedListener` with command/control/plain key handling, clean teardown)
  - `View` / `ContainerView` (flipped top-left `NSView`, background color, linear gradients, outset/inset/spread/multi `boxShadow`, border width/color, corner radius/curve/masked corners, opacity, clipsToBounds, frames, center-pivoted transforms with zero-scale recovery and transform-aware hit testing/`getFrameInWindow`, implicit animation suppression outside `animate()`, child mutations, gesture ownership)
  - `Label` (TextKit scratch measurement separated from drawing, wrapping, `numberOfLines` truncation, alignment, line height, RTL, dark appearance, CoreText custom & asset-catalog fonts)
  - `ScrollView` & `ScrollViewContent` (vertical & horizontal `NSScrollView` with wheel/trackpad scrolling, nested scroll axis forwarding, indicators, `contentInsetAdjustmentBehavior`)
  - `TextInput` (single-line & multiline `NSTextView`, controlled `setText`, selection, placeholder, focus/blur, `onBeforeTextChange`, IME marked text with deferred controlled updates, Tab/Shift-Tab focus traversal, Undo/Redo & standard Edit menu shortcuts)
  - `Image`, `ImageFactory`, `ImageLoader`, `ImageView` (bundled assets from `Assets.car`, SF Symbols, raw pixel & encoded PNG/JPEG/HEIC/WebP conversion, resize/rotate/crop/mirror/renderInto, async `ImageLoader`, resize modes, tint, drop shadows)
  - `Fonts.registerFont` & `AssetFonts` (CoreText `CTFontManagerCreateFontDescriptorsFromData` + asset catalog data assets)
  - `Animator` (`View.animate`, `View.animateSpring`, start/pause/stop interruption, presentation-layer readback)
  - `MaskedView` (shape and text alpha masks over arbitrary content)
  - `TapGestureRecognizer`, `PanGestureRecognizer`, `LongPressGestureRecognizer` (matching iOS touch counts, nested priority, drag-out failure, disabled passthrough)
  - `Screen` (`NSScreen`; `brightness` returns `NaN` because AppKit has no public display brightness API)
  - `Appearance` (`NSApp.effectiveAppearance` + KVO)
- `nitro-ui-runtime` (`Sources/NitroUIRuntimeMac`): `NitroUIAppDelegate` (`NSApplicationDelegate` with full Edit menu Undo/Redo/Cut/Copy/Paste/Delete/Select All, Window menu, `registerAppModules()` hook for local app Nitro modules, `NitroDesktopHostDelegate` hooks, close/reopen lifecycle, and clean runtime reload teardown).
- `nitro-ui-desktop` (`packages/nitro-ui-desktop`, private workspace package): platform-neutral TypeScript desktop APIs backed by AppKit/Carbon/UserNotifications Nitro HybridObjects — multi-window React roots (`createDesktopWindow`, `DesktopWindowManager`), app/context/Dock menus (`DesktopMenu`), menu-bar tray (`DesktopTray`), async open/save/message-box sheets & dialogs (`DesktopDialog`), clipboard (`DesktopClipboard`), local notifications (`DesktopNotifications`), shell actions (`DesktopShell`), app/system/display/power integration (`DesktopApp`), Carbon global shortcuts without Accessibility permission (`DesktopShortcuts`), and view attachments for hover/move/right+middle click/cursor/tooltip/focus ring/keys/drag-and-drop (`useDesktopInteraction`, `DesktopViewAttachment`). Native macOS Accessibility roles/labels/press actions are exposed on `Text`, `Image`, `TextInput`, and tappable `View`s in `NitroUIRendererMac`.

## Stubbed on macOS

Every remaining stub throws a `RuntimeError` stating it is not implemented on macOS yet:

- `nitro-ui-renderer` (`Sources/NitroUIRendererMac/Stubs/` and `HybridWindow.swift`):
  - `Keyboard.dismiss`
  - `ListView`
  - `Window.showSplashScreen`, `Window.hideSplashScreen`
- `nitro-ui-navigation` (`Sources/NitroUINavigationMac/Stubs/`):
  - `NavigationScreen`, `NavigationSharedElement`, `NavigationSplit`, `NavigationStack`, `NavigationTabs`
- Dev server and hot reload (`nitro-ui-dev`) are out of scope for this experiment.
