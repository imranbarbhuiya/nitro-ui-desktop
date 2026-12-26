# Desktop API parity

`isDesktopSupported()` identifies a desktop target. On Windows the package links, but the native APIs and controls below are still stubs. Use `isMacOS()` before calling them or rendering controls.

The tables use the class and member names in [the Nitrogen specs](src/specs). Each status applies to every member in its row. `works` means the platform implements the member. A `stub` throws when called or constructed. A JavaScript platform guard can reject the call first.

## App and system

`DesktopApp` exposes `addOn…Listener()` as `on…()`. For example, `onOpenFiles()` subscribes to file opens. On macOS the file, URL and quit handlers need a host that adopts `NitroDesktopHostDelegate`.

| Spec | Members | macOS | Windows |
| --- | --- | --- | --- |
| `NativeDesktopApp` | `static setDockBadge()`, `static getDockBadge()` | works | stub |
| `NativeDesktopApp` | `static bounceDock()`, `static cancelBounceDock()` | works | stub |
| `NativeDesktopApp` | `static hide()`, `static show()`, `static activate()` | works | stub |
| `NativeDesktopApp` | `static getActivationPolicy()`, `static setActivationPolicy()` | works | stub |
| `NativeDesktopApp` | `static quit()`, `static setShouldQuitHandler()` | works | stub |
| `NativeDesktopApp` | `static getLaunchAtLoginStatus()`, `static setLaunchAtLogin()` | works | stub |
| `NativeDesktopApp` | `static requestSingleInstanceLock()`, `static releaseSingleInstanceLock()` | works | stub |
| `NativeDesktopApp` | `static addOnSecondInstanceListener()` | works | stub |
| `NativeDesktopApp` | `static addOnOpenFilesListener()`, `static addOnOpenUrlListener()` | works | stub |
| `NativeDesktopApp` | `static addRecentDocument()`, `static clearRecentDocuments()` | works | stub |
| `NativeDesktopApp` | `static getPath()`, `static getLocale()`, `static getPreferredLanguages()` | works | stub |
| `NativeDesktopApp` | `static isReducedMotionEnabled()`, `static getAccentColor()` | works | stub |
| `NativeDesktopApp` | `static getScreens()`, `static addOnScreensChangedListener()` | works | stub |
| `NativeDesktopApp` | `static addOnPowerEventListener()` | works | stub |

## Shell, clipboard and shortcuts

`DesktopShell.openUrl()` rejects file URLs. Use `openPath()` for files and folders. `getDesktopClipboard()` returns the shared clipboard. On macOS, only a named, non-system pasteboard can be released. The public shortcut methods are `DesktopShortcuts.register()` and `unregister()`.

| Spec | Members | macOS | Windows |
| --- | --- | --- | --- |
| `NativeDesktopShell` | `static openUrl()`, `static openPath()` | works | stub |
| `NativeDesktopShell` | `static revealInFileManager()`, `static moveToTrash()` | works | stub |
| `NativeDesktopClipboard` | `constructor`, `changeCount`, `clear()`, `release()` | works | stub |
| `NativeDesktopClipboard` | `getText()`, `setText()`, `getHtml()`, `setHtml()` | works | stub |
| `NativeDesktopClipboard` | `getImage()`, `setImage()`, `getFiles()`, `setFiles()` | works | stub |
| `NativeDesktopShortcuts` | `static registerShortcut()`, `static unregisterShortcut()` | works | stub |
| `NativeDesktopShortcuts` | `static unregisterAll()`, `static isRegistered()` | works | stub |

## Windows

`createDesktopWindow()` returns a `DesktopWindow`. Its event methods use the same `on…()` convention as `DesktopApp`. `DesktopWindowManager` exposes the static methods except for `addWindowDragRegion()`, which is a separate export and also works on the main window.

