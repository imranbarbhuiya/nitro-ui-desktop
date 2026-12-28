# Desktop API parity

`isDesktopSupported()` returns `true` on macOS and Windows. Both support app and system calls, the shell, the system clipboard, global shortcuts, multiple windows, menus, tray icons, dialogs, local notifications and view interactions, with the exceptions below. Use `isMacOS()` for macOS-only calls and AppKit controls.

The tables use the class and member names in [the Nitrogen specs](src/specs). Each status applies to every member in its row. `works` means the platform implements the member. `Windows equivalent` uses the corresponding Windows feature, and `partial` has the limits described below. An `unsupported` member or a generated `stub` throws when called or constructed. A JavaScript platform guard can reject the call first.

## App and system

`DesktopApp` exposes `addOn…Listener()` as `on…()`. For example, `onOpenFiles()` subscribes to file opens. On macOS the file, URL and quit handlers need a host that adopts `NitroDesktopHostDelegate`.

On Windows the Dock badge and bounce methods set a taskbar overlay and flash the taskbar button. Recent documents use the app's Jump List. Only macOS supports activation policy. See [App and system](https://github.com/imranbarbhuiya/nitro-ui-desktop/blob/main/packages/nitro-ui-macos/docs/desktop-apis/app.md) for platform differences.

| Spec | Members | macOS | Windows |
| --- | --- | --- | --- |
| `NativeDesktopApp` | `static setDockBadge()`, `static getDockBadge()` | works | Windows equivalent |
| `NativeDesktopApp` | `static bounceDock()`, `static cancelBounceDock()` | works | Windows equivalent |
| `NativeDesktopApp` | `static hide()`, `static show()`, `static activate()` | works | Windows equivalent |
| `NativeDesktopApp` | `static getActivationPolicy()`, `static setActivationPolicy()` | works | unsupported |
| `NativeDesktopApp` | `static quit()`, `static setShouldQuitHandler()` | works | works |
| `NativeDesktopApp` | `static getLaunchAtLoginStatus()`, `static setLaunchAtLogin()` | works | Windows equivalent |
| `NativeDesktopApp` | `static requestSingleInstanceLock()`, `static releaseSingleInstanceLock()` | works | works |
| `NativeDesktopApp` | `static addOnSecondInstanceListener()` | works | works |
| `NativeDesktopApp` | `static addOnOpenFilesListener()`, `static addOnOpenUrlListener()` | works | Windows equivalent |
| `NativeDesktopApp` | `static addRecentDocument()`, `static clearRecentDocuments()` | works | Windows equivalent |
| `NativeDesktopApp` | `static getPath()`, `static getLocale()`, `static getPreferredLanguages()` | works | Windows equivalent |
| `NativeDesktopApp` | `static isReducedMotionEnabled()`, `static getAccentColor()` | works | works |
| `NativeDesktopApp` | `static getScreens()`, `static addOnScreensChangedListener()` | works | Windows equivalent |
| `NativeDesktopApp` | `static addOnPowerEventListener()` | works | Windows equivalent |

## Shell, clipboard and shortcuts

`DesktopShell.openUrl()` rejects file URLs. Use `openPath()` for files and folders. Windows requires an absolute local path and only recycles items on fixed drives. An elevated app opens only `http:`, `https:` and `mailto:` URLs through Explorer.

`getDesktopClipboard()` returns the shared clipboard. Only macOS supports named pasteboards, and only a non-system pasteboard can be released. `DesktopShortcuts.register()` and `unregister()` use system hotkeys. `CmdOrCtrl` selects Command on macOS and Ctrl on Windows.

