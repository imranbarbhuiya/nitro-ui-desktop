# NitroUI 0.8.0 macOS Feature Parity

This matrix tracks every member of every Nitrogen spec in NitroUI `0.8.0` (`nitro-ui-core`, `nitro-links`, `nitro-ui-runtime`, `nitro-networking`, `nitro-ui-dev`, `nitro-ui-glass`, `nitro-ui-navigation`, `nitro-ui-renderer`, `nitro-ui-swiftui`, and `nitro-ui-widgets`) and compares `nitro-ui-macos` against iOS.

`test/parity.test.ts` parses every `.nitro.ts` spec in these packages and fails if any spec member is missing from or drifts out of this document.

Status legend:
- `works`: matches iOS behavior directly on macOS
- `Mac equivalent`: implemented using native AppKit / macOS semantics
- `no-op by design`: accepted cleanly without throwing where the concept does not apply to macOS
- `missing`: not implemented

## nitro-ui-core

| Spec | Member | Status | Notes |
| --- | --- | --- | --- |
| `AnimationFrameScheduler` | `constructor` | `works` | CoreVideo display link with main-display and timer fallbacks |
| `AnimationFrameScheduler` | `requestAnimationFrame()` | `works` | Falls back to `CGMainDisplayID()` when display is asleep and 60 Hz timer on headless hosts; a frame that overruns gets the newest timestamp instead of a backlog; pauses while the app is hidden |
| `AnimationFrameScheduler` | `cancelAnimationFrame()` | `works` | Cancels pending callback and stops display link when idle |
| `ApplicationLifecycle` | `constructor` | `works` | Created by `Application` in JS |
| `ApplicationLifecycle` | `state` | `Mac equivalent` | `active` while the app is frontmost, `inactive` while another app is, `background` while it is hidden; the app keeps running in all three |
| `ApplicationLifecycle` | `addOnStateChangedListener()` | `works` | Calls back on each change; returning from `background` passes through `inactive`, as on iOS |
| `Logger` | `static debug()` | `works` | Shared Apple `os.Logger` implementation |
| `Logger` | `static info()` | `works` | Shared Apple `os.Logger` implementation |
| `Logger` | `static warn()` | `works` | Shared Apple `os.Logger` implementation |
| `Logger` | `static error()` | `works` | Shared Apple `os.Logger` implementation |
| `NativeURL` | `static parse()` | `works` | Shared C++ Ada URL parser |
| `NativeURL` | `static canParse()` | `works` | Shared C++ Ada URL parser |
| `NativeURL` | `origin` | `works` | Shared C++ Ada URL implementation |
| `NativeURL` | `href` | `works` | Shared C++ Ada URL implementation |
| `NativeURL` | `setHref()` | `works` | Shared C++ Ada URL implementation |
| `NativeURL` | `protocol` | `works` | Shared C++ Ada URL implementation |
| `NativeURL` | `username` | `works` | Shared C++ Ada URL implementation |
| `NativeURL` | `password` | `works` | Shared C++ Ada URL implementation |
| `NativeURL` | `host` | `works` | Shared C++ Ada URL implementation |
| `NativeURL` | `hostname` | `works` | Shared C++ Ada URL implementation |
| `NativeURL` | `port` | `works` | Shared C++ Ada URL implementation |
| `NativeURL` | `pathname` | `works` | Shared C++ Ada URL implementation |
| `NativeURL` | `search` | `works` | Shared C++ Ada URL implementation |
| `NativeURL` | `hash` | `works` | Shared C++ Ada URL implementation |
| `NativeURLSearchParams` | `constructor` | `works` | Shared C++ Ada URLSearchParams implementation |
| `NativeURLSearchParams` | `size` | `works` | Shared C++ Ada URLSearchParams implementation |
| `NativeURLSearchParams` | `reset()` | `works` | Shared C++ Ada URLSearchParams implementation |
| `NativeURLSearchParams` | `append()` | `works` | Shared C++ Ada URLSearchParams implementation |
| `NativeURLSearchParams` | `remove()` | `works` | Shared C++ Ada URLSearchParams implementation |
| `NativeURLSearchParams` | `get()` | `works` | Shared C++ Ada URLSearchParams implementation |
| `NativeURLSearchParams` | `getAll()` | `works` | Shared C++ Ada URLSearchParams implementation |
| `NativeURLSearchParams` | `has()` | `works` | Shared C++ Ada URLSearchParams implementation |
| `NativeURLSearchParams` | `set()` | `works` | Shared C++ Ada URLSearchParams implementation |
| `NativeURLSearchParams` | `sort()` | `works` | Shared C++ Ada URLSearchParams implementation |
| `NativeURLSearchParams` | `serialize()` | `works` | Shared C++ Ada URLSearchParams implementation |
| `NativeURLSearchParams` | `entry()` | `works` | Shared C++ Ada URLSearchParams implementation |
| `Performance` | `constructor` | `works` | Shared Apple monotonic clock |
| `Performance` | `timeOrigin` | `works` | Shared Apple monotonic clock |
| `Performance` | `now()` | `works` | Shared Apple monotonic clock |
| `Platform` | `static OS` | `Mac equivalent` | Native spec returns `.ios` for unmodified 0.8.0 dev server protocol; JS bundler plugin replaces static and runtime `Platform.OS` with `'macos'` |
| `Timers` | `constructor` | `works` | Shared Apple dispatch timers |
| `Timers` | `setTimeout()` | `works` | Shared Apple dispatch timers |
| `Timers` | `clearTimeout()` | `works` | Shared Apple dispatch timers |
| `Timers` | `setInterval()` | `works` | Shared Apple dispatch timers |
| `Timers` | `clearInterval()` | `works` | Shared Apple dispatch timers |

## nitro-links

`Linking` moved here from `nitro-ui-core` in NitroUI 0.5.0. `prepare` links the package when the app depends on it, with an AppKit `HybridLinking` in place of its UIKit one.

| Spec | Member | Status | Notes |
| --- | --- | --- | --- |
| `Linking` | `static openURL()` | `works` | Opens URLs through `NSWorkspace.shared.open(_:configuration:)` without blocking the main thread; rejects `file:` URLs (use `DesktopShell.openPath`) and scheme-less strings, like iOS rejects URLs no app can open |
| `Linking` | `static canOpenURL()` | `works` | Asks Launch Services for an app that opens the URL; `false` for `file:` URLs and scheme-less strings, which `openURL` rejects. No `LSApplicationQueriesSchemes` entry is needed |
| `Linking` | `static openSettings()` | `Mac equivalent` | Opens System Settings: macOS has no settings page per app |