| Spec | Members | macOS | Windows |
| --- | --- | --- | --- |
| `NativeDesktopWindow` | `constructor`, `id`, `title` | works | stub |
| `NativeDesktopWindow` | `isVisible`, `isFocused`, `isFullscreen`, `isMinimized` | works | stub |
| `NativeDesktopWindow` | `alwaysOnTop`, `resizable`, `closable`, `minimizable` | works | stub |
| `NativeDesktopWindow` | `vibrancy`, `titleBarStyle` | works | stub |
| `NativeDesktopWindow` | `getFrame()`, `setFrame()`, `setSize()`, `setPosition()` | works | stub |
| `NativeDesktopWindow` | `setMinSize()`, `setMaxSize()` | works | stub |
| `NativeDesktopWindow` | `show()`, `hide()`, `focus()`, `minimize()`, `setFullscreen()` | works | stub |
| `NativeDesktopWindow` | `close()`, `destroy()`, `setShouldCloseHandler()` | works | stub |
| `NativeDesktopWindow` | `addDragRegion()`, `static addWindowDragRegion()` | works | stub |
| `NativeDesktopWindow` | `addOnFocusListener()`, `addOnBlurListener()` | works | stub |
| `NativeDesktopWindow` | `addOnMoveListener()`, `addOnResizeListener()` | works | stub |
| `NativeDesktopWindow` | `addOnCloseListener()`, `addOnFullscreenChangeListener()` | works | stub |
| `NativeDesktopWindow` | `static setLastWindowClosePolicy()`, `static getLastWindowClosePolicy()` | works | stub |
| `NativeDesktopWindow` | `static getOpenWindowCount()`, `static getLiveNativeWindowCount()` | works | stub |

## Menus and tray

`DesktopMenu` handles the application, context and Dock menus. `DesktopTray.setOnClick()` receives left and right clicks on the menu bar item. `setIconFromSymbol()` takes an SF Symbol name.

| Spec | Members | macOS | Windows |
| --- | --- | --- | --- |
| `NativeDesktopMenu` | `static setApplicationMenu()`, `static resetApplicationMenu()`, `static updateMenuItem()` | works | stub |
| `NativeDesktopMenu` | `static showContextMenu()` | works | stub |
| `NativeDesktopMenu` | `static setDockMenu()`, `static clearDockMenu()` | works | stub |
| `NativeDesktopTray` | `constructor`, `isRemoved`, `remove()` | works | stub |
| `NativeDesktopTray` | `title`, `tooltip` | works | stub |
| `NativeDesktopTray` | `setIconFromFile()`, `setIconFromImage()`, `setIconFromSymbol()` | works | stub |
| `NativeDesktopTray` | `setMenu()`, `clearMenu()`, `setOnClickListener()` | works | stub |

## Dialogs and notifications

`DesktopDialog` can present a sheet on the window containing a supplied view. On macOS `DesktopNotifications.show()` requires an app bundle with an identifier and permission to send notifications. Use `onClick()` to handle responses.

| Spec | Members | macOS | Windows |
| --- | --- | --- | --- |
| `NativeDesktopDialog` | `static showOpenDialog()`, `static showSaveDialog()`, `static showMessageBox()` | works | stub |
| `NativeDesktopNotifications` | `static getPermissionStatus()`, `static requestPermission()` | works | stub |
| `NativeDesktopNotifications` | `static show()`, `static cancel()`, `static addOnClickListener()` | works | stub |

## View interactions

`attachDesktopInteraction()` and `useDesktopInteraction()` apply `DesktopInteractionOptions` to a view. Pass callbacks as options, such as `onKeyDown` for `setOnKeyDown()`.

| Spec | Members | macOS | Windows |
| --- | --- | --- | --- |
| `NativeDesktopViewAttachment` | `constructor`, `detach()` | works | stub |
| `NativeDesktopViewAttachment` | `cursor`, `tooltip`, `setOnHoverChange()`, `setOnPointerMove()` | works | stub |
| `NativeDesktopViewAttachment` | `setOnSecondaryClick()`, `setOnMiddleClick()` | works | stub |
| `NativeDesktopViewAttachment` | `focusable`, `showsFocusRing`, `isFocused`, `focus()`, `blur()` | works | stub |
| `NativeDesktopViewAttachment` | `setOnFocusChange()`, `setOnKeyDown()`, `setOnKeyUp()` | works | stub |
| `NativeDesktopViewAttachment` | `acceptsDrop`, `setOnDragHoverChange()`, `setOnDrop()` | works | stub |
| `NativeDesktopViewAttachment` | `setDragSource()`, `setOnDragStart()`, `setOnDragEnd()` | works | stub |

## Native controls

These AppKit controls are separate from the Windows desktop API work. Their component names omit `NativeDesktop`, except for `NativeDesktopToolbar`, exported as `WindowToolbar`. The glass button variant falls back to a push button before macOS 26. `ColorWell.supportsAlpha` takes effect on macOS 14 and later.

