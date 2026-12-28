/**
 * Implementation classes nitro-ui-windows provides, by C++ library. The stub generator writes a throwing class for every
 * other implementation the generated bindings reference.
 *
 * NitroUICore: the classes in native/nitro-ui-core, plus upstream's portable C++ URL classes (Sources/NitroUIURL).
 * The renderer and the libraries the default template uses (navigation tabs, glass, links) have WinUI 3
 * implementations in native/<directory>. PARITY.md lists what each one covers.
 */
export const WINDOWS_IMPLEMENTATIONS: Readonly<Record<string, readonly string[]>> = {
  NitroUICore: [
    'HybridAnimationFrameScheduler',
    'HybridApplicationLifecycle',
    'HybridLogger',
    'HybridNativeURL',
    'HybridNativeURLSearchParams',
    'HybridPerformance',
    'HybridPlatform',
    'HybridTimers',
  ],
  NitroUIRenderer: [
    'HybridAnimator',
    'HybridAppearance',
    'HybridApplication',
    'HybridFonts',
    'HybridImage',
    'HybridImageFactory',
    'HybridImageLoader',
    'HybridImageView',
    'HybridKeyboard',
    'HybridLabel',
    'HybridListView',
    'HybridLongPressGestureRecognizer',
    'HybridMaskedView',
    'HybridPanGestureRecognizer',
    'HybridScrollView',
    'HybridScrollViewContent',
    'HybridTapGestureRecognizer',
    'HybridViewController',
    'HybridViewSizeObserver',
    'HybridWindow',
  ],
  NitroUINavigation: ['HybridNavigationScreen', 'HybridNavigationSharedElement', 'HybridNavigationSplit', 'HybridNavigationStack', 'HybridNavigationTabs'],
  NitroGlass: ['HybridLiquidGlass', 'HybridNativeLiquidGlassContainerView', 'HybridNativeLiquidGlassView'],
  NitroLinks: ['HybridLinking'],
  NitroDesktop: [
    'HybridDesktopApp', 'HybridDesktopClipboard', 'HybridDesktopDialog', 'HybridDesktopMenu', 'HybridDesktopNotifications',
    'HybridDesktopShell', 'HybridDesktopShortcuts', 'HybridDesktopTray', 'HybridDesktopViewAttachment', 'HybridDesktopWindow',
    'HybridDesktopButton', 'HybridDesktopCheckbox', 'HybridDesktopColorWell', 'HybridDesktopComboBox', 'HybridDesktopDatePicker',
    'HybridDesktopPopUpButton', 'HybridDesktopProgressIndicator', 'HybridDesktopRadioGroup', 'HybridDesktopSearchField',
    'HybridDesktopSegmentedControl', 'HybridDesktopSlider', 'HybridDesktopSourceList', 'HybridDesktopStepper', 'HybridDesktopSwitch', 'HybridDesktopToolbar',
  ],
  NitroUISwiftUI: ['HybridSwiftUITree'],
  NitroWidgets: ['HybridWidgetProvider', 'HybridWidgets'],
  NitroUINetworking: ['HybridFetchCancellation', 'HybridNetworking', 'HybridResponse', 'HybridWebSocket'],
  // Debug builds only (see DEBUG_MODULES).
  NitroUIDev: ['HybridDevBundles', 'HybridDevErrors', 'HybridDevLoadingView', 'HybridDevMenu', 'HybridDevToast'],
}

/** The headers of the classes above that live in this package's native/ directory, by library. */
export const NATIVE_IMPLEMENTATION_DIRECTORIES: Readonly<Record<string, string>> = {
  NitroUICore: 'nitro-ui-core/include/NitroUICore',
  NitroUIRenderer: 'nitro-ui-renderer/include/NitroUIRenderer',
  NitroUINavigation: 'nitro-ui-navigation/include/NitroUINavigation',
  NitroGlass: 'nitro-ui-glass/include/NitroGlass',
  NitroLinks: 'nitro-links/include/NitroLinks',
  NitroDesktop: 'nitro-desktop/include/NitroDesktop',
  NitroUISwiftUI: 'nitro-ui-swiftui/include/NitroUISwiftUI',
  NitroWidgets: 'nitro-ui-widgets/include/NitroWidgets',
  NitroUINetworking: 'nitro-networking/include/NitroUINetworking',
  NitroUIDev: 'nitro-ui-dev/include/NitroUIDev',
}

/** Implementations that come from the upstream package instead of native/. */
export const UPSTREAM_IMPLEMENTATIONS = new Set(['HybridNativeURL', 'HybridNativeURLSearchParams'])