## nitro-ui-runtime

`nitro-ui-runtime` defines no `.nitro.ts` HybridObject specs. Its runtime surface is composed of the Hermes JS engine (`JSRuntime.swift`, `PreparedJavaScript.swift`, `NitroUIRuntimeCxx`) and the host application delegate:

| Component | Status | Notes |
| --- | --- | --- |
| `JSRuntime` / `PreparedJavaScript` / `NitroUIRuntimeCxx` | `works` | Linked directly from upstream `nitro-ui-runtime@0.8.0` |
| `NitroUIAppDelegate` | `Mac equivalent` | AppKit `NSApplicationDelegate` lifecycle, standard main menu (About, Services, Hide, Zoom, Full Screen, Bring All to Front), reopen, opened URLs kept until a handler is set, memory pressure, runtime reload that keeps the window frame, and Debug `DevLoader` hook |
| JS globals (`console`, `URL`, `fetch`, `WebSocket`, timers, `requestAnimationFrame`, `performance`, microtasks) | `works` | Installed identically via upstream `nitro-ui-runtime` JS entry |

## nitro-networking

| Spec | Member | Status | Notes |
| --- | --- | --- | --- |
| `FetchCancellation` | `constructor` | `works` | Shared Apple `URLSession` networking |
| `FetchCancellation` | `cancelled` | `works` | Shared Apple `URLSession` networking |
| `FetchCancellation` | `cancel()` | `works` | Shared Apple `URLSession` networking |
| `Networking` | `static fetch()` | `works` | Shared Apple `URLSession` networking; responses store cookies in `HTTPCookieStorage.shared` and later requests send them, `handleCookies: false` (`credentials: 'omit'` in `fetch`) does neither, and a redirect to another origin drops caller-supplied `Authorization` and `Cookie` headers |
| `Response` | `headers` | `works` | Shared Apple `URLSession` networking |
| `Response` | `headerEntries` | `works` | Shared Apple `URLSession` networking |
| `Response` | `status` | `works` | Shared Apple `URLSession` networking |
| `Response` | `ok` | `works` | Shared Apple `URLSession` networking |
| `Response` | `statusText` | `works` | Shared Apple `URLSession` networking |
| `Response` | `url` | `works` | Shared Apple `URLSession` networking |
| `Response` | `redirected` | `works` | Shared Apple `URLSession` networking |
| `Response` | `type` | `works` | Shared Apple `URLSession` networking |
| `Response` | `bodyUsed` | `works` | Shared Apple `URLSession` networking |
| `Response` | `arrayBuffer()` | `works` | Shared Apple `URLSession` networking |
| `Response` | `json()` | `works` | Shared Apple `URLSession` networking |
| `Response` | `text()` | `works` | Shared Apple `URLSession` networking |
| `Response` | `readBodyChunk()` | `works` | Shared Apple `URLSession` networking |
| `Response` | `cancelBody()` | `works` | Shared Apple `URLSession` networking |
| `WebSocket` | `constructor` | `works` | Shared Apple `URLSessionWebSocketTask` |
| `WebSocket` | `send()` | `works` | Shared Apple `URLSessionWebSocketTask` |
| `WebSocket` | `close()` | `works` | Shared Apple `URLSessionWebSocketTask` |
| `WebSocket` | `addOnOpenedListener()` | `works` | Shared Apple `URLSessionWebSocketTask` |
| `WebSocket` | `addOnMessageReceivedListener()` | `works` | Shared Apple `URLSessionWebSocketTask` |
| `WebSocket` | `addOnClosedListener()` | `works` | Shared Apple `URLSessionWebSocketTask` |
| `WebSocket` | `addOnErrorListener()` | `works` | Shared Apple `URLSessionWebSocketTask` |

## nitro-ui-dev

Compiled and linked in Debug builds only; completely omitted from Release builds.

| Spec | Member | Status | Notes |
| --- | --- | --- | --- |
| `DevBundles` | `static getServerURL()` | `Mac equivalent` | Reads `-NitroUIDevServerURL`, Bonjour selection, or cached server URL |
| `DevBundles` | `static getBundleID()` | `works` | The version of the running app bundle, which the dev server compares with its own |
| `DevBundles` | `static isOfflineBundle()` | `works` | Whether the saved bundle runs because the server did not answer |
| `DevBundles` | `static hasAppBundle()` | `Mac equivalent` | Reports whether `app.js` evaluated in the current session |
| `DevBundles` | `static showLauncher()` | `Mac equivalent` | Shows AppKit Dev Server launcher window with Bonjour discovery, cached bundles, Retry, and Cancel (or Quit when there is no app to return to) |
| `DevBundles` | `static openAfterRestart()` | `Mac equivalent` | Stores the server that the next runtime reload loads from |
| `DevBundles` | `static hideLauncher()` | `Mac equivalent` | Closes the AppKit Dev Server launcher window |
| `DevErrors` | `static setOnReload()` | `Mac equivalent` | Registers reload callback invoked by `Cmd+R` and Error Overlay Reload button |
| `DevErrors` | `static configure()` | `Mac equivalent` | Configures dev server base URL for source-map symbolication and open-in-editor |
| `DevErrors` | `static show()` | `Mac equivalent` | Presents AppKit Error Overlay with symbolicated stack frames, syntax-highlighted code frame, and Open in Editor |
| `DevErrors` | `static hide()` | `Mac equivalent` | Dismisses Error Overlay and warning banner |
| `DevErrors` | `static showBuildError()` | `Mac equivalent` | Displays blocking build error sheet until the bundler recovers |
| `DevErrors` | `static hideBuildError()` | `Mac equivalent` | Clears blocking build error overlay |
| `DevLoadingView` | `static showReload()` | `Mac equivalent` | Shows AppKit loading HUD pill while fetching bundles |
| `DevLoadingView` | `static showRefresh()` | `Mac equivalent` | Shows AppKit refreshing HUD pill during Fast Refresh |
| `DevLoadingView` | `static hide()` | `Mac equivalent` | Hides the loading HUD pill |
| `DevMenu` | `static setOnSwitchServer()` | `Mac equivalent` | Wires Change Dev Server action |
| `DevMenu` | `static setConnected()` | `Mac equivalent` | Updates connection indicator in the AppKit Dev Menu panel |
| `DevMenu` | `static toggle()` | `Mac equivalent` | Toggles AppKit Dev Menu panel (`Cmd+D` or terminal `m`) |
| `DevMenu` | `static hide()` | `Mac equivalent` | Hides the AppKit Dev Menu panel |
| `DevToast` | `static show()` | `Mac equivalent` | Displays floating AppKit status pill with optional click handler |
| `DevToast` | `static hide()` | `Mac equivalent` | Dismisses the status pill |

