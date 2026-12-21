# NitroUI 0.6.1 Windows Feature Parity (beta)

A starter matrix: every member of every Nitrogen spec in NitroUI `0.6.1` (the same list as the [macOS matrix](../nitro-ui-macos/PARITY.md)) and what `nitro-ui-windows` does with it. Classes without a Windows implementation are generated stubs whose members throw `<Class>.<member> is not implemented on Windows yet`.

Status legend:
- `works`: matches iOS behavior on Windows
- `Windows equivalent`: implemented with WinUI 3 / Win32 semantics
- `no-op by design`: accepted without throwing where the concept does not apply to Windows
- `partial`: accepted, but only part of the behavior is there yet (the note says which part)
- `missing`: throws `not implemented on Windows yet`

Totals: 265 `works`, 31 `Windows equivalent`, 0 `missing`, 11 `partial`, 18 `no-op by design`.

## nitro-ui-core

| Spec | Member | Status | Notes |
| --- | --- | --- | --- |
| `AnimationFrameScheduler` | `constructor` | `works` | Ticks on `CompositionTarget::Rendering` in the WinUI host |
| `AnimationFrameScheduler` | `requestAnimationFrame()` | `works` | Ticks on `CompositionTarget::Rendering` in the WinUI host |
| `AnimationFrameScheduler` | `cancelAnimationFrame()` | `works` | Ticks on `CompositionTarget::Rendering` in the WinUI host |
| `Logger` | `static debug()` | `works` | `OutputDebugString` and stderr |
| `Logger` | `static info()` | `works` | `OutputDebugString` and stderr |
| `Logger` | `static warn()` | `works` | `OutputDebugString` and stderr |
| `Logger` | `static error()` | `works` | `OutputDebugString` and stderr |
| `NativeURL` | `static parse()` | `works` | Upstream portable C++ (Ada), compiled unchanged |
| `NativeURL` | `static canParse()` | `works` | Upstream portable C++ (Ada), compiled unchanged |
| `NativeURL` | `origin` | `works` | Upstream portable C++ (Ada), compiled unchanged |
| `NativeURL` | `href` | `works` | Upstream portable C++ (Ada), compiled unchanged |
| `NativeURL` | `setHref()` | `works` | Upstream portable C++ (Ada), compiled unchanged |
| `NativeURL` | `protocol` | `works` | Upstream portable C++ (Ada), compiled unchanged |
| `NativeURL` | `username` | `works` | Upstream portable C++ (Ada), compiled unchanged |
| `NativeURL` | `password` | `works` | Upstream portable C++ (Ada), compiled unchanged |
| `NativeURL` | `host` | `works` | Upstream portable C++ (Ada), compiled unchanged |
| `NativeURL` | `hostname` | `works` | Upstream portable C++ (Ada), compiled unchanged |
| `NativeURL` | `port` | `works` | Upstream portable C++ (Ada), compiled unchanged |
| `NativeURL` | `pathname` | `works` | Upstream portable C++ (Ada), compiled unchanged |
| `NativeURL` | `search` | `works` | Upstream portable C++ (Ada), compiled unchanged |
| `NativeURL` | `hash` | `works` | Upstream portable C++ (Ada), compiled unchanged |
| `NativeURLSearchParams` | `constructor` | `works` | Upstream portable C++ (Ada), compiled unchanged |
| `NativeURLSearchParams` | `size` | `works` | Upstream portable C++ (Ada), compiled unchanged |
| `NativeURLSearchParams` | `reset()` | `works` | Upstream portable C++ (Ada), compiled unchanged |
| `NativeURLSearchParams` | `append()` | `works` | Upstream portable C++ (Ada), compiled unchanged |
| `NativeURLSearchParams` | `remove()` | `works` | Upstream portable C++ (Ada), compiled unchanged |
| `NativeURLSearchParams` | `get()` | `works` | Upstream portable C++ (Ada), compiled unchanged |
| `NativeURLSearchParams` | `getAll()` | `works` | Upstream portable C++ (Ada), compiled unchanged |
| `NativeURLSearchParams` | `has()` | `works` | Upstream portable C++ (Ada), compiled unchanged |
| `NativeURLSearchParams` | `set()` | `works` | Upstream portable C++ (Ada), compiled unchanged |
| `NativeURLSearchParams` | `sort()` | `works` | Upstream portable C++ (Ada), compiled unchanged |
| `NativeURLSearchParams` | `serialize()` | `works` | Upstream portable C++ (Ada), compiled unchanged |
| `NativeURLSearchParams` | `entry()` | `works` | Upstream portable C++ (Ada), compiled unchanged |
| `Performance` | `constructor` | `works` | `QueryPerformanceCounter` monotonic clock |
| `Performance` | `timeOrigin` | `works` | `QueryPerformanceCounter` monotonic clock |
| `Performance` | `now()` | `works` | `QueryPerformanceCounter` monotonic clock |
| `Platform` | `static OS` | `Windows equivalent` | Native returns `ios`; the bundler plugin replaces static and runtime `Platform.OS` with `'windows'` |
| `Timers` | `constructor` | `works` | Thread-pool timers that post to the UI thread |
| `Timers` | `setTimeout()` | `works` | Thread-pool timers that post to the UI thread |
| `Timers` | `clearTimeout()` | `works` | Thread-pool timers that post to the UI thread |
| `Timers` | `setInterval()` | `works` | Thread-pool timers that post to the UI thread |
| `Timers` | `clearInterval()` | `works` | Thread-pool timers that post to the UI thread |

## nitro-links

`prepare` links the package when the app depends on it, with a Win32 `HybridLinking`.

| Spec | Member | Status | Notes |
| --- | --- | --- | --- |
| `Linking` | `static openURL()` | `works` | `Windows.System.Launcher`; an elevated process opens only http, https and mailto URLs, through Explorer's `ShellExecute` with the canonical URI, so the browser or mail client runs unelevated (refused when Explorer is not running; resolves once Explorer has the URL). Like macOS, rejects file URLs (pointing to `DesktopShell.openPath`), and also `shell:` URLs, schemes Windows opens with system tools that can run code (`search-ms`, `search`, `ms-msdt`, `ms-officecmd`, `its`, `ms-its`, `mk`, `hcp`, `ms-appinstaller`, `ms-cxh`, `ms-cxh-full`), mailto URLs with an `attach` or `attachment` field, URLs with whitespace, control characters or a raw `"`, URLs over 32 KB, and scheme-less strings. The scheme list is best effort: apps should allowlist the schemes they expect in untrusted input |

## nitro-ui-runtime

`nitro-ui-runtime` defines no `.nitro.ts` HybridObject specs. On Windows its native side is this package's:

| Component | Status | Notes |
| --- | --- | --- |
| `JSRuntime` | `Windows equivalent` | `native/nitro-ui-runtime`: Hermes (static VM, no Intl) with the Static Hermes framework unit compiled into Release executables |
| App host | `Windows equivalent` | `native/host/main.cpp`: a WinUI 3 app (`Application` and `Window` in code, `XamlControlsResources`) that tears the runtime down on the UI thread. `build` makes it unpackaged, finding the installed Windows App Runtime through the bootstrapper; `package` lays it out self-contained (the runtime next to the executable, its classes in the executable's manifest, its resources merged into `resources.pri`) as a zip, or as an MSIX that registers the runtime's classes itself. The host takes the runtime from its own folder when the executable's manifest registers the runtime's classes, from the package when it has package identity, and through the bootstrapper otherwise; a self-contained or packaged app whose runtime DLL does not load exits with `NITRO_RUNTIME_ERROR` instead of falling back to the installed runtime |
| JS globals (`console`, `URL`, timers, `requestAnimationFrame`, `performance`, microtasks) | `works` | Installed by the upstream `nitro-ui-runtime` JS entry; `fetch`, `Headers`, `AbortController` and `ReadableStream` come from `nitro-networking` (below) |

## nitro-networking

| Spec | Member | Status | Notes |
| --- | --- | --- | --- |
| `FetchCancellation` | `constructor` | `works` | A token passed to `Networking.fetch`; JS's `AbortController` uses it |
| `FetchCancellation` | `cancelled` | `works` | True once `cancel()` ran |
| `FetchCancellation` | `cancel()` | `works` | Closes the WinHTTP request at once (the server sees the connection go), rejects a pending fetch with the cancellation error and ends its body; later fetches with the token reject at once |
| `Networking` | `static fetch()` | `works` | WinHTTP on a worker thread: the system proxy settings (automatic proxy), the Windows certificate store, TLS 1.2 and 1.3 only (whatever older versions the system allows), HTTP/2 where the server offers it, gzip and deflate decoded by WinHTTP (which takes `Content-Encoding` and `Content-Length` out of the headers; iOS keeps them), 60 s timeouts as URLSession's default. WinHTTP never answers an authentication challenge: the user's Windows credentials (NTLM, Negotiate) go to no server, and a 401 reaches JS; an authenticating proxy answers 407, which reaches JS as well, so a proxy that needs a logon cannot be used yet. Redirects are followed by the implementation, with fetch's method and body rules (301/302 POST and 303 become GET), credentials dropped across origins (below), and a redirect from https to http refused (upstream follows it). WinHTTP keeps and sends cookies unless `handleCookies` is false. URLs are checked and percent-encoded before WinHTTP sees them; a URL with credentials (`user:password@`) rejects, as the fetch standard says (upstream hands them to URLSession and Cronet for HTTP authentication). `Content-Length`, `Transfer-Encoding` and `Host` from JS are dropped: WinHTTP writes them, as URLSession and Cronet do. A header name that is not an HTTP token (a space, a tab, a separator) and a header WinHTTP refuses (such as a 70,000-character value) reject the fetch with its name; non-ASCII values go out in the app's code page, UTF-8 in Nitro UI apps, as Cronet sends them. A body read whole is at most 2 GiB (upstream's Android limit): a bigger one rejects with "Response body too large."; a FormData body is held to the same limit, its files together, and rejects with "FormData file too large: <uri>". FormData files come from http(s) URLs, `file:` URLs and full paths on a local drive, and must be disk files; UNC and device paths (`\\server\share`, `\\.\`, `\\?\`) and device names (`C:\COM1`) are refused, where upstream reads any absolute path or file URL. `Authorization`, `Proxy-Authorization` and `Cookie` are dropped on a redirect to another origin. Errors carry URLSession's messages for the common cases (with WinHTTP's code for TLS failures), otherwise WinHTTP's message and code. The reload and the exit cancel requests still running, every promise settles once, and a request started while a runtime is being torn down rejects at once. Known limit: one thread per request, with no cap on how many run at once |
| `Response` | `headers` | `works` | Names lowercased; a field sent more than once is joined with `, ` |
| `Response` | `headerEntries` | `works` | Every header line in arrival order, each Set-Cookie line on its own |
| `Response` | `status` | `works` | From WinHTTP's status line |
| `Response` | `ok` | `works` | Status 200-299 |
| `Response` | `statusText` | `works` | Empty, as on iOS and Android |
| `Response` | `url` | `works` | The final URL after redirects, with the request's fragment (kept across a redirect whose `Location` has none), as Cronet and the fetch standard keep it |
| `Response` | `redirected` | `works` | Whether a redirect was followed |
| `Response` | `type` | `works` | `basic`, as upstream |
| `Response` | `bodyUsed` | `works` | Set by the first read. Upstream's JS `Response` rejects a second read; the native one resolves every whole read with the same bytes, as upstream's does (its `clone()` relies on it) |
| `Response` | `arrayBuffer()` | `works` | The whole body, byte-exact |
| `Response` | `json()` | `works` | The body as UTF-8 (a leading BOM skipped), parsed when it reaches JS |
| `Response` | `text()` | `works` | Decoded in the Content-Type's charset when Windows has a code page for it, otherwise UTF-8; invalid UTF-8 becomes U+FFFD |
| `Response` | `readBodyChunk()` | `works` | Chunks as they arrive; the worker stops reading while 1 MiB is unread (backpressure), as Android does. A connection that drops before a chunked body ends rejects the read, as Android does (iOS ends the stream) |
| `Response` | `cancelBody()` | `works` | Closes the request at once and drops what is unread |
| `WebSocket` | `constructor` | `works` | WinHTTP's WebSocket client (`WinHttpWebSocketCompleteUpgrade`), `ws:` and `wss:` (IPv6 literals included) through the system proxy and certificate store, with fetch's TLS versions and without automatic authentication; any other URL, or one with credentials, throws. The handshake does not follow redirects: a 3xx fails it with its status. Timeouts apply to the handshake only: an open socket may stay idle for as long as both ends want. State as upstream's Android `WebSocketState`; one worker connects and receives, a second sends (two threads per socket, no cap). The reload and the exit close sockets still open |
| `WebSocket` | `send()` | `works` | Text or binary frames, in order, from a send worker; sends made while connecting wait for the open; rejects once the socket closed |
| `WebSocket` | `close()` | `works` | Sends a close frame with status 1000 and drops the connection if the close has not finished 2 s later, also while a send is blocked on a peer that stopped reading; pending sends reject and the listeners are released |
| `WebSocket` | `addOnOpenedListener()` | `works` | Called on the UI (JS) thread; a listener added late hears about a socket that already opened, as on Android |
| `WebSocket` | `addOnMessageReceivedListener()` | `works` | Text as strings, binary as ArrayBuffers; messages that arrive before a listener exists are kept (up to 64 messages or 1 MiB, as upstream) and delivered to the first one; a message over the limit closes the socket with 1009. A message is at most 16 MiB: a bigger one closes the socket with 1009 and an error (iOS's `URLSessionWebSocketTask` allows 1 MiB by default) |
| `WebSocket` | `addOnClosedListener()` | `works` | Called once when the socket is done (closed by either side, or failed), after any error listener |
| `WebSocket` | `addOnErrorListener()` | `works` | Called once, before the closed listeners, for a failed handshake, a dropped connection, a receive buffer overflow or a message over 16 MiB; WinHTTP errors are mapped as for fetch |

## nitro-ui-dev

Debug builds load the dev client and the app from the dev server `nitro-ui-windows start` runs (on 127.0.0.1 only); Release builds have none of this (`check:release` verifies it). Ctrl+R reloads, Ctrl+D opens the dev menu and Ctrl+Shift+D changes the server, where macOS uses Cmd.

| Spec | Member | Status | Notes |
| --- | --- | --- | --- |
| `DevBundles` | `static getServerURL()` | `Windows equivalent` | The server this launch loads from: `-NitroUIDevServerURL <url>` or `NITRO_DEV_SERVER_URL`, else the last server an app ran from, else `http://127.0.0.1:8081`, or the one picked in the launcher. A server is remembered once the app it served ran: not one that answered with a build error or whose bundle failed to run, not when a saved bundle was picked (that leaves the remembered server as it was), and not in a test run (`-NitroUITestRun YES`). No network discovery (macOS browses Bonjour): the launcher takes an address. The address as the app stores and copies it, and `run` passes it: a lowercase scheme, no trailing slash, and an `@` in its path as `%40`. Messages, the status and the dev menu name it with what follows the host hidden when its path has a `%40` (`http://admin:1234/***`): the path may be a password, as in `http://admin:1234/secret@host:7000` |
| `DevBundles` | `static isSavedBundle()` | `works` | Whether the running bundle is the one saved for that server (`%LOCALAPPDATA%\NitroUI\<app>\Dev`), opened while the server could not be reached |
| `DevBundles` | `static hasAppBundle()` | `works` | Whether `app.js` ran in this session: false while the server reports a build error |
| `DevBundles` | `static showLauncher()` | `Windows equivalent` | A WinUI window: an address box with Connect, the saved bundles with their server, date and size, and Close; closing it while no app is loaded quits |
| `DevBundles` | `static openAfterRestart()` | `works` | The next reload loads from that server (or its saved bundle); throws for anything but an http or https URL |
| `DevBundles` | `static hideLauncher()` | `works` | Closes the launcher window |
| `DevErrors` | `static setOnReload()` | `works` | Called by Ctrl+R and the error sheet's Reload |
| `DevErrors` | `static configure()` | `works` | The server `/symbolicate` and `/open-in-editor` go to; throws for anything but an http or https URL |
| `DevErrors` | `static show()` | `Windows equivalent` | A sheet over the window: the symbolicated message, the source excerpt highlighted as the dev server sends it, the call stack (internal frames behind a toggle), Open in editor through the server, Copy, Dismiss, and paging between errors; warnings and dismissed errors wait in a banner at the bottom. Escape dismisses it |
| `DevErrors` | `static hide()` | `works` | Removes the sheet and the banner |
| `DevErrors` | `static showBuildError()` | `Windows equivalent` | A blocking sheet with the compiler's message, the excerpt and Reload, until the bundler recovers |
| `DevErrors` | `static hideBuildError()` | `works` | Removes the blocking sheet |
| `DevLoadingView` | `static showReload()` | `Windows equivalent` | A pill at the top of the window with a progress ring, "Loading bundle…" |
| `DevLoadingView` | `static showRefresh()` | `Windows equivalent` | The same pill, "Refreshing…", during Fast Refresh |
| `DevLoadingView` | `static hide()` | `works` | Removes the pill |
| `DevMenu` | `static setOnSwitchServer()` | `works` | Called by Change dev server and Ctrl+Shift+D |
| `DevMenu` | `static setConnected()` | `works` | The menu's connection line |
| `DevMenu` | `static toggle()` | `Windows equivalent` | A card over the window (Ctrl+D): the connection, the server, Reload, Change dev server, Copy server URL and Close; the keyboard focus goes into it, and Escape closes it |
| `DevMenu` | `static hide()` | `works` | Closes the menu |
| `DevToast` | `static show()` | `Windows equivalent` | A pill at the top of the window, a button when `onPress` is given; the SF Symbol names the dev client uses map to Segoe Fluent Icons, any other to a generic one |
| `DevToast` | `static hide()` | `works` | Removes the pill |

## nitro-ui-glass

| Spec | Member | Status | Notes |
| --- | --- | --- | --- |
| `LiquidGlass` | `static isSupported` | `Windows equivalent` | Returns `false`, so apps use their non-glass fallback |
| `NativeLiquidGlassContainerView` | `constructor` | `works` | A plain container |
| `NativeLiquidGlassContainerView` | `spacing` | `partial` | Stored: no glass material on Windows yet |
| `NativeLiquidGlassView` | `constructor` | `works` | A plain container: no glass material on Windows yet; the props are stored |
| `NativeLiquidGlassView` | `effect` | `partial` | Stored: no glass material on Windows yet |
| `NativeLiquidGlassView` | `interactive` | `partial` | Stored: no glass material on Windows yet |
| `NativeLiquidGlassView` | `tintColor` | `partial` | Stored: no glass material on Windows yet |
| `NativeLiquidGlassView` | `colorScheme` | `partial` | Stored: no glass material on Windows yet |
| `NativeLiquidGlassView` | `animated` | `partial` | Stored: no glass material on Windows yet |
| `NativeLiquidGlassView` | `animationDuration` | `partial` | Stored: no glass material on Windows yet |

## nitro-ui-navigation

| Spec | Member | Status | Notes |
| --- | --- | --- | --- |
| `NavigationScreen` | `constructor` | `works` | Owns a `HybridViewController` and paints the Windows window background for the theme |
| `NavigationScreen` | `viewController` | `works` | Sized by the tab or stack content area, or by the sheet of a modal screen; shown as the screen, so its key listeners hear keys while the screen shows and it can `present()` |
| `NavigationScreen` | `headerShown` | `works` | Shows or hides the stack's navigation bar for the top screen, and a modal screen's sheet header (title and Close button) |
| `NavigationScreen` | `presentation` | `Windows equivalent` | `card` pushes the screen on the stack; `modal` shows it in a sheet over the window (see `ViewController.present()`), each modal over the one before |
| `NavigationScreen` | `onAndroidBackPress` | `no-op by design` | Android-only |
| `NavigationScreen` | `androidBackTransition` | `no-op by design` | Android-only |
| `NavigationScreen` | `title` | `works` | The tab title, the stack's navigation bar title, and a sheet's header title and UI Automation name |
| `NavigationScreen` | `headerTintColor` | `works` | The navigation bar's title and Back button color, and a sheet header's; unset, the theme's |
| `NavigationScreen` | `sharedElementId` | `works` | On a stack, pushing or popping this screen moves the `SharedElement` with this ID from where it is on one screen to where it is on the other (Translation and Scale, 0.24 s), and the screens change at once as on macOS; without animation effects nothing moves. Known limit: to find where the element lands, a push or a pop lays the screen that comes in out at once (XAML's `UpdateLayout`); one started inside a React commit (from an effect) runs that layout inside the commit, and a list on that screen whose own size changes in it binds rows and calls `onScroll` there, where React refuses to render: a row it refused is blank or shows its old content until the list binds it again, on a later turn |
| `NavigationScreen` | `tabBarImage` | `Windows equivalent` | Shown before the tab's title (an `ImageIcon` in its `SelectorBarItem`), at its size in points, made smaller to fit 16 points (Windows' icon size in tab bars, which keeps the bar's height) with its aspect kept; a loader's image once it has loaded (the icon it had stays until then). In the image's own colors: iOS tints a tab image as a template |
| `NavigationScreen` | `tabBarSFSymbol` | `no-op by design` | iOS-only |
| `NavigationScreen` | `tabBarBadge` | `Windows equivalent` | Shown after the tab title, as `Title (badge)` |
| `NavigationScreen` | `sheetAllowedDetents` | `partial` | The sheet opens at the initial detent's height (a fraction of the window's, at most the window's less 24 points) and follows the window's size; it cannot be dragged to another detent |
| `NavigationScreen` | `sheetInitialDetentIndex` | `works` | The detent the sheet opens at; `-1` (`'last'`) is the highest, and an index out of range the lowest, as macOS falls back |
| `NavigationScreen` | `sheetGrabberVisible` | `Windows equivalent` | Shows a grabber at the sheet's top edge; it shows the sheet can be dismissed but does not drag (the sheet has no detents to drag between) |
| `NavigationScreen` | `sheetCornerRadius` | `works` | The sheet's top corners' radius; unset, the system's overlay corner radius. Capped as a view's is, at half the sheet's shorter side (less half its 1-point border), at every size the sheet takes |
| `NavigationSharedElement` | `constructor` | `works` | A container around the view that moves; a hidden one does not take part |
| `NavigationSharedElement` | `sharedElementId` | `works` | Matched against the pushed or popped screen's `sharedElementId` |
| `NavigationSplit` | `constructor` | `works` | A sidebar column, the detail (with a bar: sidebar toggle, Back and title) and an inspector column, as UI Automation landmarks named Sidebar, Detail and Inspector |
| `NavigationSplit` | `attachTo()` | `works` | As other views |
| `NavigationSplit` | `removeFromParent()` | `works` | As other views |
| `NavigationSplit` | `isCollapsed` | `works` | Collapsed when `prefersCollapsed`, or when the split is narrower than the minimum sidebar and detail widths: one column with the sidebar screen at the bottom of its stack. Keyboard focus in the sidebar stays on the same element across collapsing and expanding, unless the user moved it elsewhere while the split was collapsed (then it stays where the user put it), and the sidebar keeps its scroll position |
| `NavigationSplit` | `addOnCollapsedChangedListener()` | `works` | Called when the split collapses or expands, also on resize |
| `NavigationSplit` | `addOnPopListener()` | `works` | Called with the count after the Back button, Alt+Left, the Back key or the mouse's back button pops the top detail screen; the keys and the mouse button also pop a screen without a header, and nothing pops while a sheet covers the split |
| `NavigationSplit` | `restoreScreens()` | `works` | Shows the screens popped natively again when JS keeps them |
| `NavigationSplit` | `prefersCollapsed` | `works` | One column at any width |
| `NavigationSplit` | `preferredDisplayMode` | `partial` | `detailOnly` hides the sidebar, `sidebarBesideDetail` and `automatic` show it beside the detail; `sidebarOverDetail` shows it beside the detail too (no overlay sidebar on Windows yet) |
| `NavigationSplit` | `displayMode` | `works` | `detailOnly` or `sidebarBesideDetail`; not changed while collapsed |
| `NavigationSplit` | `addOnDisplayModeChangedListener()` | `works` | Called when the sidebar is shown or hidden, by the toggle or `showSidebar()`/`hideSidebar()`, and on expanding |
| `NavigationSplit` | `showSidebar()` | `works` | No effect while collapsed |
| `NavigationSplit` | `hideSidebar()` | `works` | No effect while collapsed |
| `NavigationSplit` | `preferredSplitBehavior` | `partial` | Stored: the sidebar is always beside the detail, never over it |
| `NavigationSplit` | `showsSidebarToggle` | `works` | The toggle button in the detail's bar, named Hide sidebar or Show sidebar for UI Automation |
| `NavigationSplit` | `preferredSidebarWidth` | `works` | The sidebar column's width within the minimum and maximum; the column cannot be dragged |
| `NavigationSplit` | `minimumSidebarWidth` | `works` | Also sets the width the split collapses below, with `minimumDetailWidth` |
| `NavigationSplit` | `maximumSidebarWidth` | `works` | Caps the sidebar column's width |
| `NavigationSplit` | `inspectorVisible` | `works` | An inspector column at the trailing edge when the detail keeps its minimum width beside it; otherwise (also while collapsed) a sheet over the window that light dismiss and Escape close |
| `NavigationSplit` | `addOnInspectorHiddenListener()` | `works` | Called when the user closes the inspector's sheet |
| `NavigationSplit` | `preferredInspectorWidth` | `works` | The inspector column's width, at least 180 |
| `NavigationSplit` | `minimumDetailWidth` | `works` | With the minimum sidebar width, the width the split collapses below; it also decides whether the inspector is a column (the detail keeps this width beside it) or a sheet |
| `NavigationStack` | `constructor` | `Windows equivalent` | A navigation bar (Back button and the top screen's title) above the card screens: the top one shown, the ones below kept with their state. A pushed screen slides in from the trailing edge and a popped one slides out (250 ms), at once when Windows' animation effects are off. Back: the Back button (also UI Automation's Invoke), Alt+Left or the Back key while focus is in the stack, and the mouse's back button over it; one press pops one screen, also with stacks nested in each other, and a back during a transition pops the screen arriving. Keyboard focus goes to the Back button after a push and back to where it was on a screen after the pop. Modal screens show in sheets: Escape, a click outside the sheet or its Close button dismiss them; while one is open, nothing below it pops |
| `NavigationStack` | `attachTo()` | `no-op by design` | The stack is already in the parent controller's view tree; its modal sheets open once it is in a window |
| `NavigationStack` | `removeFromParent()` | `works` | Closes the stack's sheets at once |
| `NavigationStack` | `addOnPopListener()` | `works` | Emits how many screens the user took off the stack: 1 for a back action (the stack pops natively first, as iOS does), and for a dismissed sheet the modal screen and every screen above it |
| `NavigationTabs` | `constructor` | `Windows equivalent` | A WinUI `SelectorBar` above the selected screen |
| `NavigationTabs` | `attachTo()` | `no-op by design` | The tabs are already in the parent controller's view tree |
| `NavigationTabs` | `removeFromParent()` | `no-op by design` | Removing the view from its parent detaches it |
| `NavigationTabs` | `selectedIndex` | `works` | Shows the selected screen and selects its `SelectorBar` item |
| `NavigationTabs` | `addOnTabSelectedListener()` | `works` | Emits when the user selects a tab (pointer, keyboard or UI Automation) |

## nitro-ui-renderer

| Spec | Member | Status | Notes |
| --- | --- | --- | --- |
| `Animator` | `startAnimation()` | `works` | Runs the `animations` callback, now or after `afterDelay` seconds (a nonnegative finite number), or resumes a paused run from where it stopped. Opacity, translation, scale and rotation changes animate with Composition from where the views are on screen; other changes apply at once. The getters return the new values at once. A newer animation of the same property takes over from the on-screen value. With Windows' Animation effects off, the changes apply at once. The renderer holds a pending, running or paused animator, so JS may drop it; each run completes exactly once, on the UI thread: at its end, when stopped, when newer animations took all its properties over, or when the app shuts down (a removed view's run too). A throwing callback is reported; the changes before the throw still animate |
| `Animator` | `pauseAnimation()` | `works` | Holds the views where they are on screen (the getters keep the new values) until `startAnimation` resumes or `stopAnimation` ends the run |
| `Animator` | `stopAnimation()` | `works` | Completes the run at once: the views end at the new values, or with `withoutFinishing` stay where they are, and the getters then return those values. Before the run started, the callback never runs |
| `Appearance` | `constructor` | `works` | Follows the window theme (`ActualThemeChanged`) and the system setting (`UISettings.ColorValuesChanged`) |
| `Appearance` | `getColorScheme()` | `works` | Returns `'light'` or `'dark'` |
| `Appearance` | `addOnColorSchemeChangedListener()` | `works` | Emits after the app theme changed, on the UI thread |
| `Appearance` | `setColorScheme()` | `works` | Sets `RequestedTheme` on every window (`light`, `dark`, or `auto` for the system setting) |
| `Application` | `static supportsShadows` | `works` | `true`, as on iOS: box shadows and image drop shadows both draw |
| `Application` | `static createView()` | `works` | Creates a `ContainerView` |
| `Application` | `static createTextInput()` | `works` | Creates a single-line or multiline `HybridTextInput` (a WinUI `TextBox`) |
| `Application` | `static registerRoot()` | `works` | The host launches the root scene after the bundle ran |
| `Application` | `static reloadRuntime()` | `works` | After the call returns, the host destroys the runtime and its root window and, once the old views released their XAML, runs the bundle again; more calls before then are the same reload, and none runs once the window closed. The new window takes the old one's frame (also when snapped) and its maximized or minimized state (a minimized one is not activated); the theme override and test scale start over. Known limit: a snapped window comes back at its snapped frame but as a normal window, so restoring it (dragging it off the edge) keeps that size instead of the size it had before it was snapped |
| `ContainerView` | `constructor` | `works` | `NitroPanel` (a WinUI `Grid` subclass) placing children at their Starlight frames |
| `ContainerView` | `setBackgroundGradient()` | `works` | WinUI `LinearGradientBrush` |
| `ContainerView` | `setBoxShadows()` | `works` | As iOS draws them: each shadow's offset, blur (a Gaussian whose standard deviation is half the blur radius; a blur radius over 1000 draws as 1000), spread, color and `inset`, the first one frontmost; rounded and per-corner masked corners, the border included. As on iOS, the spread grows the corner radius as set, before each shape caps its own radius at half its shorter side. An outset shadow sits behind the view, is not clipped by its `overflow: 'hidden'` and, under a fill that is not fully opaque, is cut out where the view is (as on iOS, an opaque fill skips that cutout); an inset one sits over the fill and under the children. A view with no width or no height draws no shadow. Drawn with Direct2D on the UI thread as the view arranges, after the layout pass that sized it and before the frame is shown, at most once however many changes come before it, and only when what the bitmaps depend on changes: the shadows, the corner radius or masked corners, the border width, whether the fill and border are fully opaque (a color or theme change redraws only if it changes that), or the display scale. Between the edges and corners of its shapes a bitmap's rows (columns) are all the same: those stretches are drawn 16 points long and cut out into pieces that stretch back, the one between the view's sides by the view's size, so a resize only lays the pieces out again, and a spread of 9999 costs a bitmap a few hundred pixels across. A resize redraws only along an axis where the view is shorter than its corner and blur margins plus 16 points. Views that need the same bitmaps (equal shadows, corners, border, fill opacity and scale, and sizes that slice alike) share them. While the view itself is scaled, turned or moved by part of a pixel (or a run animates its scale, rotation or translation), each shadow shows as one image joined from its pieces, up to 8 Mi pixels: drawn transformed, the pieces' edges would let a hairline through where they meet. The image is kept until the transform has been gone for 100 ms (a press that ends and starts again does not join it again) and joined once per size; while the size keeps changing (a second change within 100 ms) the pieces show, joined again once it has not changed for 100 ms. A join that fails (out of memory) leaves the pieces until the size changes. A transformed ancestor does not switch it, and a hairline can show there. A bitmap holding a blurred shadow is drawn at a lower density to stay under 8 Mi pixels (also softening any sharp shadow drawn with it), one of sharp shadows only under 16 Mi pixels, and any bitmap under 16384 pixels a side. A shadow that fails to draw is left out and reported once to the global error handler, and not drawn again until something it depends on changes; the view's other shadows still draw. The first shadow moves the view's children, fill, border and clip into an inner panel, which stays after the list is emptied. Keyboard focus inside the view carries across the move, and so does a press (with its pointer capture) that the renderer's gesture tracking holds; a pointer capture taken by a native control itself, such as a text input in the middle of a drag selection, ends |
| `Fonts` | `static registerFont()` | `Windows equivalent` | Checks the data is a TrueType or OpenType font with DirectWrite (throws otherwise) and keeps a copy, named by its contents, in a `registered-fonts` folder: in an installed MSIX, in the package's LocalState (`ms-appdata:///local/`), as its own folder is read-only; unpackaged, next to the executable (`ms-appx:///`), as XAML loads an unpackaged app's font files only from under its own folder. Throws when that folder cannot be created (as in an app unpacked where the user cannot write), and when the font's family name has a `,`, `#`, `"` or control character (XAML's `FontFamily` source has no escapes for them); data that is refused leaves no copy |
| `GestureRecognizer` | `numberOfTouches` | `works` | Contacts down in the current sequence: the finger count for touch, 1 for a mouse or pen, 0 between sequences |
| `GestureRecognizer` | `isEnabled` | `works` | A disabled recognizer does not begin or fire; checked when it would, so one that already began runs to its end |
| `GestureRecognizer` | `state` | `works` | Possible, Began, Changed, Ended, Cancelled and Failed as on iOS; a tap reads Ended inside its callback |
| `LongPressGestureRecognizer` | `constructor` | `works` | Begins once the contacts have rested for the delay; the primary mouse button, touch or the pen tip (a right click or the pen's barrel button starts nothing); the view captures the pointer. A scroll view that takes a touch over (DirectManipulation) cancels it. Not exposed to UI Automation, as on iOS |
| `LongPressGestureRecognizer` | `minimumPressDuration` | `works` | Seconds before it begins (default 0.5), on a UI-thread timer |
| `LongPressGestureRecognizer` | `allowableMovement` | `works` | Points the contacts may stray before it begins (default 10); further, it fails. Once begun, movement is Changed |
| `LongPressGestureRecognizer` | `numberOfTapsRequired` | `works` | Quick taps at one spot just before the held press, counted within the system double-click time and distance. As in UIKit, where a failed recognizer starts over, a run of presses goes in groups of N + 1 and the hold must be the last press of its group: with the default 0 every hold begins, a tap just before it included |
| `LongPressGestureRecognizer` | `numberOfTouchesRequired` | `works` | Fingers that must be down together; more fails it |
| `LongPressGestureRecognizer` | `gestureRecognizerShouldBegin` | `works` | Called synchronously as the delay ends; false fails it; a throw is reported and counts as false |
| `LongPressGestureRecognizer` | `onLongPress` | `works` | Began, Changed on movement, then Ended on release or Cancelled when the pointer is lost; on the UI thread, and a throwing callback is reported, not rethrown into XAML |
| `PanGestureRecognizer` | `constructor` | `works` | Begins after 10 points of movement; the primary mouse button, touch or the pen tip; the view captures the pointer, so a drag that leaves the view keeps panning; a mouse drag that starts in a text input pans a recognizer on the input or around it (the text box taking the mouse for its selection does not end the press), and a press always ends when its pointer is released or cancelled anywhere in the window. The innermost view whose gesture begins first wins; the others are cancelled or fail. Not exposed to UI Automation, as on iOS |
| `PanGestureRecognizer` | `maximumNumberOfTouches` | `works` | More fingers than this and it does not begin |
| `PanGestureRecognizer` | `minimumNumberOfTouches` | `works` | Fewer fingers than this and it does not begin |
| `PanGestureRecognizer` | `translation()` | `works` | Movement of the contacts' centroid since the gesture started, in the given view's coordinates (through its transforms), or in the window's with no view; a finger added or lifted does not make it jump |
| `PanGestureRecognizer` | `velocity()` | `works` | Points per second in the given view's coordinates, from the contacts' centroid over the last 100 ms (one sample per input frame, so several fingers moving count once); zero when the contacts rested before lifting |
| `PanGestureRecognizer` | `gestureRecognizerShouldBegin` | `works` | Called synchronously before Began, with `translation()` and `velocity()` already set; false fails it |
| `PanGestureRecognizer` | `onPan` | `works` | Began, Changed on each movement, then Ended or Cancelled; on the UI thread, and a throwing callback is reported |
| `TapGestureRecognizer` | `constructor` | `works` | Fires on a primary press (left button, touch or pen) and release inside the view that moved at most 45 points (UIKit's tap tolerance), or a UI Automation Invoke. Only container views get a UIA Button peer: a tappable `Text` or `Image` has none yet |
| `TapGestureRecognizer` | `numberOfTapsRequired` | `works` | Counts quick taps at one spot within the system double-click time and distance (a little more distance for touch and pen); fires on every Nth tap of a run, while a one-tap recognizer on the same view fires on each |
| `TapGestureRecognizer` | `numberOfTouchesRequired` | `works` | Fires only when that many fingers were down together; a mouse or pen tap is a one-touch tap |
| `TapGestureRecognizer` | `gestureRecognizerShouldBegin` | `works` | Fires on a primary press (left button, touch or pen) and release inside the view, or a UI Automation Invoke |
| `TapGestureRecognizer` | `onTap` | `works` | Fires on a primary press (left button, touch or pen) and release inside the view, or a UI Automation Invoke |
| `Image` | `width` | `works` | In points: pixels divided by the image's density (2 for a bundled `@2x` variant, 1 for decoded data) |
| `Image` | `height` | `works` | In points, as `width` |
| `Image` | `toRawPixelData()` | `works` | A copy of the pixels as `BGRA` with premultiplied alpha; `allowGpu` has no effect |
| `Image` | `toRawPixelDataAsync()` | `works` | As `toRawPixelData()`, on the thread pool |
| `Image` | `toEncodedImageData()` | `Windows equivalent` | PNG and JPEG (quality 0 to 100) through WIC; HEIC only where the HEIF and HEVC Video Extensions from the Microsoft Store are installed, otherwise it throws saying so |
| `Image` | `toEncodedImageDataAsync()` | `Windows equivalent` | As `toEncodedImageData()`, on the thread pool |
| `Image` | `toBase64Async()` | `Windows equivalent` | The encoded data as base64, as `toEncodedImageData()` |
| `Image` | `resize()` | `works` | A new image of that many pixels, at density 1, as on iOS; at most 32768 pixels a side and 64 Mi pixels |
| `Image` | `resizeAsync()` | `works` | As `resize()`, on the thread pool |
| `Image` | `rotate()` | `works` | Rotates the pixels (Direct2D) into a bounding box; `allowFastFlagRotation` is ignored, as a flag would be lost by every consumer of the pixels |
| `Image` | `rotateAsync()` | `works` | As `rotate()`, on the thread pool |
| `Image` | `crop()` | `works` | In points (times the image's density), clamped to the image; an empty size throws with iOS's message, a rectangle outside the image throws |
| `Image` | `cropAsync()` | `works` | As `crop()`, on the thread pool |
| `Image` | `mirrorHorizontally()` | `works` | Mirrors the pixels |
| `Image` | `mirrorHorizontallyAsync()` | `works` | As `mirrorHorizontally()`, on the thread pool |
| `Image` | `saveToFileAsync()` | `Windows equivalent` | Saves only inside the app's temporary folder (`NitroUI\<executable name>-<hash of its path>\images` in the user's temporary folder, from `GetTempPath2W`), making sub folders; iOS and Android save wherever the app may write. Device, UNC, `file:`, drive-relative and alternate-stream paths, device names, `..` out of the folder, and links or junctions out of it are refused, and so is the whole folder while a link or junction stands at any of its three folders (one another process of the user could plant). The folder's name follows the executable's full path as written: an app installed in a versioned folder gets a new temporary folder with each version, and the old one stays. Nothing cleans the folder: files stay until the app deletes them (or Windows' Storage Sense clears the temporary folder), where iOS purges its temporary directory. The final-path check needs the volume's DOS name (`VOLUME_NAME_DOS`), so where the temporary folder is on a volume the mount manager does not know (some RAM disks), saving there and reading from there throw |
| `Image` | `saveToTemporaryFileAsync()` | `works` | A new file with a random name in the app's temporary folder; returns its path |
| `Image` | `renderInto()` | `works` | Draws the other image (Direct2D) into a copy of this one at the rectangle, in points |
| `Image` | `renderIntoAsync()` | `works` | As `renderInto()`, on the thread pool |
| `ImageFactory` | `static createBlankImage()` | `works` | Transparent, or black without alpha, or the fill color; at most 32768 pixels a side and 64 Mi pixels |
| `ImageFactory` | `static createBlankImageAsync()` | `works` | As `createBlankImage()`, on the thread pool |
| `ImageFactory` | `static loadFromFile()` | `Windows equivalent` | Reads only inside the app's folder (relative paths start there) or its temporary folder, by final path, so a link or junction out of them is refused; iOS and Android read any path the app may read. The same paths as `saveToFileAsync()` are refused, and so is anything that is not a file on a disk (a pipe or a device) or is over 256 MiB; it decodes as `loadFromEncodedImageData()` (no SVG) and is bounded (see **Images** in the README) |
| `ImageFactory` | `static loadFromFileAsync()` | `Windows equivalent` | As `loadFromFile()`, on the thread pool |
| `ImageFactory` | `static loadFromResources()` | `works` | A bundled image by name, from the `assets` folder next to the executable: the bundler's `<name>.imageset` (SVG, rendered with Direct2D, or the `@1x`, `@2x`, `@3x` PNG or JPEG nearest the display's scale, picked as iOS does) and `<name>_<n>x.dataset` WebP variants; a name that is a path is refused. Bundled images are the only SVG and WebP that decode; WebP needs the WebP Image Extension (from the Microsoft Store, preinstalled on Windows 10 1809 and later and Windows 11, absent on Windows Server and LTSC), and without it a WebP variant fails to load |
| `ImageFactory` | `static loadFromResourcesAsync()` | `works` | As `loadFromResources()`, on the thread pool |
| `ImageFactory` | `static hasResource()` | `works` | Whether a bundled image has that name |
| `ImageFactory` | `static loadFromSymbol()` | `no-op by design` | SF Symbols are Apple's: throws "SF Symbols are only available on iOS and macOS.", as on Android |
| `ImageFactory` | `static loadFromRawPixelData()` | `works` | Any of the ten pixel formats, converted to premultiplied `BGRA`; a buffer shorter than width by height by the format's bytes a pixel (4, or 3 for `RGB` and `BGR`) throws before anything is allocated |
| `ImageFactory` | `static loadFromRawPixelDataAsync()` | `works` | As `loadFromRawPixelData()`; the bytes are copied on the JS thread, then converted on the thread pool |
| `ImageFactory` | `static loadFromEncodedImageData()` | `Windows equivalent` | PNG, JPEG, GIF, BMP, TIFF and ICO with Windows' own WIC decoders, picked by the data's first bytes, so no other codec installed on the PC is reached (Store extensions such as WebP, HEIF and AVIF, camera raw codecs, third-party packs): WebP data is refused (iOS and Android decode it), and HEIC from `toEncodedImageData()` does not decode back. A GIF gives its first frame as stored (not composed onto its logical screen), an ICO its first image (not the largest), refused when that image is a PNG or bitmap over 256 a side (larger than an icon can be), read from its own header before WIC decodes it; embedded color profiles are ignored (pixels as stored); a JPEG's or TIFF's EXIF orientation is applied, read from its bytes (not through WIC's metadata readers), so a PNG's or WebP's is not. SVG data is refused, as upstream decodes only bitmaps from data (SVG renders only from bundled images). A decode waiting for memory others hold (see **Images** in the README) holds its thread: a synchronous call holds the UI thread (it goes ahead of the large decodes waiting their turn as soon as it fits, as a decode needing at most 16 MiB does), and up to ten waiting asynchronous decodes hold all of Nitro's pool threads, delaying other `Promise.async` work until they get their turn. A truncated or corrupt PNG decodes what WIC can read of it, as ImageIO and BitmapFactory decode partial images; decoding is bounded (see **Images** in the README) |
| `ImageFactory` | `static loadFromEncodedImageDataAsync()` | `Windows equivalent` | As `loadFromEncodedImageData()`; the bytes are copied on the JS thread, then decoded on the thread pool |
| `ImageLoader` | `constructor` | `works` | A source function (called on the JS thread) or an `Image`; as on iOS, the source is loaded once and kept while `allowCaching` is true, with one decoded copy for the last view size and density. `decodeOnLoad` has no effect: views decode at their own size |
| `ImageLoader` | `loadImage()` | `works` | The source image at full size; decoding is bounded (see **Images** in the README). A decode still running at a reload or the exit is abandoned: its result is dropped and its promise released on the UI thread |
| `ImageLoader` | `requestImage()` | `works` | Decodes on the thread pool at the view's size in pixels (unless `decodeSize` is `original` or the resize mode is `center`), as iOS does with ImageIO thumbnails; a failed load is reported to the error handler and leaves the view empty, and so is a view that fails to show the image, without keeping it from other views waiting on the same decode. Remote images and data URIs are loaded in JS (with `fetch`, which goes through WinHTTP with its TLS, credential and size rules), as upstream has no URL source |
| `ImageLoader` | `dropImage()` | `works` | Cancels the view's request and clears it |
| `ImageView` | `constructor` | `works` | WinUI `Image` showing a `WriteableBitmap` (each view its own copy of the pixels); an image over 16384 pixels a side, Direct3D's largest texture, is shown scaled down to it, at its own size in points; requests its image when it enters a window and on size or density changes, and drops it when it leaves the window. A tab hidden by the tab bar keeps its images (WinUI collapses it rather than removing it) |
| `ImageView` | `setDropShadows()` | `Windows equivalent` | One Composition `DropShadow` per entry, masked by the image's alpha, drawn behind the image (iOS chains them, each shadowing the one before); `standardDeviation` becomes a blur radius of twice its value |
| `ImageView` | `setTintColor()` | `works` | Template rendering, as on iOS: every pixel takes the tint color at its own alpha; large images are tinted on the thread pool |
| `ImageView` | `image` | `works` | An `ImageLoader` or an `Image`; the same one again changes nothing |
| `ImageView` | `resizeMode` | `works` | `cover`, `contain`, `stretch` (`UniformToFill`, `Uniform`, `Fill`), and `center` at the image's own size in points |
| `ImageView` | `decodeSize` | `works` | `original` decodes at full size; otherwise at the view's size |
| `ImageView` | `recyclingKey` | `works` | A new key clears the shown image until the next one loads, as on iOS |
| `ImageView` | `androidEnableHardwareBitmap` | `no-op by design` | Android-only |
| `Keyboard` | `static dismiss()` | `Windows equivalent` | Moves keyboard focus out of the focused input when `keepFocus` is false, which also hides the touch keyboard; resolves without changes when `keepFocus` is true (hardware keyboard). Finds the input from XAML's focus state in every window, so it also ends editing in a window that is not active (where the input stays focused and gets the keyboard back on activation); iOS acts only on the key window of the active scene. Rejects if an input keeps focus. Moving focus in an inactive window of the foreground app activates that window (XAML moves Win32 focus with it) |
| `Label` | `constructor` | `works` | WinUI `TextBlock`, measured for Starlight |
| `Label` | `text` | `works` | WinUI `TextBlock`, measured for Starlight |
| `Label` | `color` | `works` | WinUI `TextBlock`, measured for Starlight |
| `Label` | `fontSize` | `works` | WinUI `TextBlock`, measured for Starlight |
| `Label` | `fontWeight` | `works` | WinUI `TextBlock`, measured for Starlight |
| `Label` | `font` | `works` | An imported `.ttf` or `.otf` (packaged as `assets/<name>.dataset/font.<ext>` next to the executable, in Debug and Release) or a registered font, as the `TextBlock`'s `FontFamily` (`ms-appx:///…#<family>`) with the face's own weight and style, so `fontWeight` does not apply; an unknown name throws and leaves the label as it was, a name with a path separator, a drive, `..`, `,` or `#` throws before any file is looked up, and so does a font whose family name has a `,`, `#`, `"` or control character; removing it selects the system font again |
| `Label` | `lineHeight` | `works` | WinUI `TextBlock`, measured for Starlight |
| `Label` | `textAlign` | `works` | WinUI `TextBlock`, measured for Starlight |
| `Label` | `numberOfLines` | `works` | WinUI `TextBlock`, measured for Starlight |
| `Label` | `ellipsizeMode` | `works` | WinUI `TextBlock`, measured for Starlight |
| `Label` | `iosRenderer` | `no-op by design` | iOS-only |
| `Label` | `lineCount` | `works` | Lines of the last layout, counted from where the `TextBlock` laid out its characters, up to `numberOfLines`; 0 for empty text. Release builds count too |
| `ListView` | `constructor` | `works` | A ScrollViewer over a Canvas in which only the rows in and near view have cells, recycled by row type (pools are not trimmed); updates are coalesced into one microtask as on iOS. A row with an explicit extent of 0 along the scroll axis gets no cell. A list renders at most 256 rows in one turn of the UI thread, whatever runs them (scrolling, a snapshot, every row again after the list's width changed: a row past the budget shows what it showed until its turn), the rows in view first, then rows around the view with what is left of the budget; the rest follow on the next turns, at low priority so input goes between them, or at normal priority while a row in view has no cell or shows its row as it was (low-priority work waits for as long as other work keeps coming; a turn queued at low priority moves up when such a row comes, and input waits for the normal-priority turns, which bind only those rows). A list has at most 512 cells at once: past that (a viewport of thousands of rows thinner than a point, or of rows that measured themselves to 0 after binding) the 512 rows in view nearest its start have cells, taking them from rows around the view or from rows in view farther from its start, and the rest show nothing. Rows meet edge to edge millions of points down (the cells sit in a Canvas placed in 16,384-point steps); content longer than 16,777,216 points, past which WinUI's 32-bit float positions no longer hold every point, is reported as an error once per data source. A cell that goes back to its pool stops its fades and slides, ends a press under way without a tap, and hands keyboard focus inside it to the list. Touch drags along the axis with nothing to scroll go to the pan recognizers around the list, as for `ScrollView`. A List control for UI Automation, its rows list items named after their text with their position in the list (collapsed rows, which have no cell, count in that position and in the size of the set); only rows that have cells are in the tree. Horizontal lists run left to right also in a right-to-left layout: there is no right-to-left handling yet. Known limit: a row that resizes itself (a self-sizing input in it) moves the rows after it in the layout pass that draws it, and the content takes its new length only on the UI thread's next turn, with the view clamped to it in the frame after; a row at the end of the list that got shorter can leave a gap below it for a frame |
| `ListView` | `setHorizontal()` | `works` | Rows lay out left to right; only the scroll axis scrolls |
| `ListView` | `setRefreshControl()` | `Windows equivalent` | F5 with focus in the list, and a pull on touch (WinUI's RefreshContainer), call `onRefresh`; a ProgressRing at the top (moved down by `offset`, tinted) shows while `refreshing`. Ignored on horizontal lists, as on macOS. Adding or removing it keeps the list's offset and keyboard focus. Known issue: once the mouse wheel scrolled a list with a RefreshContainer, touch drags move it only a few points (seen with WinUI's RefreshContainer; lists without `refreshControl` are not affected) |
| `ListView` | `clearRefreshControl()` | `Windows equivalent` | Removes the refresh and the indicator. WinUI's RefreshContainer stays attached to the list for a refresh control given back (a new one around the same list can end the app), and it still follows a touch drag down at the very top and asks for a refresh past its threshold. The list holds the rows in place against that pull, and against the overpan past the top that the ScrollViewer adds before WinUI takes the touch over (a pixel or a few), shows no indicator and does not call `onRefresh`. While the content is pulled (the drag, and WinUI's animation back after the lift) the rows can be up to half a pixel of the display off, at any height of the pull: the compositor draws the pulled content, the pull and the ScrollViewer's overpan together, at whole pixels, and the opposite that holds the rows as it is. Measured in the rows' own layer, at most 0.50 px in every frame, and 0.16 px with the pull held at its full height; on screen, a half-pixel offset blends over two pixel rows. The self-test allows 0.75 px in any frame |
| `ListView` | `setEstimatedItemSize()` | `works` | The extent of rows not measured yet (44 by default); measured extents are kept by row id. Throws for a size that is not finite and positive, as `List` checks in JS |
| `ListView` | `setAnchorItemId()` | `works` | Keeps the row at the alignment in the padded viewport until the user scrolls (wheel, touch, keys, a scroll bar or UI Automation's Scroll pattern); upstream's `list-scroll-offset` harness tests pass in the self-test |
| `ListView` | `setContentPadding()` | `works` | Space inside the scrolled content; rows fill the cross axis inside it |
| `ListView` | `showsVerticalScrollIndicator` | `works` | Hidden keeps the list scrollable without its indicator |
| `ListView` | `showsHorizontalScrollIndicator` | `works` | As `showsVerticalScrollIndicator`, for horizontal lists |
| `ListView` | `applySnapshot()` | `works` | Diffs by row id: kept rows bind again when their version, index or size changed. Animated snapshots fade inserted and deleted rows and slide moved ones from where they were on screen (0.2 s, following Windows' animation effects): when the anchor or a clamp to a shorter content moves the view, kept rows slide by that much too; a row the view moved with (a moved start folded) does not slide; `onApplied` runs once after. Throws, before anything changes, for a row width or height that is not finite or is negative. Known limit: an unanchored list at its end whose rows grow during a motion (a wheel down at the end) stays where it is, short of the new end; an anchored list follows its end as before |
| `ListView` | `clearDataSource()` | `works` | Disconnects the renderer at once and releases the cells on the next apply, also when a row's render clears it |
| `ListView` | `setOnScroll()` | `works` | The ScrollViewer's offset on every change, on the UI thread, never below zero. Rows above the view that measure differently from their estimate move the content's start rather than the rows in view (macOS moves the offset instead); it goes back (the view and the rows moving together, nothing moving on screen) once the view rests within two viewports and the moved distance of the start, or with a snapshot, except a snapshot during a motion that keeps every row down to the first one in view as it was, which keeps the start moved; until then the offset differs from the rows' extents above by that much. A scroll from the app moves it back first and then goes to the offset asked for in the content without it, so the rows can move on screen by it. A motion lasts from the user's input (wheel, keys, touch, a scroll bar) to its final ViewChanged, a final ViewChanged from a motion before that input not counting, or, when no final ViewChanged comes (an input that moves nothing, a ScrollViewer gone mid-motion), until the view has stayed still for at least 600 ms after the last input (up to 750 ms: the check runs every 150 ms); a snapshot during a motion that comes with a change of the list's width or padding moves the start back too. Known issue: a snapshot during a motion that changes a row above the view (inserted, resized or of another type) moves it back with a scroll of the list's own, which cuts the motion short (a wheel notch moves the rows by less than a notch). With the view at the content's start, a start moved by a snapshot, a row that sized itself or rows bound later goes at once, at rest too: no gap shows above the first row. The view never reaches the content's start with the start moved: a motion that gets there (a fling, held Page Up, back-to-back wheel notches) ends at the first row if the rows above measured shorter (the first row is held at the view's top while the motion lasts, and the rest of the moved start goes once it rests), or, if they measured taller, stays on the rows it shows with the content grown above them, and scrolling goes on (at the latest 150 ms after the view stopped at the content's start, also while the wheel or a key goes on there toward the start; after an input the other way, a wheel down there, once that input's motion is over); Home and a scroll bar taken to the start go to the first row. End, a scroll bar taken to the end and a scroll from the app to the end (or past it) go on to the end that rows bound on the way moved (the last rows measuring taller than their estimate), unless the user's input comes first; a view clamped to a shorter content, or sent to the start, stays where it lands even when the rows it then binds measure taller and the content grows past it |
| `MaskedView` | `constructor` | `works` | The first child is an alpha mask for the rest and the view's own background: a Composition mask brush over visual surfaces of both. The content stays in the XAML tree for input and UI Automation; the mask element takes no input and is not exposed to UI Automation |
| `Screen` | `size` | `works` | The window's monitor size in points |
| `Screen` | `displayScale` | `works` | The window's `RasterizationScale` |
| `Screen` | `brightness` | `no-op by design` | Returns `1` |
| `ScrollView` | `constructor` | `works` | WinUI `ScrollViewer` covering the whole frame (a border does not shrink the viewport, as on iOS), an axis enabled while the content is larger than the view along it, zoom off; a touch drag along an axis with nothing to scroll is not the scroll view's (its content's manipulation along that axis is the app's), so a pan recognizer around it gets a sideways drag in a vertical list, as on iOS; mouse wheel, precision touchpad and touch through DirectManipulation (a vertical wheel turn over a scroll view that only scrolls sideways scrolls it sideways, WinUI's behaviour, also inside a vertical scroll view, where macOS scrolls the outer one instead; the horizontal wheel scrolls it too); Page Up/Down, Home/End and arrow keys when focused (clicking the content focuses it); the Scroll pattern for UI Automation; nested scroll views chain to their parent at the edge. Nested on the other axis (a horizontal carousel in a vertical feed, a vertical list in a horizontal pager), a touch drag along the outer axis scrolls the outer view: the inner view leaves that axis to the app only while no enclosing scroll view can scroll along it, re-checked when it loads and when an enclosing view's content size changes |
| `ScrollView` | `showsVerticalScrollIndicator` | `works` | Vertical scroll bar `Auto` (an overlay indicator while scrolling, expanding on hover) or `Hidden`; scrolling still works when hidden |
| `ScrollView` | `showsHorizontalScrollIndicator` | `works` | Horizontal scroll bar `Auto` or `Hidden`; scrolling still works when hidden |
| `ScrollView` | `contentInsetAdjustmentBehavior` | `no-op by design` | Stored; a Windows window has no safe area to inset for, so every value scrolls the content from zero |
| `ScrollView` | `isNestedScrollingEnabled` | `no-op by design` | Android-only nested scroll flag (same as iOS) |
| `ScrollView` | `setOnScroll()` | `works` | Calls back synchronously on the UI thread with the offset as `contentOffset` each time the `ScrollViewer`'s view changes (every frame of a drag, an inertia glide or an animated page), like `scrollViewDidScroll` on iOS; repeated offsets are dropped; a throwing callback is reported, not rethrown into XAML; `undefined` removes the callback. WinUI has no overscroll bounce, so offsets stay within the scrollable range: content that shrinks to fit while scrolled goes back to 0, and the callback reports 0 |
| `ScrollViewContent` | `constructor` | `works` | The `ScrollViewer`'s content panel; the scroll range runs from zero to the content's far edge, as on iOS. Starlight (0.6.1) fits an auto height to the content but caps an auto width at the scroll view's, so a horizontal row needs an explicit width, as on every platform |
| `TextInput` | `multiline` | `works` | Single-line `TextBox` (text centered vertically) or multiline with `AcceptsReturn`, wrapping and a vertical scroll bar; fixed at construction |
| `TextInput` | `text` | `works` | Current text with `\n` line breaks (the `TextBox` stores `\r`), including provisional IME text |
| `TextInput` | `selectedTextRange` | `works` | UTF-16 selection or caret from `SelectionStart` and `SelectionLength` |
| `TextInput` | `markedTextRange` | `works` | Active IME composition range, from the `TextBox` composition events. The emitted values do not depend on whether XAML raises TextChanged or TextCompositionChanged first for a keystroke: the self-test calls the handlers in both orders and gets the same events. The order XAML really uses is not proven: no IME is installed on the test machine, and plain typing and paste raise TextChanged only |
| `TextInput` | `placeholder` | `works` | `PlaceholderText`, which UI Automation also reads as the field's name. A multiline input shows it on one line, cut with an ellipsis, and counts one line of it in its height, as iOS does (a one-line label); 0.5.0 wrapped it and grew the input to fit it |
| `TextInput` | `isFocused` | `works` | Whether the `TextBox` has keyboard focus |
| `TextInput` | `setText()` | `works` | Replaces the text without a change event and keeps the selection within the new bounds. A value equal to the text shown (provisional IME text included) changes nothing and drops a value queued earlier in the composition; any other value during an IME composition is applied once it ends |
| `TextInput` | `setOnBeforeTextChange()` | `works` | Synchronous filter from `BeforeTextChanging`: accept, reject (cancels the edit) or transform (applied with the caret moved to match); a composition is filtered once confirmed; programmatic `setText` bypasses it; a throwing filter rejects the edit and is reported |
| `TextInput` | `focus()` | `works` | Programmatic keyboard focus; false when the input cannot take focus (hidden, disabled, not in a window) |
| `TextInput` | `blur()` | `works` | Moves focus to the window's root view, so no input keeps it |
| `TextInput` | `addOnTextChangedListener()` | `works` | Emits each user edit once, after any filter, and a change of the marked (composition) range alone, before the selection listeners get the same change (as on iOS); a composing keystroke emits once, with its new marked range, and so does a commit that only ends the marked range (Korean); programmatic `setText` does not emit |
| `TextInput` | `addOnSelectionChangedListener()` | `works` | Emits selection, caret and composition range changes, including ones without an edit (UI Automation selection too); each composing keystroke emits its marked range, after the text listeners got the edit (as on iOS); repeats are dropped |
| `TextInput` | `addOnLayoutInvalidatedListener()` | `works` | Emits when text or placeholder changes could change the measured size. The input also lays its tree out itself before the next frame, in XAML's layout pass (`WinView::invalidateLayout()`), and a multiline input measures its text, so a self-sizing input grows and shrinks as the user types and the views after it move in the same frame, or a frame later when more views ask for layout in one frame than its 8 passes serve |
| `View` | `constructor` | `works` | On the view's WinUI element (`NitroPanel`, or the `Grid` around a `TextBlock` or `Image`) |
| `View` | `parent` | `works` | On the view's WinUI element (`NitroPanel`, or the `Grid` around a `TextBlock` or `Image`) |
| `View` | `safeAreaInsets` | `no-op by design` | Always zero |
| `View` | `layoutNodePtr` | `works` | On the view's WinUI element (`NitroPanel`, or the `Grid` around a `TextBlock` or `Image`) |
| `View` | `clipsToBounds` | `works` | On the view's WinUI element (`NitroPanel`, or the `Grid` around a `TextBlock` or `Image`) |
| `View` | `backgroundColor` | `works` | On the view's WinUI element (`NitroPanel`, or the `Grid` around a `TextBlock` or `Image`) |
| `View` | `setBackgroundColor()` | `works` | On the view's WinUI element (`NitroPanel`, or the `Grid` around a `TextBlock` or `Image`) |
| `View` | `opacity` | `works` | On the view's WinUI element (`NitroPanel`, or the `Grid` around a `TextBlock` or `Image`) |
| `View` | `setHidden()` | `works` | On the view's WinUI element (`NitroPanel`, or the `Grid` around a `TextBlock` or `Image`) |
| `View` | `borderWidth` | `works` | On the view's WinUI element (`NitroPanel`, or the `Grid` around a `TextBlock` or `Image`) |
| `View` | `borderColor` | `works` | On the view's WinUI element (`NitroPanel`, or the `Grid` around a `TextBlock` or `Image`) |
| `View` | `setBorderColor()` | `works` | On the view's WinUI element (`NitroPanel`, or the `Grid` around a `TextBlock` or `Image`) |
| `View` | `cornerRadius` | `works` | On the view's WinUI element (`NitroPanel`, or the `Grid` around a `TextBlock` or `Image`), capped at half the view's shorter side as on iOS (less half the border width, since WinUI draws a border's outer edge that much further out), so a large radius draws a pill |
| `View` | `maskedCorners` | `works` | On the view's WinUI element (`NitroPanel`, or the `Grid` around a `TextBlock` or `Image`) |
| `View` | `cornerCurve` | `partial` | Stored; WinUI corners are circular |
| `View` | `setTranslation()` | `works` | On the view's WinUI element (`NitroPanel`, or the `Grid` around a `TextBlock` or `Image`) |
| `View` | `translation` | `works` | On the view's WinUI element (`NitroPanel`, or the `Grid` around a `TextBlock` or `Image`) |
| `View` | `setScale()` | `works` | On the view's WinUI element (`NitroPanel`, or the `Grid` around a `TextBlock` or `Image`) |
| `View` | `scale` | `works` | On the view's WinUI element (`NitroPanel`, or the `Grid` around a `TextBlock` or `Image`) |
| `View` | `setRotation()` | `works` | On the view's WinUI element (`NitroPanel`, or the `Grid` around a `TextBlock` or `Image`) |
| `View` | `rotation` | `works` | On the view's WinUI element (`NitroPanel`, or the `Grid` around a `TextBlock` or `Image`) |
| `View` | `getFrame()` | `works` | On the view's WinUI element (`NitroPanel`, or the `Grid` around a `TextBlock` or `Image`) |
| `View` | `getFrameInWindow()` | `works` | The bounding box of the view's corners in the window, through its transforms and its ancestors' (scroll offsets included); during an animation of a translation, scale or rotation, the view and its descendants are where they are on screen at that moment. Out of a window, relative to its topmost ancestor |
| `View` | `setFrame()` | `works` | On the view's WinUI element (`NitroPanel`, or the `Grid` around a `TextBlock` or `Image`) |
| `View` | `appendChild()` | `works` | On the view's WinUI element (`NitroPanel`, or the `Grid` around a `TextBlock` or `Image`) |
| `View` | `insertBefore()` | `works` | On the view's WinUI element (`NitroPanel`, or the `Grid` around a `TextBlock` or `Image`). Moving a view that is pressed (React reordering keyed children) keeps its press: its recognizers and its ancestors' carry on, and the view captures the pointer again, as on iOS (if the capture is refused, the press ends instead of staying open) |
| `View` | `removeChild()` | `works` | On the view's WinUI element (`NitroPanel`, or the `Grid` around a `TextBlock` or `Image`) |
| `View` | `afterUpdate()` | `works` | On the view's WinUI element (`NitroPanel`, or the `Grid` around a `TextBlock` or `Image`) |
| `View` | `setGestureRecognizers()` | `works` | Tap, long-press and pan recognizers; a view with a tap is a UIA Button with Invoke and a hand cursor |
| `View` | `isUserInteractionEnabled` | `works` | On the view's WinUI element (`NitroPanel`, or the `Grid` around a `TextBlock` or `Image`) |
| `View` | `animate()` | `works` | Returns an `Animator` with the curve as the matching cubic Bézier (linear, ease in, ease out, ease in-out); the duration must be a nonnegative finite number, and 0 applies the changes at once |
| `View` | `animateSpring()` | `works` | Returns an `Animator` whose spring settles by the end of `duration`, as UIKit's `UIViewPropertyAnimator(duration:dampingRatio:)` does (ratios above 1 act as 1); played as Composition keyframes along the spring's path |
| `ViewController` | `constructor` | `works` | Owns the root view, sized to the window content |
| `ViewController` | `view` | `works` | The root `ContainerView` |
| `ViewController` | `keyboardInset` | `no-op by design` | Always `0`: no docked software keyboard |
| `ViewController` | `addOnKeyboardInsetChangedListener()` | `no-op by design` | Never emits |
| `ViewController` | `addOnSafeAreaInsetsChangedListener()` | `no-op by design` | Never emits: a WinUI window has no safe area insets |
| `ViewController` | `addOnSizeChangedListener()` | `works` | Emits the window content size in points (DIPs) on resize and display scale changes |
| `ViewController` | `present()` | `Windows equivalent` | Shows the controller in a sheet over the window's content, above anything this controller presents already: an in-window overlay with a dimmed layer and a panel rising from the bottom (up to 720 points wide, the window's height less 24). UI Automation sees a dialog; keyboard focus moves into it (unless it is in the sheet already), Tab stays in it, nothing under it can take focus, a click lands on the dimmed layer, and focus goes back where it was on dismissal. Through UI Automation, hit-testing (`ElementFromPoint`) finds the sheet's elements at a point under the sheet and the window's unnamed root pane over the dimmed layer alone, never a covered element; the containers under it (views, tappable views) report not enabled and refuse Invoke; clients hear the change (IsEnabled and children-invalidated events on the root view and on each sheet whose reach changed; none on the element above them, which belongs to the XAML island); a tab or the split's sidebar toggle selected or invoked under it does nothing (the tab selection goes back), and Back reports enabled but does not go back. A text field or scroll view under it whose UI Automation element a client took before the sheet opened still takes a value (and its JS events) or scrolls through that reference: those are XAML's own controls, whose peers this port does not replace. While it is open only controllers in it hear keys (a sheet on macOS is its own key window). Escape (also while typing, as in a WinUI dialog), a click on the dimmed layer or the Close button dismiss it, as a swipe down does on iOS. The completion runs once the opening animation ends (at once with animation effects off), exactly once, also when a reload or the exit interrupts it. Throws for itself, a controller already presented or shown as a screen, or when the presenter is in no window, which includes a presenter whose own sheet is closing (that close finishes first, taking it out of the window, so no sheet is left open from a controller that has gone) |
| `ViewController` | `dismiss()` | `works` | Closes what this controller presents and everything above it (the bottom sheet animates, the rest go at once), or, when it presents nothing, the sheet it is shown in; with nothing to close the completion runs at once. Exactly once, as for `present()` |
| `ViewController` | `addOnKeyPressedListener()` | `Windows equivalent` | Keys pressed while the controller is shown, deepest controller first; while a sheet is open, only the controllers in the topmost sheet. `command` and `control` both mean Ctrl; while a text input has focus only Ctrl and Alt shortcuts arrive. AltGr (right Alt, which Windows reports with left Ctrl) is no modifier on layouts that have it, so AltGr+K is K; on layouts without it (US English) left Ctrl with right Alt is Ctrl+Alt |
| `Window` | `constructor` | `works` | A WinUI 3 `Window` whose content is the controller's view; the default size is 800 × 600 points |
| `Window` | `screen` | `works` | The window's monitor |
| `Window` | `makeKeyAndVisible()` | `works` | Calls `Window.Activate()`; a window replacing a minimized one at a runtime reload is shown minimized instead, without activation |
| `Window` | `showSplashScreen()` | `no-op by design` | Accepted without showing a splash screen |
| `Window` | `hideSplashScreen()` | `no-op by design` | Accepted |
| `WindowScene` | `windows` | `works` | The windows the scene created |