/**
 * The WinUI 3 sources of each library with Windows implementations besides NitroUICore, relative to native/. The
 * generated CMakeLists compiles the ones of the app's modules into one library with a precompiled WinUI header, linked
 * with the system libraries they need (`libraries`).
 */
export const WINUI_SOURCES: Readonly<Record<string, { directory: string; sources: readonly string[]; libraries?: readonly string[] }>> = {
  NitroUIRenderer: {
    directory: 'nitro-ui-renderer',
    sources: [
      'Animations.cpp',
      'Appearance.cpp',
      'Application.cpp',
      'BoxShadow.cpp',
      'ContainerView.cpp',
      'Fonts.cpp',
      'Gestures.cpp',
      'Image.cpp',
      'ImageObject.cpp',
      'ImagePixels.cpp',
      'Label.cpp',
      'LayoutRequests.cpp',
      'ListView.cpp',
      'MaskedView.cpp',
      'NitroPanel.cpp',
      'ScrollView.cpp',
      'Sheet.cpp',
      'SymbolGlyphs.cpp',
      'TextInput.cpp',
      'ViewController.cpp',
      'ViewSizeObserver.cpp',
      'Window.cpp',
      'WindowScene.cpp',
      'WinView.cpp',
    ],
    // WIC and Direct2D for decoding, encoding and transforming images and drawing box shadows (dxguid: the Direct2D
    // effects' class IDs); shlwapi for in-memory streams.
    libraries: ['windowscodecs', 'd2d1', 'dxguid', 'shlwapi'],
  },
  NitroUINavigation: { directory: 'nitro-ui-navigation', sources: ['Navigation.cpp', 'Split.cpp', 'Stack.cpp'] },
  NitroGlass: { directory: 'nitro-ui-glass', sources: ['LiquidGlass.cpp'] },
  NitroLinks: { directory: 'nitro-links', sources: ['HybridLinking.cpp'] },
  NitroDesktop: {
    directory: 'nitro-desktop',
    sources: [
      'App.cpp', 'AppActivation.cpp', 'AppSystem.cpp', 'AttachmentDrag.cpp', 'AttachmentFocus.cpp', 'AttachmentPointer.cpp',
      'ButtonControl.cpp', 'Clipboard.cpp', 'ComboControl.cpp', 'ControlledText.cpp', 'ControlView.cpp', 'DesktopWindow.cpp',
      'Dialog.cpp', 'Menu.cpp', 'MenuModel.cpp', 'MenuRoles.cpp', 'Notifications.cpp', 'PickerControls.cpp', 'PopUpControl.cpp',
      'PopupMenu.cpp', 'SearchControl.cpp', 'SegmentedControl.cpp', 'SelectionControls.cpp', 'Shell.cpp', 'Shortcuts.cpp',
      'SourceListControl.cpp', 'ToolbarControl.cpp', 'Tray.cpp', 'ValueControls.cpp', 'ViewAttachment.cpp', 'WindowGeometry.cpp',
    ],
    libraries: ['advapi32', 'ole32', 'shell32', 'shlwapi', 'shcore', 'wtsapi32', 'gdi32', 'comctl32', 'uuid'],
  },
  // Widgets are drawn with Direct2D and DirectWrite. ICU writes the durations of their relative dates.
  NitroUISwiftUI: { directory: 'nitro-ui-swiftui', sources: ['DateLabel.cpp', 'HybridSwiftUITree.cpp', 'TreePicture.cpp'], libraries: ['d2d1', 'dwrite', 'icu'] },
  NitroWidgets: {
    directory: 'nitro-ui-widgets',
    sources: ['AppOpening.cpp', 'HybridWidgetProvider.cpp', 'HybridWidgets.cpp', 'ReloadSignal.cpp', 'TapAreas.cpp', 'WidgetBoard.cpp', 'WidgetHost.cpp', 'WidgetStore.cpp'],
    libraries: ['ole32', 'shell32', 'user32'],
  },
  // WinHTTP for fetch and WebSocket; shlwapi for file: URLs in FormData.
  NitroUINetworking: { directory: 'nitro-networking', sources: ['Networking.cpp', 'WebSocket.cpp', 'WinHttp.cpp'], libraries: ['winhttp', 'shlwapi'] },
  // Debug builds only: the dev loader, launcher, loading indicator, toast, dev menu and error sheet.
  NitroUIDev: {
    directory: 'nitro-ui-dev',
    sources: ['DevErrors.cpp', 'DevHttp.cpp', 'DevSession.cpp', 'DevUI.cpp', 'HybridDev.cpp'],
    libraries: ['winhttp'],
  },
}

export function handWrittenClasses(lib: string): Set<string> {
  return new Set(WINDOWS_IMPLEMENTATIONS[lib] ?? [])
}
