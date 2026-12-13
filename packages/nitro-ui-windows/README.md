# nitro-ui-windows

> **Preview, not released.** This package is not published yet, and its commands and files may still change.

Out-of-tree native Windows target and CLI for NitroUI `0.5.0` apps. It builds your app into an unpackaged WinUI 3 executable that runs the JavaScript on Hermes and renders NitroUI's views with XAML. A fresh `create-nitro-ui@0.5.0` app shows its default screen: the tab navigator (as a WinUI `SelectorBar`), views, text and bundled images.

What works today:

- **Views**: `View` (background, border, corner radius, clipping, opacity, transforms), `MaskedView`, `Text` (with imported `.ttf` and `.otf` fonts, `Fonts.registerFont` and `lineCount`), `Image` (see **Images**).
- **Scrolling**: `ScrollView` on a WinUI `ScrollViewer`, vertical and horizontal, with `onScroll` every frame. Mouse wheel, precision touchpad, touch, and Page Up/Down and arrow keys once focused; the Scroll pattern in UI Automation. Indicators can be hidden; WinUI has no overscroll bounce. `List` is virtualized: only the rows in and near view have cells, recycled by row type, with self-sizing rows that keep the rows in view in place, anchors, content padding, animated snapshot changes, and refresh by F5 or a touch pull. Content longer than 16,777,216 points is reported as an error: WinUI keeps positions in 32-bit floats.
- **Text input**: `TextInput` on a WinUI `TextBox`, single-line or multiline, with placeholder, selection, focus and blur, `onBeforeTextChange` filters, and `setText` that leaves an IME composition alone. UI Automation sees an Edit with the Value and Text patterns, named by its placeholder. `Keyboard.dismiss` ends editing.
- **Layout**: Starlight. NitroUI points are WinUI DIPs: the window lays out again when it is resized or moved to a display with another scale.
- **Input**: `TapGestureRecognizer` (double taps and multi-finger taps too), `LongPressGestureRecognizer` and `PanGestureRecognizer` with the primary mouse button, touch (with `numberOfTouches`) or the pen tip. The view captures the pointer; translation and velocity come in any view's coordinates; a scroll view that takes a touch over cancels the gesture; a right click starts nothing. Tappable container views are Buttons with the Invoke pattern in UI Automation, so screen readers and UI test tools can press them. `ViewController.addOnKeyPressedListener` gets keys while its view is shown, with `command` and `control` both meaning Ctrl.
- **Animation**: `View.animate` (linear and ease curves) and `View.animateSpring` animate opacity, translation, scale and rotation with Composition; the returned `Animator` starts (after a delay too), pauses, resumes and stops, in place or at the end. Every run completes once, also when its view is removed or the app quits. With Windows' Animation effects off, changes apply at once.
- **Networking**: `fetch` (with `Headers`, `AbortController` and streamed bodies) and `WebSocket` from `nitro-networking`, on WinHTTP: the system proxy settings and certificate store, TLS 1.2 and 1.3 only, HTTP/2, redirects with fetch's rules (never from https to http), backpressure on streamed bodies, and requests and sockets cancelled by a reload or the exit. WinHTTP decodes gzip and deflate itself and takes `Content-Encoding` and `Content-Length` out of the headers. It never answers an authentication challenge, so the user's Windows credentials go to no server, and a proxy that needs a logon cannot be used yet (its 407 reaches JS). Each request runs on a thread of its own and each WebSocket on two, with no cap on how many run at once.
- **Images**: `Image`, `ImageFactory`, `ImageLoader` and `ImageView` on WIC and Direct2D. Bundled assets (SVG, and the PNG, JPEG or WebP variant nearest the display's scale; WebP with the WebP Image Extension from the Microsoft Store, preinstalled on Windows 10 1809 and later and Windows 11 but not on Windows Server or LTSC), files, encoded data and raw pixels; resize, rotate, crop, mirror, render into, and PNG or JPEG encoding (HEIC with the Store's HEIF extension). Views decode on the thread pool at their own size in pixels and redo it when the size or density changes, as iOS does; all four resize modes, tint (template rendering), drop shadows (Composition), `decodeSize: 'original'` and `recyclingKey`. As upstream, there are no URL sources, load events or placeholders: load a remote image in the loader's function with `fetch` (so it gets WinHTTP's TLS, credential and redirect rules) and fall back there. Image paths from JS stay in the app's folder (read only) and its temporary folder: device, UNC and network paths, `file:` URLs, device names and links or junctions out of them are refused, where iOS and Android take any path the app may use. Data decodes with Windows' own PNG, JPEG, GIF, BMP, TIFF and ICO decoders only, picked by its first bytes; WebP decodes only from bundled images (its decoder is the Store extension, not part of Windows), and SVG renders only from bundled images, as upstream never parses SVG from data. Upstream sets no decode limits (a huge image fails by running out of memory there); here every bitmap made or decoded has at most 32768 pixels a side and 64 Mi pixels (so at most 256 MiB of BGRA pixels); a header claiming more pixels than that, or more than 256 MiB in its own pixel format (a 16-bit RGBA PNG takes 8 bytes a pixel), is refused before decoding; each decode reserves what it may need while it runs (its source pixels, twice that for any JPEG, and its output) from 1 GiB shared by all decodes, waiting its turn in order, so large images decode one after another rather than all at once (a decode needing at most 16 MiB, or a synchronous one, goes ahead of the turns as soon as it fits; a waiting decode holds its thread: a pool thread, or the UI thread for a synchronous call); an ICO whose first image is a PNG or bitmap over 256 a side is refused from that image's header; a JPEG's or TIFF's EXIF orientation is read from its bytes and applied in memory; encoded data over 256 MiB is refused; and decodes still running at a reload or the exit are abandoned.
- **Appearance**: light and dark, following the system setting or `Appearance.setColorScheme`.
- **Navigation**: `createBottomTabNavigator`, and `createStackNavigator` with a navigation bar, push and pop transitions (following Windows' animation effects setting), back by the Back button, Alt+Left, the Back key or the mouse's back button, and `modal` screens in sheets over the window. `ViewController.present` and `dismiss` show controllers in the same sheets. `createSplitNavigator` shows a sidebar, the detail and an inspector, and collapses to one column when narrow; stack screens with a `sharedElementId` move their `SharedElement` between screens.
- **Also**: `Application.reloadRuntime` (a new runtime and root window in the old window's place), `Linking.openURL` (refuses file URLs like macOS, and `shell:` and other dangerous Windows schemes, a best-effort list, so allowlist the schemes you expect in untrusted input; an elevated app opens only web and mail URLs, through Explorer so they open unelevated), timers, `requestAnimationFrame`, `performance`, URL.

Every other class is a generated stub that throws `<Class>.<member> is not implemented on Windows yet`. [PARITY.md](PARITY.md) lists every spec member.

## Requirements

To build:

- Windows 10 2004 (build 19041) or later, x64
- Visual Studio 2022 (17.14+) or 2026, or their Build Tools, with the C++ workload and **C++ Clang Compiler for Windows** (clang 19+)
- A Windows SDK, 10.0.22621 or later, with its UWP/WinRT tools (`midl`)
- CMake 3.29+, Ninja, Python 3 (a real install, not the Microsoft Store alias)
- Bun 1.4.4+
- Recommended: long paths enabled, Developer Mode (for symlinks), and `git config core.autocrlf false`

To run, the **Windows App Runtime 2.7.2** or a later 2.x (x64) must be installed: apps are unpackaged and find it through the Windows App SDK bootstrapper, which `build` copies next to the executable. Install it with the official installer, `https://aka.ms/windowsappsdk/2.7/2.7.2/windowsappruntimeinstall-x64.exe`. The `Microsoft.WindowsAppRuntime.2` winget package can lag behind and be too old.

`nitro-ui-windows doctor` checks all of these.

## Commands

```sh
bunx nitro-ui-windows doctor     # check the toolchain and the Windows App Runtime
bunx nitro-ui-windows init       # add windows/config.json and windows/app.manifest
bunx nitro-ui-windows prepare    # run the Windows nitrogen pass and stage .nitro/windows
bunx nitro-ui-windows build      # build windows/build/Debug/<Name>.exe (--release for Release)
bunx nitro-ui-windows run        # build and launch, replacing a running instance (--attach to stream its log)
```

Debug builds load `main.js` from next to the executable. Release builds load Hermes bytecode (`main.hbc`) and compile the NitroUI framework into the executable with Static Hermes. A Release build has no PDB next to it; `build --release --symbols <directory>` writes one (line tables only, for reading crash dumps) to that directory, and the executable names it by its file name alone. `create` and `start` (a dev server) are not available yet.

The executable's output (`.nitro/windows/logs/<config>.log` with `run`) has machine-readable lines such as `NITRO_LAUNCHED`, `NITRO_FIRST_FRAME`, `NITRO_RUNTIME_DESTROYED` and `NITRO_EXIT` (with `undelivered_ui_tasks`, UI-thread tasks refused after shutdown, whose captures are leaked rather than released off the UI thread). For tests, `NITRO_TEST_SCRIPT="<ms> <step> [argument]; ..."` runs these steps after launch: `dump <file.json>` (the view tree with native and Starlight frames), `shot <file.png>` (a screenshot rendered in-process), `scale <factor>` (emulates a display scale), `resize <width>x<height>`, `theme light|dark|auto`, `tap` (the first tappable view), `stats`, and `exit`.

When an app crashes, `NITRO_WINDOWS_CRASH_REPORT=1` (on in the example's self-test too) prints what ended it and where: `NITRO_CRASH`, `NITRO_FAULT` and `NITRO_ESCAPED` lines with their frames, and a minidump in `NITRO_WINDOWS_CRASH_DUMPS=<directory>`. Exception messages are printed as they are, so the log may hold what they say. The report calls the crash handlers that were there before it, and the process ends as it would without it, with Windows' exit code (`run` keeps its low byte: 123 for a stowed exception, 5 for an access violation, 3 for abort), not codes of its own. Without the variable, none of it is installed: start-up reads two environment variables and nothing else.

## Native code in the app

C++ files in the app's `windows/native/` are compiled into its executable. They can include the WinUI and renderer headers and use `NitroWindows/AppHost.hpp`, the host's API for app code: a launch hook, the root window and view, the JS runtime, timers, in-process screenshots and a teardown hook. [`apps/windows-example`](../../apps/windows-example) uses it for its self-test.

## How it builds

`prepare` never writes into `node_modules`. Everything goes under `.nitro/windows/`:

- `packages/`: junctions to the installed NitroUI, nitro-core, and Hermes packages.
- `codegen/<Lib>/`: a copy of each native module's specs, rewritten to C++ for nitrogen.
- `generated/<Lib>/`: nitrogen's C++ bindings plus the throwing stubs.
- `nuget/`: the Windows App SDK packages, pinned by version and SHA-512.
- `generated/cppwinrt/`: the C++/WinRT projection.
- `app-native/`: a junction to the app's `windows/native/`, when it has one.
- `CMakeLists.txt`, `toolchain-clang.cmake`: the generated build files.

`build` compiles it with clang's GNU driver (`x86_64-pc-windows-msvc`), lld, and Ninja inside the Visual Studio developer environment. The renderer's XAML panel is a WinRT class: `midl` and `cppwinrt -component` generate its base from `native/nitro-ui-renderer/idl/NitroPanel.idl` during the build. The WinUI sources share a precompiled header. On a 6-core machine, a cold build takes about three minutes and an incremental one after a renderer change about 20 seconds.

## Source layout

- `native/host/`: the WinUI 3 app host (`main.cpp`) and `AppHost`.
- `native/nitro-ui-renderer/`: the renderer (`WinView` and the view classes, `Window`, `ViewController`, `Application`, `Appearance`, images) and the `NitroPanel` IDL.
- `native/nitro-ui-navigation/`, `native/nitro-ui-glass/`, `native/nitro-links/`: the classes of those packages that the default template uses.
- `native/nitro-networking/`: `fetch`'s native side (`Networking`, `Response`, `FetchCancellation`) and `WebSocket`, on WinHTTP.
- `native/nitro-ui-core/`, `native/nitro-core/`, `native/nitro-ui-runtime/`: core classes, nitro-core's Windows platform files, and the Hermes runtime.

All XAML is created, used and released on the UI thread. Hermes finalizes views on its own thread, so a view hands its XAML element to the UI thread instead of releasing it there.