## nitro-ui-glass

| Spec | Member | Status | Notes |
| --- | --- | --- | --- |
| `LiquidGlass` | `static isSupported` | `works` | True on macOS 26+ when `NSGlassEffectView` is available |
| `NativeLiquidGlassContainerView` | `constructor` | `works` | Backed by `NSGlassEffectContainerView` on macOS 26+ (fallback container on 13-15) |
| `NativeLiquidGlassContainerView` | `spacing` | `works` | Configures container spacing |
| `NativeLiquidGlassView` | `constructor` | `works` | Backed by `NSGlassEffectView` on macOS 26+ (fallback view on 13-15); the glass takes one uniform `cornerRadius` because `NSGlassEffectView` has no per-corner radii or corner curve |
| `NativeLiquidGlassView` | `effect` | `works` | Supports `regular`, `clear`, and `none` |
| `NativeLiquidGlassView` | `interactive` | `works` | Configures interactive glass effect (`effectIsInteractive` on macOS 27+) |
| `NativeLiquidGlassView` | `tintColor` | `works` | Applies RGBA tint color |
| `NativeLiquidGlassView` | `colorScheme` | `works` | Overrides appearance (`light`, `dark`, `system`) |
| `NativeLiquidGlassView` | `animated` | `works` | Animates effect transitions, and fades the glass in and out when switching to or from `none` |
| `NativeLiquidGlassView` | `animationDuration` | `works` | Controls transition duration |

## nitro-ui-navigation

| Spec | Member | Status | Notes |
| --- | --- | --- | --- |
| `NavigationScreen` | `constructor` | `works` | Owns a `HybridViewController` with adaptive `.windowBackgroundColor` |
| `NavigationScreen` | `viewController` | `works` | Returns the screen's `HybridViewController` |
| `NavigationScreen` | `headerShown` | `Mac equivalent` | Controls the stack toolbar Back button, window title, and a modal sheet's title bar |
| `NavigationScreen` | `presentation` | `Mac equivalent` | Supports `card` (stack push) and `modal` (AppKit sheet with a title bar and close button; `Esc` closes it) |
| `NavigationScreen` | `onAndroidBackPress` | `no-op by design` | Android-only back press handler (same as iOS) |
| `NavigationScreen` | `androidBackTransition` | `no-op by design` | Android-only predictive back transition (same as iOS) |
| `NavigationScreen` | `title` | `works` | Updates window title, tab label, and modal sheet title |
| `NavigationScreen` | `headerTintColor` | `Mac equivalent` | Tints the stack and split toolbar Back buttons and a sheet's close button |
| `NavigationScreen` | `sharedElementId` | `Mac equivalent` | Drives AppKit zoom snapshot transitions between matching `NavigationSharedElement` views in `NavigationStack` |
| `NavigationScreen` | `tabBarImage` | `Mac equivalent` | Sets `NSTabViewItem.image` from `Image` or `ImageLoader` |
| `NavigationScreen` | `tabBarSFSymbol` | `Mac equivalent` | Sets `NSTabViewItem.image` from macOS SF Symbols |
| `NavigationScreen` | `tabBarBadge` | `Mac equivalent` | Appends badge text to the `NSTabViewItem` label |
| `NavigationScreen` | `sheetAllowedDetents` | `Mac equivalent` | Validates detents and sizes the presented AppKit sheet height proportionally |
| `NavigationScreen` | `sheetInitialDetentIndex` | `Mac equivalent` | Selects the initial detent fraction (including `-1` for tallest) |
| `NavigationScreen` | `sheetGrabberVisible` | `Mac equivalent` | Displays a centered top grabber pill inside the AppKit sheet |
| `NavigationScreen` | `sheetCornerRadius` | `Mac equivalent` | Applies corner radius clipping to the AppKit sheet content view |
| `NavigationSharedElement` | `constructor` | `Mac equivalent` | Backed by `NavigationSharedElementView` (`FlippedView` marker) |
| `NavigationSharedElement` | `sharedElementId` | `Mac equivalent` | Identifies source and destination views for `NavigationStack` shared-element transitions |
| `NavigationSplit` | `constructor` | `Mac equivalent` | Native `NSSplitViewController` with sidebar, detail, and inspector columns |
| `NavigationSplit` | `attachTo()` | `Mac equivalent` | Attaches split controller; owns the window toolbar while on screen, unless the app installed its own toolbar (such as `WindowToolbar` from `nitro-ui-desktop`), which it leaves alone; a split in a sheet gets no toolbar |
| `NavigationSplit` | `removeFromParent()` | `Mac equivalent` | Detaches split controller, restores the window toolbar and title, and removes observers |
| `NavigationSplit` | `isCollapsed` | `works` | Reports collapsed narrow-width state |
| `NavigationSplit` | `addOnCollapsedChangedListener()` | `works` | Emits collapse state changes on window resize |
| `NavigationSplit` | `addOnPopListener()` | `works` | Emits stack pops in split columns |
| `NavigationSplit` | `restoreScreens()` | `works` | Shows the column screens again, including ones a native back action removed |
| `NavigationSplit` | `prefersCollapsed` | `works` | Forces collapsed or expanded layout |
| `NavigationSplit` | `preferredDisplayMode` | `Mac equivalent` | Maps `detailOnly` / `sidebarBesideDetail` / `automatic` to sidebar collapse |
| `NavigationSplit` | `displayMode` | `Mac equivalent` | Reports active split display mode |
| `NavigationSplit` | `addOnDisplayModeChangedListener()` | `works` | Emits display mode changes when sidebar toggles |
| `NavigationSplit` | `showSidebar()` | `works` | Expands the sidebar column with animation |
| `NavigationSplit` | `hideSidebar()` | `works` | Collapses the sidebar column with animation |
| `NavigationSplit` | `preferredSplitBehavior` | `no-op by design` | macOS `NSSplitViewController` always tiles sidebar beside detail; property is stored without throwing |
| `NavigationSplit` | `showsSidebarToggle` | `works` | Shows or hides the toolbar sidebar toggle button (disabled while collapsed); the Back button shows either way |
| `NavigationSplit` | `preferredSidebarWidth` | `works` | Sets target sidebar width within bounds |
| `NavigationSplit` | `minimumSidebarWidth` | `works` | Sets `NSSplitViewItem.minimumThickness` |
| `NavigationSplit` | `maximumSidebarWidth` | `works` | Sets `NSSplitViewItem.maximumThickness` |
| `NavigationSplit` | `inspectorVisible` | `works` | Shows or hides the trailing inspector column; a collapsed split shows it as a sheet with a close button |
| `NavigationSplit` | `addOnInspectorHiddenListener()` | `works` | Fires when the user closes the inspector column or sheet |
| `NavigationSplit` | `preferredInspectorWidth` | `works` | Configures inspector column width |
| `NavigationSplit` | `minimumDetailWidth` | `works` | Sets detail column minimum thickness and collapse threshold |
| `NavigationStack` | `constructor` | `Mac equivalent` | Native `MacStackContainerController` supporting push/pop, `Cmd+[` and `Esc` (innermost visible stack first; `Esc` does nothing while a text input has focus), modal sheets, and shared-element transitions |
| `NavigationStack` | `attachTo()` | `Mac equivalent` | Attaches stack container; owns the unified window toolbar while on screen and hands it on when hidden. An app-installed toolbar, such as `WindowToolbar` from `nitro-ui-desktop`, takes its place (no Back button or title) until it is removed; a stack in a sheet gets no toolbar |
| `NavigationStack` | `removeFromParent()` | `Mac equivalent` | Dismisses sheets, restores the window toolbar and title, and detaches |
| `NavigationStack` | `addOnPopListener()` | `works` | Emits pop count on Back button, `Cmd+[`, `Esc`, or when the user closes a sheet with `Esc` or its close button |
| `NavigationTabs` | `constructor` | `Mac equivalent` | Native `NSTabViewController` (`.segmentedControlOnTop`) with adaptive background |
| `NavigationTabs` | `attachTo()` | `Mac equivalent` | Attaches tab view controller to parent |
| `NavigationTabs` | `removeFromParent()` | `Mac equivalent` | Detaches tab view controller |
| `NavigationTabs` | `selectedIndex` | `works` | Gets and sets selected tab index |
| `NavigationTabs` | `tabBarActiveTintColor` | `no-op by design` | Accepted; AppKit draws the tab control's labels and icons in system colors |
| `NavigationTabs` | `tabBarInactiveTintColor` | `no-op by design` | Accepted; AppKit draws the tab control's labels and icons in system colors |
| `NavigationTabs` | `tabBarBackgroundColor` | `Mac equivalent` | Fills the strip behind the segmented tab control |
| `NavigationTabs` | `tabBarActiveIndicatorColor` | `Mac equivalent` | Fills the selected segment (`selectedSegmentBezelColor`) |
| `NavigationTabs` | `addOnTabSelectedListener()` | `works` | Emits user-initiated tab changes |