| Spec | Members | macOS | Windows |
| --- | --- | --- | --- |
| `NativeDesktopShell` | `static openUrl()`, `static openPath()` | works | Windows equivalent |
| `NativeDesktopShell` | `static revealInFileManager()` | works | Windows equivalent |
| `NativeDesktopShell` | `static moveToTrash()` | works | partial |
| `NativeDesktopClipboard` | `constructor` | works | partial |
| `NativeDesktopClipboard` | `changeCount`, `clear()` | works | works |
| `NativeDesktopClipboard` | `release()` | works | unsupported |
| `NativeDesktopClipboard` | `getText()`, `setText()`, `getHtml()`, `setHtml()` | works | works |
| `NativeDesktopClipboard` | `getImage()`, `setImage()`, `getFiles()`, `setFiles()` | works | Windows equivalent |
| `NativeDesktopShortcuts` | `static registerShortcut()`, `static unregisterShortcut()` | works | Windows equivalent |
| `NativeDesktopShortcuts` | `static unregisterAll()`, `static isRegistered()` | works | works |

## Windows

`createDesktopWindow()` returns a `DesktopWindow`. Its event methods use the same `on…()` convention as `DesktopApp`. `DesktopWindowManager` exposes the static methods except for `addWindowDragRegion()`, which is a separate export and also works on the main window.

