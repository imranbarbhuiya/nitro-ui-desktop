# nitro-ui-windows

Windows target and CLI for NitroUI `0.8.0` apps on x64 and ARM64. It builds your app into a WinUI 3 executable that runs the JavaScript on Hermes and renders NitroUI's views with XAML, and packages it as a zip or an MSIX that carries its own Windows App Runtime. A fresh `create-nitro-ui@0.8.0` app shows its default screen: the tab navigator (as a WinUI `SelectorBar`), views, text and bundled images.

What works:

- **Views**: `View` (background, border, corner radius, clipping, opacity, transforms, box shadows: outset and inset, with blur, spread and offset), `MaskedView`, `Text` (with imported `.ttf` and `.otf` fonts, `Fonts.registerFont` and `lineCount`), `Image` (see **Images**).
- **Scrolling**: `ScrollView` on a WinUI `ScrollViewer`, vertical and horizontal, with `onScroll` every frame. Mouse wheel, precision touchpad, touch, and Page Up/Down and arrow keys once focused; the Scroll pattern in UI Automation. Indicators can be hidden; WinUI has no overscroll bounce. `List` is virtualized: only the rows in and near view have cells, recycled by row type, with self-sizing rows that keep the rows in view in place, anchors, content padding, animated snapshot changes, and refresh by F5 or a touch pull. Content longer than 16,777,216 points is reported as an error: WinUI keeps positions in 32-bit floats.
- **Text input**: `TextInput` on a WinUI `TextBox`, single-line or multiline, with placeholder, selection, focus and blur, `onBeforeTextChange` filters, and `setText` that leaves an IME composition alone. UI Automation sees an Edit with the Value and Text patterns, named by its placeholder. `Keyboard.dismiss` ends editing.
- **Layout**: Starlight. NitroUI points are WinUI DIPs: the window lays out again when it is resized or moved to a display with another scale.
- **Input**: `TapGestureRecognizer` (double taps and multi-finger taps too), `LongPressGestureRecognizer` and `PanGestureRecognizer` with the primary mouse button, touch (with `numberOfTouches`) or the pen tip. The view captures the pointer; translation and velocity come in any view's coordinates; a scroll view that takes a touch over cancels the gesture; a right click starts nothing. Tappable container views are Buttons with the Invoke pattern in UI Automation, so screen readers and UI test tools can press them. `ViewController.addOnKeyPressedListener` gets keys while its view is shown, with `command` and `control` both meaning Ctrl.
- **Animation**: `View.animate` (linear and ease curves) and `View.animateSpring` animate opacity, translation, scale and rotation with Composition; the returned `Animator` starts (after a delay too), pauses, resumes and stops, in place or at the end. Every run completes once, also when its view is removed or the app quits. With Windows' Animation effects off, changes apply at once.
- **Networking**: `fetch` (with `Headers`, `AbortController` and streamed bodies) and `WebSocket` from `nitro-networking`, on WinHTTP: the system proxy settings and certificate store, TLS 1.2 and 1.3 only, HTTP/2, redirects with fetch's rules (never from https to http), backpressure on streamed bodies, and requests and sockets cancelled by a reload or the exit. WinHTTP decodes gzip and deflate itself and takes `Content-Encoding` and `Content-Length` out of the headers. It never answers an authentication challenge, so the user's Windows credentials go to no server, and a proxy that needs a logon returns its 407 to JS. Each request runs on a thread of its own and each WebSocket on two, with no cap on how many run at once.
- **Images**: `Image`, `ImageFactory`, `ImageLoader` and `ImageView` on WIC and Direct2D. Bundled assets (SVG, and the PNG, JPEG or WebP variant nearest the display's scale; WebP with the WebP Image Extension from the Microsoft Store, preinstalled on Windows 10 1809 and later and Windows 11 but not on Windows Server or LTSC), files, encoded data and raw pixels; resize, rotate, crop, mirror, render into, and PNG or JPEG encoding (HEIC with the Store's HEIF extension). Views decode on the thread pool at their own size in pixels and redo it when the size or density changes, as iOS does; all four resize modes, tint (template rendering), drop shadows (Composition), `decodeSize: 'original'` and `recyclingKey`. As upstream, there are no URL sources, load events or placeholders: load a remote image in the loader's function with `fetch` (so it gets WinHTTP's TLS, credential and redirect rules) and fall back there. Image paths from JS stay in the app's folder (read only) and its temporary folder: device, UNC and network paths, `file:` URLs, device names and links or junctions out of them are refused, where iOS and Android take any path the app may use. Data decodes with Windows' own PNG, JPEG, GIF, BMP, TIFF and ICO decoders only, picked by its first bytes; WebP decodes only from bundled images (its decoder is the Store extension, not part of Windows), and SVG renders only from bundled images, as upstream never parses SVG from data. Upstream sets no decode limits (a huge image fails by running out of memory there); here every bitmap made or decoded has at most 32768 pixels a side and 64 Mi pixels (so at most 256 MiB of BGRA pixels); a header claiming more pixels than that, or more than 256 MiB in its own pixel format (a 16-bit RGBA PNG takes 8 bytes a pixel), is refused before decoding; each decode reserves what it may need while it runs (its source pixels, twice that for any JPEG, and its output) from 1 GiB shared by all decodes, waiting its turn in order, so large images decode one after another rather than all at once (a decode needing at most 16 MiB, or a synchronous one, goes ahead of the turns as soon as it fits; a waiting decode holds its thread: a pool thread, or the UI thread for a synchronous call); an ICO whose first image is a PNG or bitmap over 256 a side is refused from that image's header; a JPEG's or TIFF's EXIF orientation is read from its bytes and applied in memory; encoded data over 256 MiB is refused; and decodes still running at a reload or the exit are abandoned.
- **Appearance**: light and dark, following the system setting or `Appearance.setColorScheme`.
- **Dates and numbers**: `Intl`, `toLocaleString()` and `localeCompare()` in every language Windows knows, in the user's language and time zone by default.
- **Navigation**: `createBottomTabNavigator`, and `createStackNavigator` with a navigation bar, push and pop transitions (following Windows' animation effects setting), back by the Back button, Alt+Left, the Back key or the mouse's back button, and `modal` screens in sheets over the window. `ViewController.present` and `dismiss` show controllers in the same sheets. `createSplitNavigator` shows a sidebar, the detail and an inspector, and collapses to one column when narrow; stack screens with a `sharedElementId` move their `SharedElement` between screens.
- **Widgets**: `*.widget.tsx` files from `nitro-ui-widgets` appear on the Widgets Board of Windows 11 when the app is installed as an MSIX. See [Widgets on Windows](https://github.com/imranbarbhuiya/nitro-ui-desktop/blob/main/packages/nitro-ui-macos/docs/widgets.md#on-windows).
- **Also**: `Application.reloadRuntime` (a new runtime and root window in the old window's place), `Linking.openURL` (refuses file URLs like macOS, and `shell:` and other dangerous Windows schemes, a best-effort list, so allowlist the schemes you expect in untrusted input; an elevated app opens only web and mail URLs, through Explorer so they open unelevated), timers, `requestAnimationFrame`, `performance`, URL.

[PARITY.md](PARITY.md) lists every NitroUI spec member and how it works on Windows. Native packages from other authors link too. A class without Windows code throws `<Class>.<member> has no Windows implementation` when you call it.

### Desktop APIs

Try the [Desktop tab in the Windows example](https://github.com/imranbarbhuiya/nitro-ui-desktop/tree/main/apps/windows-example#desktop-tab). Its two panels demonstrate the ten desktop APIs, including how to release a window, tray icon and global shortcut when you leave the screen.

Install the matching release of `nitro-ui-desktop` and run `bunx nitro-ui-windows prepare`. Windows supports `DesktopApp`, `DesktopShell`, the system clipboard (`getDesktopClipboard()`), `DesktopShortcuts` and `createDesktopWindow()`. `DesktopMenu` adds a WinUI menu bar to each window and opens native context menus. `DesktopTray` puts an icon with an optional menu in the notification area.

`DesktopDialog` opens Windows file and folder pickers, save dialogs and message boxes. `DesktopNotifications` sends local app notifications with up to five actions. Run without elevation and check `getPermissionStatus()` before sending. See [desktop API coverage](https://github.com/imranbarbhuiya/nitro-ui-desktop/blob/main/packages/nitro-ui-desktop/PARITY.md) for platform differences.

[`useDesktopInteraction`](https://github.com/imranbarbhuiya/nitro-ui-desktop/blob/main/packages/nitro-ui-macos/docs/desktop-apis/interactions.md) adds hover, cursors, tooltips, right and middle clicks, keyboard focus and drag and drop to a view. Use `attachDesktopInteraction()` outside React. For outgoing file drags, pass absolute paths to existing files or folders on local drives.

`Button`, `Slider`, `DatePicker`, `SourceList`, `WindowToolbar` and the other [native controls](https://github.com/imranbarbhuiya/nitro-ui-desktop/blob/main/packages/nitro-ui-macos/docs/controls/index.md) are WinUI 3 controls on Windows, with the same props as on macOS.

`isDesktopSupported()` returns `true` on Windows. The Dock badge and bounce methods use the taskbar. Use `isMacOS()` for activation policy, named pasteboards, Dock menus, tray titles, tray symbols and the `'copy'` cursor.

## Requirements

To build:

- Windows 10 2004 (build 19041) or later, x64, or Windows 11 on ARM64
- Visual Studio 2022 (17.14+) or 2026, or their Build Tools, with the C++ workload and **C++ Clang Compiler for Windows** (clang 19+). To build for ARM64 (on an ARM64 PC, or cross-compiled with `--arch arm64` on an x64 one) also **MSVC C++ ARM64/ARM64EC build tools** (`Microsoft.VisualStudio.Component.VC.Tools.ARM64`), which brings the ARM64 C++ libraries and runtime redist
- A Windows SDK, 10.0.22621 or later, with its UWP/WinRT tools (`midl`); its ARM64 libraries too, to build for ARM64 (the SDK installer adds them by default)
- CMake 3.29+, Ninja, Python 3 (a real install, not the Microsoft Store alias)
- Bun 1.4.4+. On an ARM64 PC, install with `bun install --cpu="*"`: Hermes' prebuilt compilers (`nitro-hermes-windows64`) are x64 only and run under Windows' x64 emulation, and a plain install on ARM64 leaves them out. `nitro-hermes` itself offers no compilers on an ARM64 PC, so a Release build hands the bundler these, the ones CMake uses too
- Recommended: long paths enabled, Developer Mode (for symlinks), and `git config core.autocrlf false`

To run what `build` and `run` make, the **Windows App Runtime 2.7.2** or a later 2.x for the build's architecture (x64 or ARM64) must be installed: those builds find it through the Windows App SDK bootstrapper, which `build` copies next to the executable. What `package` makes carries its own (see **Ship your app**), so your users install nothing. Install it with the official installer, `https://aka.ms/windowsappsdk/2.7/2.7.2/windowsappruntimeinstall-x64.exe` (`…-arm64.exe` on ARM64). The `Microsoft.WindowsAppRuntime.2` winget package can lag behind and be too old.

`nitro-ui-windows doctor` checks all of these for the PC's own architecture, except Hermes' compilers on an ARM64 PC: if they're missing, the first build stops and says to run `bun install --cpu="*"`.

## Start

On Windows, create a new app:

```sh
bunx nitro-ui-windows create MyApp
cd MyApp
bunx nitro-ui-windows doctor   # check the toolchain in Requirements above
bun run windows:start           # dev server: press d to build and launch the app
```

`create` runs `bun x create-nitro-ui@0.8.0 <dir> --no-install`, adds `nitro-ui-windows` to the app's dependencies, runs `init`, then `bun install` and `prepare`. `prepare` skips the steps that need Visual Studio and the Windows SDK; the first build runs them.

| Option | Default | What it does |
| --- | --- | --- |
| `<AppName>` | Required | Directory to create, which must be new or empty. Its last path segment is the app name: ASCII letters and numbers, starting with a letter, and not a Windows device name such as `CON` or `COM1`. A name it can't use stops `create` before anything is downloaded or written. |
| `--no-install` | Off | Stop after `init`. Run `bun install` in the app yourself; the first build runs `prepare`. |
| `--package <spec>` | The running `nitro-ui-windows` version | Dependency spec written for `nitro-ui-windows`, such as a version, a URL, or a path to a tarball or folder, with or without `file:`. A relative path is taken from where you run `create`. Start a folder's path with `./` or `../`: Bun reads `dist/folder` as a GitHub repository. |
| `--verbose` | Off | Print each command `create` runs and all of its output, including `create-nitro-ui`'s. |

`create` needs the network for `create-nitro-ui` and the install, and stops with the failing command when either fails. If the install or `prepare` fails, the app is already there: fix the problem and run the command the error ends with, not `create` again, which stops on a folder with files in it.

### What you should see

`create` ends with `Created MyApp with Windows support.` and the commands to run next. `doctor` lists each requirement it checked. After `bun run windows:start`, press `d`: when the build finishes, the Debug app opens a window on the template's Home screen, with the NitroUI logo, the word NitroUI, and the line `Edit src/App.tsx to get started.`

To see a change, edit that line in `src/App.tsx` and save: the app loads its JavaScript from the dev server, so the window updates without another build.

### Add Windows to an existing app

From the root of a NitroUI 0.8.0 app:

```sh
bun add nitro-ui-windows
bunx nitro-ui-windows doctor
bunx nitro-ui-windows init
bun run windows:start
```

`init` adds `windows/config.json`, `windows/app.manifest`, the `windows`, `windows:start`, `windows:build` and `windows:package` scripts and the Windows build directories to `.gitignore`. The `d` key works only when `start`'s input is a terminal; with piped input, in CI or in a task runner without one, keep `start` running and launch the app with `bun run windows` instead (add `--server http://127.0.0.1:<port>` if `start` runs on another `--port`). `start` serves Windows bundles only, so its key list has no iOS or Android keys; pressing `i` or `a` there says to run those apps against `nitro-ui start`. The first build compiles Hermes and takes several minutes; later builds are incremental.

## Commands

```sh
bunx nitro-ui-windows create     # create a new NitroUI app ready for Windows (see Start)
bunx nitro-ui-windows doctor     # check the toolchain and the Windows App Runtime
bunx nitro-ui-windows init       # add windows/config.json, windows/app.manifest, the package.json scripts and .gitignore entries
bunx nitro-ui-windows start      # dev server; press d in its terminal to build and launch the app
bunx nitro-ui-windows prepare    # run the Windows nitrogen pass and stage .nitro/windows
bunx nitro-ui-windows build      # build windows/build/Debug/<Name>.exe (--release for Release; --arch arm64 for windows/build/arm64/Debug)
bunx nitro-ui-windows run        # build and launch, replacing a running instance (--attach to stream its log)
bunx nitro-ui-windows package    # build Release with the Windows App Runtime in it, as a zip or an MSIX (see Ship your app)
```

Debug builds load the app from the dev server `nitro-ui-windows start` runs on 127.0.0.1 (on `--port`, else the port of `NITRO_DEV_SERVER_URL`, else 8081), with Fast Refresh, the error sheet symbolicated by the server, a dev menu (Ctrl+D), and Ctrl+R to reload. `run` loads from `--server`, else `NITRO_DEV_SERVER_URL`, else `http://127.0.0.1:8081`, and launches only once that server answers. The dev menu's launcher window picks another server or a bundle saved from an earlier session; it also opens when the executable is started on its own and its server cannot be reached. `run --no-dev-server` runs the `main.js` bundled next to the executable instead. Release builds load Hermes bytecode (`main.hbc`) and compile the NitroUI framework into the executable with Static Hermes, with none of the dev tools. A Release build has no PDB next to it; `build --release --symbols <directory>` writes one (line tables only, for reading crash dumps) to that directory, and the executable names it by its file name alone.

The executable's output (`.nitro/windows/logs/<config>.log` with `run`) has machine-readable lines such as `NITRO_LAUNCHED`, `NITRO_FIRST_FRAME`, `NITRO_RUNTIME_DESTROYED` and `NITRO_EXIT` (with `undelivered_ui_tasks`, UI-thread tasks refused after shutdown, whose captures are leaked rather than released off the UI thread). For tests, `NITRO_TEST_SCRIPT="<ms> <step> [argument]; ..."` runs these steps after launch: `dump <file.json>` (the view tree with native and Starlight frames), `shot <file.png>` (a screenshot rendered in-process), `scale <factor>` (emulates a display scale), `resize <width>x<height>`, `theme light|dark|auto`, `tap` (the first tappable view), `stats`, and `exit`.

## Ship your app

For apps that use [local notifications](https://github.com/imranbarbhuiya/nitro-ui-desktop/blob/main/packages/nitro-ui-macos/docs/desktop-apis/notifications.md#windows-activation), prefer MSIX for upgrades. Windows App SDK 2.7.2 keeps the first executable path registered for an unpackaged app ID. Install zip updates at the same path so notification clicks can still open the app. Use a separate `appId` for side-by-side Debug builds.

```sh
bunx nitro-ui-windows package                                  # windows/dist/<Name>-<version>-x64.zip
bunx nitro-ui-windows package --format msix --cert-thumbprint <sha1>   # windows/dist/<Name>-<version>-x64.msix, signed
```

`package` builds Release and lays it out in `windows/dist/<Name>-<version>-x64/` with everything it needs to run on a PC that has nothing installed: the executable, `main.hbc` and the assets, the Windows App Runtime 2.7.2 (WinUI 3, its composition and windowing, and the Windows App SDK's foundation) with its resources merged into `resources.pri`, the Visual C++ runtime DLLs (all of those in the newest `Microsoft.VC*.CRT` redist folder of your Visual Studio: VC143 for 2022, VC145 for 2026), and the licences of all of these in `licenses\`. From the build output it takes only those files, never what the app wrote there while it ran. The executable's manifest registers the runtime's WinRT classes (registration-free WinRT); that manifest is what tells the host to load the runtime from its own folder instead of calling the bootstrapper (the DLLs merely lying next to a plain build do not), so the installed runtime is neither needed nor used, and an app whose copy is missing says so instead of falling back. This repository's CI checks the example's zip on a separate runner, away from the build tree: unzipped, the app must report `NITRO_HOST runtime=self-contained` (the host calls the bootstrapper, which finds an installed runtime, only for `runtime=installed`), with no bootstrapper error, and load the runtime and WinUI from its own folder, none from an installed runtime, and every Visual C++ runtime DLL it loads (`vcruntime*`, `msvcp*`, `vccorlib*`, `concrt*`) too. GitHub's Windows images come with the Windows App Runtime 2.x installed, so CI shows that the app does not use an installed runtime, not that it runs on a PC without one. Of the MSIX, CI only reads the `AppxManifest.xml` (it must register WinUI's classes itself and depend on no framework package); it does not install or run it, and an installed MSIX reports `runtime=package`. `windows/build/Release` is not that: it still needs the runtime installed. `package` checks the Windows SDK tools and the C++ runtime (that the redist folder has the DLLs the app and the Windows App Runtime import) before it builds. `--skip-build` packages the last Release build only if this version of `nitro-ui-windows` built it from the current `windows/config.json` and none of the files `package` takes from it (the executable, `main.hbc`, the assets) has changed, appeared or gone since, going by the SHA-256 of each recorded at the end of that build; a build deletes the record as it starts, so one that fails or is stopped leaves none. Otherwise it stops and says why. Ship one of these:

- **The zip** (default): unzip anywhere the user can write to and run `<Name>.exe`. There is no installer, Start menu entry, uninstaller or update. You can also put the folder (`--format folder`) in an installer of your own.
- **An MSIX** (`--format msix`): installed per user with a Start menu entry and a clean uninstall, updated by installing a newer version. Its identity comes from `windows/config.json`: `appId` is the package name, `publisher` the publisher and `version` the version. It carries the runtime too, registering the runtime's classes in its own `AppxManifest.xml`, with no dependency on the Windows App Runtime framework package. Its icons come from the [app icon](#app-icon). To use your own, put `StoreLogo.png` (50×50), `Square44x44Logo.png` and `Square150x150Logo.png` in `windows/Assets/`; without either, `package` makes plain placeholders.

For the example app, the zip is 27.7 MB and the MSIX 28.5 MB; unpacked, 75.3 MB, of which the Windows App Runtime is about 53 MB and the C++ runtime 1.4 MB. Carrying the runtime costs no start-up time: the example's Release build reaches its first frame about 0.25 s after the process starts either way, self-contained or through the bootstrapper.

### App icon

Set `icon` in `windows/config.json` to a path relative to the app root:

```json
{ "icon": "windows/icon.png" }
```

Use a square `.png` of at least 256×256, or an `.ico`. The executable, its windows, the taskbar and tray icons without a picture of their own show it. A `.png` also makes the MSIX icons; with an `.ico`, add those to `windows/Assets/`. Without `icon`, Windows shows a generic one.

### Signing

**Signing.** Windows installs only a signed MSIX, from a certificate the PC trusts, and the certificate's subject must equal `publisher`, written as Windows shows the subject: `CN="Contoso, Ltd.", O="Contoso, Ltd.", L=Redmond, S=Washington, C=US, OID.2.5.4.15=Private Organization` for an EV certificate, say, quoted values and `OID.` attributes included. `package` compares the two as distinguished names and stops before signing an MSIX when they differ.

- `--cert-thumbprint <sha1>` signs with a certificate in your user store (`Cert:\CurrentUser\My`), which also covers one on a hardware token. Use it in CI: import the certificate in an earlier step (or use a signing service) and pass its thumbprint.
- `--cert <file.pfx>` signs with a .pfx. `package` reads it before it builds, its private key held in memory only, so that a wrong password or a subject that is not `publisher` stops it early. It puts the file's signing certificate, alone, into your user store (`Cert:\CurrentUser\My`, its private key marked not exportable) only for the signing, and signs by thumbprint. For the same time the file's intermediate certificates go into your intermediate authorities store (`CurrentUser\CA`), unless they are there already, so that the signature carries them; a self-signed root in the file is left out (adding one to `CurrentUser\Root` asks you). Right after, it removes all it added, the private key and the store's record of the key included: also when signing fails, and on Ctrl+C, Ctrl+Break, a closed console or termination (`SIGINT`, `SIGBREAK`, `SIGTERM`, `SIGHUP`). The import and the removal run in a console of their own, so a signal never stops them halfway: on one, `package` waits for the import to finish and then for the removal, up to 10 s each, and stops either one that takes longer, saying what is left. It notes what it imports in `%LOCALAPPDATA%\nitro-ui-windows\imported-certificates.json` first, with its process ID and start time, so if it is killed before it can clean up, a removal fails or is cut short, the next `package` removes those certificates. Runs that sign under one user account take turns: each holds a lock (in your logon session) from its first look at the certificate until it has removed what it imported, and another waits for it, so that one run never removes a certificate or an intermediate that another is signing with, nor takes one that another imported for yours. A `package` that does not sign does not wait: it removes what earlier runs left only when no run is signing. It never removes a certificate that the entry of a run still going names, and it says which it left. A signing certificate that was in the store with its private key already is used as it is and stays; one that was there without its key (a public copy only) is imported over and put back as it was. The password comes from `NITRO_WINDOWS_CERT_PASSWORD`. It is on no command line (signtool's `/p` would put it where process listings and audit logs show it), and only the PowerShell that reads and imports the .pfx gets it: `package` takes it out of its own environment as it starts, so nothing else it starts (the bundler, CMake, the compilers) sees it, and that PowerShell takes it out of its own as soon as it has read it, before anything could start a child process. The Visual Studio developer environment it caches in `.nitro/windows/devenv.json` holds only what `VsDevCmd.bat` changed, without any variable whose name looks like a secret (`PASSWORD`, `TOKEN`, `SECRET`, `API_KEY`, `_PAT`, `_PWD`, `DATABASE_URL`, `HTTPS_PROXY` and the like).
- `--timestamp-url <url>` (your certificate authority's RFC 3161 timestamp server) keeps the signature valid after the certificate expires.

`package` signs the executable of a zip or folder, and the .msix itself. To sign by hand, or with a service such as Azure Trusted Signing, run `signtool` from the Windows SDK on the file, with the certificate in your user store (`Import-PfxCertificate` imports a .pfx):

```sh
signtool sign /fd SHA256 /s My /sha1 <thumbprint> /tr <timestamp-url> /td SHA256 windows/dist/<Name>-<version>-x64/<Name>.exe
```

The zip is signed inside, so sign before zipping: use `--format folder`, sign the executable, and zip the folder yourself.

**Test certificate.** `--test-cert` creates a self-signed code-signing certificate for `publisher` in your user store (`Cert:\CurrentUser\My`, valid for a year, reused on later runs), signs with it, and writes its public part next to the package as `<Name>-<version>-x64.cer`. A test PC installs the MSIX after trusting that .cer once from an administrator PowerShell: `Import-Certificate -FilePath <file.cer> -CertStoreLocation Cert:\LocalMachine\TrustedPeople`. Never ship with it. `package` prints the thumbprint; remove the certificate and its private key with `Remove-Item Cert:\CurrentUser\My\<thumbprint> -DeleteKey`, and the .cer from a test PC's `Cert:\LocalMachine\TrustedPeople` store with `Remove-Item`. With Developer Mode on, `Add-AppxPackage -Register windows\dist\<Name>-<version>-x64-msix\AppxManifest.xml` installs the unsigned layout for a quick try on your own PC.

**Licences.** `licenses\` in the layout (and in the zip and the MSIX) holds the licence and notice files of what `package` bundles: each Windows App SDK package's licence (`Microsoft.WindowsAppSDK.*.license.txt`) and WinUI's `NOTICE.txt`, WebView2's BSD-style licence and its notice (for `Microsoft.Web.WebView2.Core.dll`), and `Microsoft.VCRuntime.txt`, a note on the C++ runtime DLLs. In short, and not as legal advice (the files are what counts): the Windows App SDK licence lets you redistribute the files its NuGet packages place with your app, and its section 3(a)(i) says this covers self-contained deployments; section 3(b) sets conditions on that, among them that you require your distributors and end users to agree to terms that protect Microsoft at least as much as that licence does, and that you indemnify Microsoft against claims related to the distribution or use of your app. The C++ runtime DLLs are Visual Studio's Distributable Code: holders of a valid Visual Studio licence may redistribute them, unmodified, with their apps. WebView2's licence asks that a binary redistribution reproduce its copyright notice, conditions and disclaimer. Keep `licenses\` in what you ship.

**SmartScreen.** An executable downloaded from the internet shows "Windows protected your PC" until its signer has built a reputation with Microsoft Defender SmartScreen: unsigned files every time, files signed with a new certificate (OV or EV alike) until enough users have run them. The warning comes from the Mark of the Web on the download, so it also shows for an executable unzipped from a downloaded zip. An MSIX installs only when its certificate is trusted, and App Installer shows its publisher; one from the Microsoft Store is signed by the Store.

**ARM64.** `build`, `run` and `package` take `--arch x64|arm64`, and default to the PC's own architecture. ARM64 builds go to `windows/build/arm64/<config>` and package as `windows/dist/<Name>-<version>-arm64` (zip or MSIX) with the Windows App Runtime's and Visual C++ runtime's ARM64 DLLs; `package` refuses a layout with a DLL or executable for another architecture. An x64 PC cross-compiles for ARM64 but cannot run what it builds: `run --arch arm64` there needs `--build-only`. Hermes' compilers stay x64 and run under emulation on an ARM64 PC. This repository's CI builds the example natively on a Windows 11 ARM64 runner and runs its Debug and Release self-tests there; building x64 on an ARM64 PC is supported but not run in CI. ARM64EC and 32-bit x86 are not supported.

Known limits: `Fonts.registerFont` keeps its copies in the package's LocalState in an installed MSIX, and next to the executable otherwise, so it throws in a zip unpacked where the user cannot write, such as `Program Files`. The Windows App SDK's deployment API and push notifications need the installed runtime and are left out. Local app notifications work with the self-contained runtime.

## Native code in the app

C++ files in the app's `windows/native/` are compiled into its executable. They can include the WinUI and renderer headers and use `NitroWindows/AppHost.hpp`, the host's API for app code: a launch hook, the root window and view, the JS runtime, timers, in-process screenshots and a teardown hook. [`apps/windows-example`](https://github.com/imranbarbhuiya/nitro-ui-desktop/tree/main/apps/windows-example) uses it for its self-test.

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