## nitro-ui-renderer

| Spec | Member | Status | Notes |
| --- | --- | --- | --- |
| `Animator` | `startAnimation()` | `works` | Starts curve or spring Core Animation session with optional delay and completion; a delayed animator stays alive until it starts or is stopped |
| `Animator` | `pauseAnimation()` | `works` | Freezes layer presentation timing; releasing a paused animator lets its layers go to their final values |
| `Animator` | `stopAnimation()` | `works` | Stops animation either syncing model to presented values or snapping to target |
| `Appearance` | `constructor` | `works` | Observes `NSApp.effectiveAppearance` |
| `Appearance` | `getColorScheme()` | `works` | Returns `'light'` or `'dark'` |
| `Appearance` | `addOnColorSchemeChangedListener()` | `works` | Emits appearance changes |
| `Appearance` | `setColorScheme()` | `works` | Sets `NSApp.appearance` (`light`, `dark`, or system default) |
| `Application` | `static supportsShadows` | `works` | Returns `true` |
| `Application` | `static createView()` | `works` | Creates a `HybridContainerView` |
| `Application` | `static createTextInput()` | `works` | Creates single-line or multiline `HybridTextInput` |
| `Application` | `static registerRoot()` | `works` | Registers root scene factory callback |
| `Application` | `static reloadRuntime()` | `works` | Triggers `NitroUIAppDelegate.reloadRuntime()`, keeping the window's frame and full-screen state |
| `ContainerView` | `constructor` | `works` | `NativeContainerView` supporting solid fills, gradients, shadows, corners, borders |
| `ContainerView` | `setBackgroundGradient()` | `works` | `CAGradientLayer` with animated color, location, startPoint, endPoint, frame, and corner transitions |
| `ContainerView` | `setBoxShadows()` | `works` | GPU `shadowPath` for every shadow, with a `CAShapeLayer` mask clipping inset shadows and knocking outset shadows out of translucent fills; animates shadow color, radius, and path; accepts and ignores the Android-only `renderEffectOnAndroid` argument, as iOS does |
| `Fonts` | `static registerFont()` | `works` | Loads the font file with CoreText (`CTFontManagerCreateFontDescriptorFromData`) |
| `Fonts` | `static hasFont()` | `works` | Whether `Text` can show the font now: the app packages it, or `registerFont` added it |
| `Fonts` | `static expectFont()` | `works` | `Text` in this font shows the system font until `registerFont` adds it or `rejectFont` says why it cannot |
| `Fonts` | `static rejectFont()` | `works` | `Text` that waits for this font, or uses it later, reports the reason as an error |
| `GestureRecognizer` | `numberOfTouches` | `Mac equivalent` | Reports active mouse pointer count (`0` or `1`) |
| `GestureRecognizer` | `isEnabled` | `works` | Enables or disables recognition |
| `GestureRecognizer` | `state` | `works` | Maps `NSGestureRecognizer.State` to Nitro gesture state |
| `GestureRecognizer` | `location()` | `works` | The pointer's last position in the given view's coordinates, through its transforms; `{ x: 0, y: 0 }` before the first event |
| `LongPressGestureRecognizer` | `constructor` | `Mac equivalent` | Mouse press-and-hold recognizer |
| `LongPressGestureRecognizer` | `minimumPressDuration` | `works` | Configures hold duration; NaN reports an error and keeps the previous value |
| `LongPressGestureRecognizer` | `allowableMovement` | `works` | Configures movement tolerance in points; NaN reports an error and keeps the previous value |
| `LongPressGestureRecognizer` | `numberOfTapsRequired` | `works` | Configures required clicks; NaN reports an error and keeps the previous value |
| `LongPressGestureRecognizer` | `numberOfTouchesRequired` | `Mac equivalent` | Enforced; values > 1 never trigger on 1-pointer mouse input; NaN reports an error and keeps the previous value |
| `LongPressGestureRecognizer` | `gestureRecognizerShouldBegin` | `works` | Calls JS predicate once, when the press delay ends and the recognizer is about to begin |
| `LongPressGestureRecognizer` | `shouldRecognizeSimultaneouslyWith` | `works` | Asked when another recognizer could run at the same time; both run when either side agrees, as in UIKit |
| `LongPressGestureRecognizer` | `shouldRequireFailureOf` | `works` | `true` makes this recognizer wait until the other one fails |
| `LongPressGestureRecognizer` | `shouldBeRequiredToFailBy` | `works` | `true` makes the other recognizer wait until this one fails |
| `LongPressGestureRecognizer` | `onLongPress` | `works` | Fires state transitions |
| `PanGestureRecognizer` | `constructor` | `Mac equivalent` | Mouse drag pan recognizer; begins after 10 pt of movement so small wobbles still reach tappable children |
| `PanGestureRecognizer` | `maximumNumberOfTouches` | `Mac equivalent` | Enforced against single-pointer mouse input; NaN reports an error and keeps the previous value |
| `PanGestureRecognizer` | `minimumNumberOfTouches` | `Mac equivalent` | Enforced against single-pointer mouse input; NaN reports an error and keeps the previous value |
| `PanGestureRecognizer` | `translation()` | `works` | Returns pan delta in points |
| `PanGestureRecognizer` | `velocity()` | `works` | Returns pan velocity in points/second |
| `PanGestureRecognizer` | `gestureRecognizerShouldBegin` | `works` | Calls JS predicate once, when the drag passes 10 pt, with `translation()` and `velocity()` already set; the deepest pan that agrees begins |
| `PanGestureRecognizer` | `shouldRecognizeSimultaneouslyWith` | `works` | Asked when another recognizer could run at the same time; both run when either side agrees, as in UIKit |
| `PanGestureRecognizer` | `shouldRequireFailureOf` | `works` | `true` makes this recognizer wait until the other one fails |
| `PanGestureRecognizer` | `shouldBeRequiredToFailBy` | `works` | `true` makes the other recognizer wait until this one fails |
| `PanGestureRecognizer` | `onPan` | `works` | Fires state transitions |
| `TapGestureRecognizer` | `constructor` | `Mac equivalent` | Click recognizer with transform-aware hit testing, AXPress, and Space/Return keyboard activation |
| `TapGestureRecognizer` | `numberOfTapsRequired` | `works` | Configures single/multi-click count; fires on every Nth click of a run; NaN reports an error and keeps the previous value |
| `TapGestureRecognizer` | `numberOfTouchesRequired` | `Mac equivalent` | Enforced; values > 1 never trigger on 1-pointer mouse click; NaN reports an error and keeps the previous value |
| `TapGestureRecognizer` | `gestureRecognizerShouldBegin` | `works` | Calls JS predicate once, on release; the deepest tap that agrees fires and an ancestor gets the click when it declines |
| `TapGestureRecognizer` | `shouldRecognizeSimultaneouslyWith` | `works` | Asked when another recognizer could run at the same time; both run when either side agrees, as in UIKit |
| `TapGestureRecognizer` | `shouldRequireFailureOf` | `works` | `true` makes this recognizer wait until the other one fails |
| `TapGestureRecognizer` | `shouldBeRequiredToFailBy` | `works` | `true` makes the other recognizer wait until this one fails |
| `TapGestureRecognizer` | `onTap` | `works` | Fires on click, AXPress, or focused Space/Return |
| `Image` | `width` | `works` | Image width in points |
| `Image` | `height` | `works` | Image height in points |
| `Image` | `toRawPixelData()` | `works` | Synchronous raw pixel extraction |
| `Image` | `toRawPixelDataAsync()` | `works` | Asynchronous raw pixel extraction |
| `Image` | `toEncodedImageData()` | `works` | PNG, JPG, and HEIC encoding |
| `Image` | `toEncodedImageDataAsync()` | `works` | Async PNG, JPG, and HEIC encoding |
| `Image` | `toBase64Async()` | `works` | Async base64 encoding |
| `Image` | `resize()` | `works` | CoreGraphics resize |
| `Image` | `resizeAsync()` | `works` | Async CoreGraphics resize |
| `Image` | `rotate()` | `works` | CoreGraphics rotation; the result's size is in points, at the source's pixel density |
| `Image` | `rotateAsync()` | `works` | Async CoreGraphics rotation |
| `Image` | `crop()` | `works` | CoreGraphics crop |
| `Image` | `cropAsync()` | `works` | Async CoreGraphics crop |
| `Image` | `mirrorHorizontally()` | `works` | CoreGraphics horizontal flip that keeps the point size |
| `Image` | `mirrorHorizontallyAsync()` | `works` | Async horizontal flip |
| `Image` | `saveToFileAsync()` | `works` | Writes encoded image to disk |
| `Image` | `saveToTemporaryFileAsync()` | `works` | Writes encoded image to temporary file |
| `Image` | `renderInto()` | `works` | Renders image into a new canvas; position and size are in points |
| `Image` | `renderIntoAsync()` | `works` | Async renderInto |
| `ImageFactory` | `static createBlankImage()` | `works` | Creates blank solid/transparent image |
| `ImageFactory` | `static createBlankImageAsync()` | `works` | Async blank image creation |
| `ImageFactory` | `static loadFromFile()` | `works` | Loads image from a file path or `file://` URL, applying EXIF orientation |
| `ImageFactory` | `static loadFromFileAsync()` | `works` | Async file load |
| `ImageFactory` | `static loadFromResources()` | `works` | Loads bundled image / asset catalog resource |
| `ImageFactory` | `static loadFromResourcesAsync()` | `works` | Async bundled resource load |
| `ImageFactory` | `static hasResource()` | `works` | Checks whether resource exists in bundle / Assets.car |
| `ImageFactory` | `static loadFromSymbol()` | `works` | Loads macOS SF Symbol as a template image; AppKit supplies its localized accessibility description (for example "favorite" for `star.fill`), not the symbol name; untinted, it draws in the label color for the view's appearance |
| `ImageFactory` | `static loadFromRawPixelData()` | `works` | Creates image from raw pixels |
| `ImageFactory` | `static loadFromRawPixelDataAsync()` | `works` | Async raw pixel load |
| `ImageFactory` | `static loadFromEncodedImageData()` | `works` | Decodes a copy of a PNG/JPG/WebP/HEIC buffer, applying EXIF orientation |
| `ImageFactory` | `static loadFromEncodedImageDataAsync()` | `works` | Async encoded buffer decode |
| `ImageLoader` | `constructor` | `works` | Async image loader with view lifecycle binding; decodes encoded bytes, bundled data assets and plain bundled bitmaps off the main thread, up front when `decodeOnLoad` is `true`; asset-catalog, vector and symbol images load as they are |
| `ImageLoader` | `loadImage()` | `works` | Loads image asynchronously |
| `ImageLoader` | `requestImage()` | `works` | Requests decode sized for an `ImageView`; an image the loader already decoded for that size and display scale shows at once; during a window live resize it waits for the resize to end |
| `ImageLoader` | `dropImage()` | `works` | Cancels/detaches image request for an `ImageView` |
| `ImageView` | `constructor` | `works` | `NitroImageView` with `.image` accessibility role; like `UIImageView`, it is an accessibility element only when labelled or tappable |
| `ImageView` | `setDropShadows()` | `works` | Multi-stage drop shadow chain with animated color, radius, and offset changes |
| `ImageView` | `setTintColor()` | `works` | Alpha-masked tint rendering with Core Animation support during `View.animate`; without a tint, template images draw in the label color and follow Light and Dark Mode |
| `ImageView` | `image` | `works` | Accepts `Image` or `ImageLoader` |
| `ImageView` | `resizeMode` | `works` | Supports `cover`, `contain`, `center`, `stretch` |
| `ImageView` | `decodeSize` | `works` | Honors `original` vs view-sized downsampling |
| `ImageView` | `recyclingKey` | `works` | Resets stale content on list cell reuse; an image the loader already decoded for the view replaces the previous one without a blank frame |
| `ImageView` | `androidEnableHardwareBitmap` | `no-op by design` | Android-only hardware bitmap flag; accepted and ignored (same as iOS) |
| `Keyboard` | `static dismiss()` | `Mac equivalent` | Resigns text first responder when `keepFocus` is false; resolves cleanly when `keepFocus` is true (hardware keyboard) |
| `Label` | `constructor` | `works` | Layer-backed `LabelView` (`wantsUpdateLayer`) using CoreText for single-line and a shared TextKit stack for multiline, with `.staticText` accessibility role; accepts the `iosRenderer` argument (see `iosRenderer`) |
| `Label` | `text` | `works` | Sets label text and accessibility value/label |
| `Label` | `color` | `works` | Sets RGBA text color |
| `Label` | `fontSize` | `works` | Sets point font size |
| `Label` | `fontWeight` | `works` | Sets system or custom font weight |
| `Label` | `font` | `works` | Sets named/registered font family |
| `Label` | `lineHeight` | `works` | Configures minimum/maximum line height |
| `Label` | `textAlign` | `works` | Supports `start`, `center`, `end`, `justify` with RTL awareness |
| `Label` | `numberOfLines` | `works` | Caps displayed line count |
| `Label` | `ellipsizeMode` | `works` | Supports `tail` and `clip` |
| `Label` | `iosRenderer` | `Mac equivalent` | Returns the renderer passed to the constructor (`label` by default). `LabelView` already draws a one-line label as a single Core Text line, so both values draw the same on macOS; `core-text` with a `numberOfLines` other than 1 throws on the next update, as on iOS |
| `Label` | `lineCount` | `works` | Lines the text takes inside the label's padding at its current width, up to `numberOfLines`; the label's height does not cut the count short, as on Android; from Core Text for one line and TextKit otherwise; `0` for empty text or before the label has a width. Unlike iOS, Release builds report it too and the count accounts for padding |
| `ListView` | `constructor` | `works` | Virtualized Fenwick-tree AppKit list with `.list` and `.row` accessibility roles; the list reports its row count and each row its position; scrollers always overlay the content. A row with an explicit extent of 0 along the scroll axis gets no cell until it has an extent again, and accessibility leaves it out of the row count and of the positions of the rows after it. One sync (a snapshot being applied, or the pass after a scroll or a layout change) renders at most 256 rows, starting with the rows around an anchored row or else the rows in view, and the rest follow on the next turns of the main run loop, which runs timers and can handle events in between; several syncs in one turn, such as two scrolls, each render up to 256. That is the only limit on rows in view: thousands of rows a fraction of a point tall each still get a cell, as does a self-sizing row whose content measures 0 |
| `ListView` | `setHorizontal()` | `works` | Switches between vertical and horizontal scrolling; horizontal rows lay out left to right in every layout direction |
| `ListView` | `setRefreshControl()` | `Mac equivalent` | Supports macOS trackpad overscroll pull-to-refresh firing `onRefresh` and displays a native `NSProgressIndicator` pill tinted with `tintColor`; a mouse wheel never refreshes; a list whose rows fit takes only a pull down from the top, and other swipes go to the enclosing scroll view |
| `ListView` | `clearRefreshControl()` | `works` | Removes pull-to-refresh handler and indicator |
| `ListView` | `setEstimatedItemSize()` | `works` | Sets estimated extent for unmeasured rows; rows shorter than the estimate still fill the viewport; throws `List estimatedItemSize must be a positive, finite number.`, as the JS `List` does, unless the size is finite and above 0 |
| `ListView` | `setAnchorItemId()` | `works` | Keeps scroll position anchored to a specific item ID until the user scrolls; resting fingers on the trackpad without moving keep it |
| `ListView` | `setContentPadding()` | `works` | Applies edge padding around list content |
| `ListView` | `showsVerticalScrollIndicator` | `works` | Toggles vertical scroller |
| `ListView` | `showsHorizontalScrollIndicator` | `works` | Toggles horizontal scroller |
| `ListView` | `applySnapshot()` | `works` | Diffs items, recycles cells, and animates updates; in an animated snapshot a row whose explicit extent goes from 0 to more fades in like an inserted row, and one whose extent goes to 0 fades out like a deleted row |
| `ListView` | `clearDataSource()` | `works` | Clears all items and disconnects cell renderer |
| `ListView` | `setOnScroll()` | `works` | Calls back synchronously with the clip view's origin as `contentOffset` each time it moves, like `scrollViewDidScroll` on iOS: wheel, trackpad, scroller drags, anchored jumps and programmatic scrolls; `undefined` removes the callback |
| `MaskedView` | `constructor` | `works` | Masks child view layer with mask child's alpha channel; text and layout changes inside the mask redraw it once per layout pass |
| `Screen` | `size` | `works` | Reports `NSScreen.frame.size` |
| `Screen` | `displayScale` | `works` | Reports `NSScreen.backingScaleFactor` |
| `Screen` | `brightness` | `no-op by design` | Returns `NaN`; AppKit exposes no public display brightness API |
| `ScrollView` | `constructor` | `works` | Flipped `NSScrollView` with nested scroll chaining; scrollers always overlay the content, as on iOS |
| `ScrollView` | `showsVerticalScrollIndicator` | `works` | Toggles vertical scroller |
| `ScrollView` | `showsHorizontalScrollIndicator` | `works` | Toggles horizontal scroller |
| `ScrollView` | `contentInsetAdjustmentBehavior` | `works` | Applies safe-area insets for `automatic`, `scrollableAxes`, `always`, `never` |
| `ScrollView` | `isNestedScrollingEnabled` | `no-op by design` | Android-only nested scroll flag (same as iOS) |
| `ScrollView` | `panGestureRecognizer` | `Mac equivalent` | The same object on every read, for gesture relations and `isEnabled`, which stops user scrolling with the wheel, the trackpad and the scroller. AppKit scrolls from scroll-wheel events, so it stays `Possible` and never competes with a mouse gesture; attaching it to a view throws |
| `ScrollView` | `setOnScroll()` | `works` | Calls back synchronously with the clip view's origin as `contentOffset` each time it moves, like `scrollViewDidScroll` on iOS, including trackpad overscroll and safe-area inset changes; a top inset reads as a negative offset at rest, as on iOS; `undefined` removes the callback |
| `ScrollViewContent` | `constructor` | `works` | Document view inside `ScrollView`; the scroll range runs from zero to the content's far edge, as on iOS, so content laid out with a margin keeps the space before it reachable and content pulled before zero by a negative margin is cut off |
| `TextInput` | `multiline` | `works` | Single-line or multiline `NSTextView` with `.textField`/`.textArea` accessibility roles; multiline follows the system scroll bar setting |
| `TextInput` | `text` | `works` | Current text string |
| `TextInput` | `selectedTextRange` | `works` | Gets and sets UTF-16 selection range |
| `TextInput` | `markedTextRange` | `works` | Reports active IME marked text range |
| `TextInput` | `placeholder` | `works` | Sets placeholder text and accessibility placeholder |
| `TextInput` | `isFocused` | `works` | Reports first responder state |
| `TextInput` | `setText()` | `works` | Programmatic controlled text update |
| `TextInput` | `setOnBeforeTextChange()` | `works` | Synchronous edit filter callback |
| `TextInput` | `focus()` | `works` | Makes editor first responder |
| `TextInput` | `blur()` | `works` | Resigns first responder |
| `TextInput` | `addOnTextChangedListener()` | `works` | Emits text changes |
| `TextInput` | `addOnSelectionChangedListener()` | `works` | Emits selection and marked-text changes |
| `TextInput` | `addOnLayoutInvalidatedListener()` | `works` | Emits intrinsic content size invalidations. The input also lays its tree out itself before the next frame |
| `View` | `constructor` | `works` | Flipped layer-backed `NSView` |
| `View` | `parent` | `works` | Weak parent view reference |
| `View` | `safeAreaInsets` | `works` | Reports `NSView.safeAreaInsets` |
| `View` | `layoutNodePtr` | `works` | Binds Starlight layout node pointer |
| `View` | `clipsToBounds` | `works` | Controls `CALayer.masksToBounds` |
| `View` | `backgroundColor` | `works` | Reads packed RGBA fill |
| `View` | `setBackgroundColor()` | `works` | Sets and animates solid RGBA background |
| `View` | `opacity` | `works` | Sets and animates `alphaValue` / layer opacity |
| `View` | `setHidden()` | `works` | Toggles `NSView.isHidden` |
| `View` | `borderWidth` | `works` | Sets and animates `CALayer.borderWidth` |
| `View` | `borderColor` | `works` | Reads packed RGBA border color |
| `View` | `setBorderColor()` | `works` | Sets and animates `CALayer.borderColor` |
| `View` | `cornerRadius` | `works` | Sets and animates corner radius (synced to gradient and image content layers) |
| `View` | `maskedCorners` | `works` | Configures per-corner rounding mask |
| `View` | `cornerCurve` | `works` | Supports `circular` and `continuous` corner curves |
| `View` | `setTranslation()` | `works` | Sets and animates 3D translation, with `y` pointing down under any superview. Native views must subclass `FlippedView`: on a plain `NSView`, `y` points up under a superview that isn't flipped, and `animate()` doesn't animate it |
| `View` | `translation` | `works` | Reads current translation |
| `View` | `setScale()` | `works` | Sets and animates 3D scale; a Liquid Glass view keeps its scale after its opacity returns from 0, which iOS fixed in NitroUI 0.5.0. A plain `NSView` that doesn't subclass `FlippedView` scales about its layer's origin (a corner) instead of its center, without animating |
| `View` | `scale` | `works` | Reads current scale |
| `View` | `setRotation()` | `works` | Sets and animates Z rotation in degrees, about the center. An animation that turns or scales a view interpolates as `UIViewPropertyAnimator` does: each `setRotation()` and `setScale()` call in the block runs its own way, so their order shows; a view that turns and scales unevenly in one block jumps when it starts; and a half turn goes the same way round. Rounding decides the last on iOS, and 4 of 720 half turns tried (from ±57° and ±59°) go the other way here. By design, the center differs: it stays on a straight line here. On iOS a view that turns or scales while it moves leaves that line, by far if it shrinks, and a view that already has a translation swings off its place while it only turns. An animation that interrupts another starts from what is shown, with one exception that iOS has too: if an uneven scale is still running and the new block changes the transform in several calls, one of them a turn, the view jumps first. If something other than that animation resizes the view while it runs, the center is off until it ends. Stopping an animation in place while it turns and scales the view unevenly drops the skew it has at that moment. With a negative scale, iOS works scale and rotation out of the matrix again on each call and can lose the mirroring; macOS keeps both as set. A plain `NSView` that doesn't subclass `FlippedView` turns about its layer's origin (a corner), counterclockwise under a superview that isn't flipped, without animating |
| `View` | `rotation` | `works` | Reads current rotation in degrees |
| `View` | `getFrame()` | `works` | Returns view frame in parent coordinates |
| `View` | `getFrameInWindow()` | `works` | Returns the frame in window coordinates, with the transforms of the view and all its ancestors, the window's root view included |
| `View` | `setFrame()` | `works` | Applies and animates frame bounds and position |
| `View` | `appendChild()` | `works` | Appends child subview |
| `View` | `insertBefore()` | `works` | Inserts child subview before sibling |
| `View` | `removeChild()` | `works` | Removes child subview |
| `View` | `afterUpdate()` | `works` | Commit hook after prop updates |
| `View` | `setGestureRecognizers()` | `works` | Attaches recognizers and exposes tappable views as `.button` AX elements with keyboard focus |
| `View` | `isUserInteractionEnabled` | `works` | Controls hit testing and accessibility interactivity |
| `View` | `animate()` | `works` | Starts curve `HybridAnimator` recording layer changes |
| `View` | `animateSpring()` | `works` | Starts spring `HybridAnimator` recording layer changes, with the frequency `UIViewPropertyAnimator` chooses for the duration and damping ratio; ratios below 0.002 count as 0.002 |
| `ViewController` | `constructor` | `works` | `CustomViewController` (`NSViewController`) |
| `ViewController` | `view` | `works` | Root `HybridView` |
| `ViewController` | `keyboardInset` | `no-op by design` | Always returns `0`; macOS uses a hardware keyboard |
| `ViewController` | `addOnKeyboardInsetChangedListener()` | `no-op by design` | Returns removable subscription without emitting; macOS has no docked software keyboard |
| `ViewController` | `addOnSafeAreaInsetsChangedListener()` | `works` | Emits `safeAreaInsets` changes |
| `ViewController` | `addOnSizeChangedListener()` | `works` | Emits root view size changes |
| `ViewController` | `present()` | `works` | Presents modal child controller with optional fade animation |
| `ViewController` | `dismiss()` | `works` | Dismisses presented controller with completion callback |
| `ViewController` | `addOnKeyPressedListener()` | `works` | Handles key + modifier shortcuts in visible controllers, innermost first, including modal sheets; special keys use the iOS `UIKeyInput*` names. While a text input has focus, only shortcuts with Command or Control reach it |
| `ViewSizeObserver` | `static subscribe()` | `works` | Calls back with the view's size each time a layout pass changes it, from inside the pass |
| `Window` | `constructor` | `works` | Creates a `NitroWindow` (`NSWindow`) |
| `Window` | `screen` | `works` | Returns the window's `HybridScreen` |
| `Window` | `makeKeyAndVisible()` | `works` | Calls `makeKeyAndOrderFront(nil)` |
| `Window` | `showSplashScreen()` | `Mac equivalent` | Overlays a macOS `.storyboardc`, `.nib`, or bundled image resource over the window; throws if missing |
| `Window` | `hideSplashScreen()` | `Mac equivalent` | Lays out committed views and removes the splash overlay |
| `Window` | `addOnClosedListener()` | `works` | Calls back once when the window is gone for good, such as when a reload replaces it. A main window the user closes stays, and the Dock icon opens it again |
| `WindowScene` | `windows` | `works` | Returns the scene's open windows |
| `WindowScene` | `initialURLs` | `works` | The URLs and universal links the app was opened with, before the scene existed |
| `WindowScene` | `addOnOpenURLListener()` | `works` | Calls back for each URL or universal link the running app is asked to open |
| `WindowScene` | `activationState` | `Mac equivalent` | `foregroundActive` while the app is frontmost, `foregroundInactive` while another app is, `background` while the app is hidden or every window is minimized or closed, `unattached` once a reload replaced the scene |
| `WindowScene` | `addOnActivationStateChangedListener()` | `works` | Calls back on each change; returning from `background` passes through `foregroundInactive`, as on iOS |