On Windows the last window closes the app by default. The supported materials are `none` and `window` (Mica). The `transparent` title bar requires macOS. Custom drag regions use the left mouse button on Windows. See [Windows](https://github.com/imranbarbhuiya/nitro-ui-desktop/blob/main/packages/nitro-ui-macos/docs/desktop-apis/windows.md) for sizing and close behavior.

| Spec | Members | macOS | Windows |
| --- | --- | --- | --- |
| `NativeDesktopWindow` | `constructor`, `id`, `title` | works | works |
| `NativeDesktopWindow` | `isVisible`, `isFocused`, `isFullscreen`, `isMinimized` | works | works |
| `NativeDesktopWindow` | `alwaysOnTop`, `resizable`, `closable`, `minimizable` | works | works |
| `NativeDesktopWindow` | `vibrancy`, `titleBarStyle` | works | partial |
| `NativeDesktopWindow` | `getFrame()`, `setFrame()`, `setSize()`, `setPosition()` | works | works |
| `NativeDesktopWindow` | `setMinSize()`, `setMaxSize()` | works | works |
| `NativeDesktopWindow` | `show()`, `hide()`, `focus()`, `minimize()`, `setFullscreen()` | works | works |
| `NativeDesktopWindow` | `close()`, `destroy()`, `setShouldCloseHandler()` | works | works |
| `NativeDesktopWindow` | `addDragRegion()`, `static addWindowDragRegion()` | works | works |
| `NativeDesktopWindow` | `addOnFocusListener()`, `addOnBlurListener()` | works | works |
| `NativeDesktopWindow` | `addOnMoveListener()`, `addOnResizeListener()` | works | works |
| `NativeDesktopWindow` | `addOnCloseListener()`, `addOnFullscreenChangeListener()` | works | works |
| `NativeDesktopWindow` | `static setLastWindowClosePolicy()`, `static getLastWindowClosePolicy()` | works | Windows equivalent |
| `NativeDesktopWindow` | `static getOpenWindowCount()`, `static getLiveNativeWindowCount()` | works | works |

## Menus and tray

Windows shows the [application menu](https://github.com/imranbarbhuiya/nitro-ui-desktop/blob/main/packages/nitro-ui-macos/docs/desktop-apis/menus.md) in each window. Context menus open asynchronously. The Dock menu and the `about`, `hideOthers` and `unhide` roles require macOS.

Windows [tray icons](https://github.com/imranbarbhuiya/nitro-ui-desktop/blob/main/packages/nitro-ui-macos/docs/desktop-apis/tray.md) use the notification area. Use a tooltip of up to 127 UTF-16 code units. Nonempty titles, SF Symbols and template tinting require macOS. Windows loads icon files only from the app's folder or its temporary image folder.

| Spec | Members | macOS | Windows |
| --- | --- | --- | --- |
| `NativeDesktopMenu` | `static setApplicationMenu()`, `static resetApplicationMenu()`, `static updateMenuItem()` | works | Windows equivalent |
| `NativeDesktopMenu` | `static showContextMenu()` | works | Windows equivalent |
| `NativeDesktopMenu` | `static setDockMenu()`, `static clearDockMenu()` | works | unsupported |
| `NativeDesktopTray` | `constructor` | works | partial |
| `NativeDesktopTray` | `isRemoved`, `remove()` | works | works |
| `NativeDesktopTray` | `title`, `tooltip` | works | partial |
| `NativeDesktopTray` | `setIconFromFile()`, `setIconFromImage()` | works | partial |
| `NativeDesktopTray` | `setIconFromSymbol()` | works | unsupported |
| `NativeDesktopTray` | `setMenu()`, `clearMenu()`, `setOnClickListener()` | works | Windows equivalent |

## Dialogs and notifications

[Dialogs](https://github.com/imranbarbhuiya/nitro-ui-desktop/blob/main/packages/nitro-ui-macos/docs/desktop-apis/dialogs.md) use sheets on macOS and owned modal windows on Windows when given a parent. Windows opens one dialog at a time. Choose either files or folders in each open dialog.

[Local notifications](https://github.com/imranbarbhuiya/nitro-ui-desktop/blob/main/packages/nitro-ui-macos/docs/desktop-apis/notifications.md) require a bundle identifier and permission on macOS. Windows reads the system setting without prompting, supports up to five actions and requires a non-elevated app.

| Spec | Members | macOS | Windows |
| --- | --- | --- | --- |
| `NativeDesktopDialog` | `static showOpenDialog()`, `static showSaveDialog()`, `static showMessageBox()` | works | Windows equivalent |
| `NativeDesktopNotifications` | `static getPermissionStatus()`, `static requestPermission()` | works | Windows equivalent |
| `NativeDesktopNotifications` | `static show()`, `static cancel()`, `static addOnClickListener()` | works | Windows equivalent |

## View interactions

[`attachDesktopInteraction()` and `useDesktopInteraction()`](https://github.com/imranbarbhuiya/nitro-ui-desktop/blob/main/packages/nitro-ui-macos/docs/desktop-apis/interactions.md) apply `DesktopInteractionOptions` to a view. On Windows a new attachment replaces the previous one on that view.

Windows uses a hand for `'grab'` and a four-way arrow for `'grabbing'`. Setting `'copy'` throws, but Windows still offers drags as copies. Use absolute local paths for outgoing files and folders. Ctrl+left-click remains a primary click. The focus ring uses WinUI's system visuals and key codes are Windows scan codes.

| Spec | Members | macOS | Windows |
| --- | --- | --- | --- |
| `NativeDesktopViewAttachment` | `constructor`, `detach()` | works | Windows equivalent |
| `NativeDesktopViewAttachment` | `cursor` | works | partial |
| `NativeDesktopViewAttachment` | `tooltip`, `setOnHoverChange()`, `setOnPointerMove()` | works | works |
| `NativeDesktopViewAttachment` | `setOnSecondaryClick()`, `setOnMiddleClick()` | works | Windows equivalent |
| `NativeDesktopViewAttachment` | `focusable`, `showsFocusRing`, `isFocused`, `focus()`, `blur()` | works | Windows equivalent |
| `NativeDesktopViewAttachment` | `setOnFocusChange()`, `setOnKeyDown()`, `setOnKeyUp()` | works | Windows equivalent |
| `NativeDesktopViewAttachment` | `acceptsDrop`, `setOnDragHoverChange()`, `setOnDrop()` | works | Windows equivalent |
| `NativeDesktopViewAttachment` | `setDragSource()`, `setOnDragStart()`, `setOnDragEnd()` | works | Windows equivalent |

## Native controls

AppKit controls on macOS and WinUI 3 controls on Windows. Their component names omit `NativeDesktop`, except for `NativeDesktopToolbar`, exported as `WindowToolbar`. The glass button variant falls back to a push button before macOS 26 and on Windows. The [guides](https://github.com/imranbarbhuiya/nitro-ui-desktop/blob/main/packages/nitro-ui-macos/docs/controls/index.md#on-windows) describe what looks or works differently on Windows. `ColorWell.supportsAlpha` takes effect on macOS 14 and later. On Windows, `Switch` has the same size for every `controlSize`.

| Spec | Members | macOS | Windows |
| --- | --- | --- | --- |
| `NativeDesktopButton` | `constructor`, `title`, `symbolName`, `variant`, `role`, `pressed`, `disabled`, `controlSize`, `tintColor`, `tooltip`, `accessibilityLabel`, `setOnPress()`, `setOnPressedChange()` | works | works |
| `NativeDesktopCheckbox` | `constructor`, `label`, `checked`, `mixed`, `disabled`, `controlSize`, `tintColor`, `tooltip`, `accessibilityLabel`, `setOnChange()` | works | works |
| `NativeDesktopColorWell` | `constructor`, `color`, `supportsAlpha`, `disabled`, `controlSize`, `tooltip`, `accessibilityLabel`, `setOnColorChange()` | works | works |
| `NativeDesktopColorWell` | `wellStyle` | works | Windows equivalent |
| `NativeDesktopComboBox` | `constructor`, `items`, `value`, `placeholder`, `completes`, `editable`, `disabled`, `controlSize`, `tooltip`, `accessibilityLabel`, `setOnValueChange()`, `setOnSubmit()` | works | works |
| `NativeDesktopDatePicker` | `constructor`, `timestampMs`, `minTimestampMs`, `maxTimestampMs`, `mode`, `pickerStyle`, `disabled`, `controlSize`, `tintColor`, `tooltip`, `accessibilityLabel`, `setOnValueChange()` | works | works |
| `NativeDesktopPopUpButton` | `constructor`, `options`, `selectedId`, `placeholder`, `pullsDown`, `disabled`, `controlSize`, `tintColor`, `tooltip`, `accessibilityLabel`, `setOnSelect()` | works | works |
| `NativeDesktopProgressIndicator` | `constructor`, `variant`, `indeterminate`, `value`, `min`, `max`, `controlSize`, `tooltip`, `accessibilityLabel` | works | works |
| `NativeDesktopRadioGroup` | `constructor`, `options`, `selectedId`, `orientation`, `spacing`, `disabled`, `controlSize`, `tintColor`, `tooltip`, `accessibilityLabel`, `setOnSelect()` | works | works |
| `NativeDesktopSearchField` | `constructor`, `value`, `placeholder`, `sendsWholeSearchString`, `disabled`, `controlSize`, `tooltip`, `accessibilityLabel`, `setOnValueChange()`, `setOnSubmit()`, `setOnCancel()`, `focus()` | works | works |
| `NativeDesktopSegmentedControl` | `constructor`, `segments`, `selectedIndex`, `selectedIndices`, `trackingMode`, `disabled`, `controlSize`, `tintColor`, `tooltip`, `accessibilityLabel`, `setOnSelect()`, `setOnSelectedIndicesChange()` | works | works |
| `NativeDesktopSlider` | `constructor`, `value`, `min`, `max`, `tickMarks`, `allowsTickMarkValuesOnly`, `continuous`, `disabled`, `controlSize`, `tintColor`, `tooltip`, `accessibilityLabel`, `setOnValueChange()` | works | works |
| `NativeDesktopSourceList` | `constructor`, `items`, `selectedId`, `expandedIds`, `reorderable`, `contextMenuItems`, `disabled`, `controlSize`, `tintColor`, `tooltip`, `accessibilityLabel`, `setOnSelect()`, `setOnToggleExpand()`, `setOnReorder()`, `setOnContextMenuAction()` | works | works |
| `NativeDesktopStepper` | `constructor`, `value`, `min`, `max`, `step`, `wraps`, `autorepeat`, `disabled`, `controlSize`, `tooltip`, `accessibilityLabel`, `setOnValueChange()` | works | works |
| `NativeDesktopSwitch` | `constructor`, `value`, `disabled`, `tooltip`, `accessibilityLabel`, `setOnValueChange()` | works | works |
| `NativeDesktopSwitch` | `controlSize` | works | partial |
| `NativeDesktopToolbar` | `constructor`, `title`, `displayMode`, `showsBaselineSeparator`, `setOnItemPress()`, `setOnSegmentSelect()`, `setOnSearchChange()`, `setOnSearchSubmit()`, `setOnMenuSelect()`, `setOnSidebarToggle()` | works | works |
| `NativeDesktopToolbar` | `subtitle`, `toolbarStyle`, `items` | works | Windows equivalent |