| Spec | Members | macOS | Windows |
| --- | --- | --- | --- |
| `NativeDesktopButton` | `constructor`, `title`, `symbolName`, `variant`, `role`, `pressed`, `disabled`, `controlSize`, `tintColor`, `tooltip`, `accessibilityLabel`, `setOnPress()`, `setOnPressedChange()` | works | stub |
| `NativeDesktopCheckbox` | `constructor`, `label`, `checked`, `mixed`, `disabled`, `controlSize`, `tintColor`, `tooltip`, `accessibilityLabel`, `setOnChange()` | works | stub |
| `NativeDesktopColorWell` | `constructor`, `color`, `supportsAlpha`, `wellStyle`, `disabled`, `controlSize`, `tooltip`, `accessibilityLabel`, `setOnColorChange()` | works | stub |
| `NativeDesktopComboBox` | `constructor`, `items`, `value`, `placeholder`, `completes`, `editable`, `disabled`, `controlSize`, `tooltip`, `accessibilityLabel`, `setOnValueChange()`, `setOnSubmit()` | works | stub |
| `NativeDesktopDatePicker` | `constructor`, `timestampMs`, `minTimestampMs`, `maxTimestampMs`, `mode`, `pickerStyle`, `disabled`, `controlSize`, `tintColor`, `tooltip`, `accessibilityLabel`, `setOnValueChange()` | works | stub |
| `NativeDesktopPopUpButton` | `constructor`, `options`, `selectedId`, `placeholder`, `pullsDown`, `disabled`, `controlSize`, `tintColor`, `tooltip`, `accessibilityLabel`, `setOnSelect()` | works | stub |
| `NativeDesktopProgressIndicator` | `constructor`, `variant`, `indeterminate`, `value`, `min`, `max`, `controlSize`, `tooltip`, `accessibilityLabel` | works | stub |
| `NativeDesktopRadioGroup` | `constructor`, `options`, `selectedId`, `orientation`, `spacing`, `disabled`, `controlSize`, `tintColor`, `tooltip`, `accessibilityLabel`, `setOnSelect()` | works | stub |
| `NativeDesktopSearchField` | `constructor`, `value`, `placeholder`, `sendsWholeSearchString`, `disabled`, `controlSize`, `tooltip`, `accessibilityLabel`, `setOnValueChange()`, `setOnSubmit()`, `setOnCancel()`, `focus()` | works | stub |
| `NativeDesktopSegmentedControl` | `constructor`, `segments`, `selectedIndex`, `selectedIndices`, `trackingMode`, `disabled`, `controlSize`, `tintColor`, `tooltip`, `accessibilityLabel`, `setOnSelect()`, `setOnSelectedIndicesChange()` | works | stub |
| `NativeDesktopSlider` | `constructor`, `value`, `min`, `max`, `tickMarks`, `allowsTickMarkValuesOnly`, `continuous`, `disabled`, `controlSize`, `tintColor`, `tooltip`, `accessibilityLabel`, `setOnValueChange()` | works | stub |
| `NativeDesktopSourceList` | `constructor`, `items`, `selectedId`, `expandedIds`, `reorderable`, `contextMenuItems`, `disabled`, `controlSize`, `tintColor`, `tooltip`, `accessibilityLabel`, `setOnSelect()`, `setOnToggleExpand()`, `setOnReorder()`, `setOnContextMenuAction()` | works | stub |
| `NativeDesktopStepper` | `constructor`, `value`, `min`, `max`, `step`, `wraps`, `autorepeat`, `disabled`, `controlSize`, `tooltip`, `accessibilityLabel`, `setOnValueChange()` | works | stub |
| `NativeDesktopSwitch` | `constructor`, `value`, `disabled`, `controlSize`, `tooltip`, `accessibilityLabel`, `setOnValueChange()` | works | stub |
| `NativeDesktopToolbar` | `constructor`, `title`, `subtitle`, `toolbarStyle`, `displayMode`, `showsBaselineSeparator`, `items`, `setOnItemPress()`, `setOnSegmentSelect()`, `setOnSearchChange()`, `setOnSearchSubmit()`, `setOnMenuSelect()`, `setOnSidebarToggle()` | works | stub |