## nitro-ui-swiftui

Linked into the widget extension only.

| Spec | Member | Status | Notes |
| --- | --- | --- | --- |
| `SwiftUITree` | `constructor` | `works` | Upstream's SwiftUI views, with `NSColor` behind the semantic colors |
| `SwiftUITree` | `nodes` | `works` | The tree's nodes |
| `SwiftUITree` | `root` | `works` | Index of the root node |

## nitro-ui-widgets

| Spec | Member | Status | Notes |
| --- | --- | --- | --- |
| `WidgetProvider` | `constructor` | `works` | Serves timelines and placeholders to WidgetKit in the extension that `build` puts into the app |
| `WidgetProvider` | `kind` | `works` | The kind declared to WidgetKit at build time |
| `Widgets` | `static reloadTimelines()` | `works` | `WidgetCenter.reloadTimelines(ofKind:)` |
| `Widgets` | `static reloadAllTimelines()` | `works` | `WidgetCenter.reloadAllTimelines()` |
| `Widgets` | `static saveTimeline()` | `works` | Keeps the last timeline in the extension's caches |
| `Widgets` | `static getSavedTimeline()` | `works` | Reads the timeline `saveTimeline` kept |
| `Widgets` | `static getAppGroup()` | `works` | `appGroup` from `macos/config.json` in builds signed with `--sign`, otherwise `undefined` |
| `Widgets` | `static setData()` | `Mac equivalent` | Stores the JSON in the App Group, or without one in the app's Application Support directory, which the widget's sandbox may read |
| `Widgets` | `static getData()` | `Mac equivalent` | Reads what `setData` stored, in the app and in its widgets |
| `Widgets` | `static removeData()` | `Mac equivalent` | Removes what `setData` stored |
| `Widgets` | `static getPlacedWidgets()` | `works` | `WidgetCenter.getCurrentConfigurations` |
