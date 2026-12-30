/**
 * What the example's screens observed, read by the native self-test (windows/native/SelfTest.cpp) through
 * `globalThis.nitroWindowsExample.state`. Plain counters, so recording costs nothing in a normal run.
 */
export const probeState = {
  desktop: { id: '', triggers: 0, shell: '', second: '', files: '', urls: '', notifications: '' },
  /** The controls test's values and settings as JSON, and every change the controls reported, as `key=value|`. */
  desktopControls: { values: '', settings: '', log: '' },
  desktopDialog: { result: '', error: '', started: 0 },
  desktopInteraction: {
    phase: '', focused: false, keys: '', hover: '', hoverPoints: '', moves: 0, taps: 0, buttons: '', x: 0, y: 0, windowX: 0, windowY: 0,
    drag: '', dropped: '',
  },
  desktopMenu: { clicks: 0, quits: 0, refreshes: 0, selects: 0, last: '' },
  desktopPopup: { buttons: '', commands: 0 },
  desktopWindow: {
    mounts: 0, unmounts: 0, updated: false, vetoes: 0, quitRequests: 0, closed: '',
    moved: false, resized: false, frame: { x: 0, y: 0, width: 0, height: 0 },
  },
  scroll: {
    /** onScroll calls of the vertical list. */
    events: 0,
    x: 0,
    y: 0,
    /** onScroll calls of the horizontal chip row. */
    rowEvents: 0,
    rowX: 0,
  },
  input: {
    /** onTextChanged calls of the name field, and the text it last reported. */
    nameChanges: 0,
    name: '',
    /** onSelectionChanged calls of the name field. */
    nameSelections: 0,
    /** The name field's events in order, with the marked range each reported: `selection 0-2;text 0-2;`. */
    nameEvents: '',
    /** onBeforeTextChange calls of the code field, and its last reported text. */
    codeEdits: 0,
    code: '',
    notes: '',
    /** Keyboard.dismiss() calls that resolved, and the error of the last one that rejected. */
    dismissed: 0,
    dismissError: '',
    /**
     The "Clear the row and open a sheet" handler: how often it ran, the sheets it presented that finished presenting
     and that were dismissed, and the error it threw, if any.
     */
    clearAndPresent: 0,
    sheetsShown: 0,
    sheetsClosed: 0,
    clearAndPresentError: '',
    /** The last row's input cleared from an effect (inputSelfSizingEndClear): how often, and the error it threw, if any. */
    endClears: 0,
    endClearError: '',
    /** Whether that effect's setText is on the stack (the native side reads it from what the clear makes it do). */
    endClearing: false,
  },
  /**
   The stack presented with a first state that has a modal screen (FirstStateStack): its routes, whether it was
   restored from a saved state, and the presentations and dismissals that completed.
   */
  firstState: {
    routes: '',
    restored: 0,
    presented: 0,
    dismissed: 0,
  },
  /** console.error calls since the app started (React reports a refused update there), and the last message. */
  console: {
    errors: 0,
    lastError: '',
  },
  appState: {
    /** What the scene and `Application` said when the `appState` action asked. */
    scene: '',
    app: '',
    /** Every state they reported to their listeners, each followed by a comma. */
    sceneStates: '',
    appStates: '',
    initialURLs: '',
    /** The URLs the scene's listener got. */
    urls: '',
    /** `Linking.canOpenURL` for each of the probe's URLs, or an error. */
    canOpen: '',
    hasFont: '',
  },
  tabs: {
    /** The tabs pressed, each followed by a comma. */
    presses: '',
  },
  shadows: {
    /** Taps on the child whose parent gets its first box shadow while the child is pressed (ShadowsScreen). */
    pressTaps: 0,
    /** The live resize of the large shadowed card: frames stepped, and whether it finished, with how long it took. */
    dragFrames: 0,
    dragDone: false,
    dragMs: 0,
    /** The shift of the fixtures (shadowsShift) that the last committed render laid out. */
    shift: 0,
  },
  gestures: {
    /** The states each recognizer reported, comma-separated (`began,changed,ended`). */
    press: '',
    pan: '',
    row: '',
    /** The pan of the area around the puck, and the long press of its "Hold to hide" chip. */
    area: '',
    hold: '',
    /** Taps on the "Tap to dismiss" chip, which hides it for a moment. */
    dismissTaps: 0,
    /** Taps on the long-press card and on the puck, the card's double taps and the puck's two-finger taps. */
    cardTaps: 0,
    puckTaps: 0,
    cardDoubleTaps: 0,
    /** Double taps on the area around the puck. */
    areaDoubleTaps: 0,
    puckPairTaps: 0,
    /** The pan's latest translation in the pan area, its top speed in the latest drag (points per second) and most contacts. */
    panX: 0,
    panY: 0,
    panSpeed: 0,
    panTouches: 0,
    /** The pan's speed (points per second) when it ended. */
    panEndSpeed: 0,
    /** The area pan's top speed (points per second) in its latest drag. */
    areaSpeed: 0,
  },
  keys: {
    /** Presses the root controller's key listeners saw: K, Ctrl+K (`command`), Ctrl+Alt+K, Escape. */
    k: 0,
    commandK: 0,
    controlAltK: 0,
    escape: 0,
  },
  /** What still ran of what `timersWhileBusy` cancelled, the calls its interval got, and whether it is over. */
  timers: { cancelledFrames: 0, cancelledTimeouts: 0, intervals: 0, finished: false },
  motion: {
    /** The Motion box's model values after the latest action. */
    opacity: 1,
    x: 0,
    scale: 1,
    rotation: 0,
  },
  nesting: {
    /** The states the list's pan reported, comma-separated, and its latest translation. */
    listPan: '',
    listPanX: 0,
    listPanY: 0,
    /** Reorders the list's pan made (see `nestingReorderOnPan`), the item order shown (`ABC`) and taps on the items. */
    reorders: 0,
    order: '',
    itemTaps: 0,
    /** Taps of the text field's own tap recognizer, and the pan states of the view around the text field. */
    inputTaps: 0,
    inputAreaPan: '',
    /** Taps and pan states of the view around the scroll view. */
    outerTaps: 0,
    outerPan: '',
  },
  fonts: {
    /** What `Text.font` said to each name that is not a font name, one line each, once `galleryFonts` ran. */
    refusals: '',
    /** What `Fonts.registerFont` said to bytes that are not a font. */
    invalid: '',
    /** What `Text.font` said to a name too long for a path. */
    longName: '',
  },
  network: {
    /** The networking suite (src/networkTests): whether it runs or ran, its test count and the tests finished so far. */
    running: false,
    done: false,
    total: 0,
    completed: 0,
    /** One line per finished test: `PASS` or `FAIL`, milliseconds, name and failure, separated by tabs. */
    results: '',
    /** The request, stream and socket `startInFlightNetworking` left open: `fetch:pending,stream:reading,socket:open`. */
    inFlight: '',
    /** The Windows checks (src/networkTests/windowsChecks.ts): result lines as in `results`, their count, and whether all ran. */
    windows: '',
    windowsTotal: 0,
    windowsDone: false,
    /** `startFetchLifetimes`: `running`, then `ready` or why not. */
    lifetimes: '',
  },
  stack: {
    /** The routes on the Stack tab's stack, bottom first: `StackHome,Detail 1,Sheet`. */
    routes: '',
    /** The home screen's tap count (its state, kept while screens are pushed over it). */
    homeTaps: 0,
    /** ViewController.present and dismiss completions, and the error of the latest present that threw. */
    presentCompletions: 0,
    dismissCompletions: 0,
    presentError: '',
    /** Errors thrown by the presents and dismissals of `stackPresentReentrant` (its completions included), joined. */
    reentrantErrors: '',
    /** J presses heard by the home screen's controller and by presented controllers. */
    screenJ: 0,
    presentedJ: 0,
    /** The routes on the stack inside the Nested screen, bottom first: `InnerHome,InnerDetail`. */
    innerRoutes: '',
  },
  split: {
    /** The routes on the Split tab's split navigator, the sidebar first: `Library,Item 1`. */
    routes: '',
    /** What `useSplitView` last told its screens. */
    collapsed: false,
    displayMode: '',
    inspector: false,
    /** Every display mode `onDisplayModeChange` reported, each followed by a comma. */
    displayModeEvents: '',
    /** The routes on the split navigator in a sheet (SheetSplit). */
    sheetRoutes: '',
  },
  list: {
    /** onScroll calls of the List tab's harness scene since it was last set up, and the offsets it reported. */
    offsets: 0,
    x: 0,
    y: 0,
    minX: 0,
    minY: 0,
    /** The long list's rows, its onRefresh calls, and whether JS says it is refreshing. */
    count: 0,
    refreshes: 0,
    refreshing: false,
    /** Taps on the long list's rows, and the row of the latest one. */
    taps: 0,
    tapped: -1,
    /** What the text fields in the long list's rows reported, as `row:text;` entries. */
    typed: '',
    /** Whether the scene list a row render hid is gone. */
    sceneHidden: false,
    /** onRefresh calls of the scene list, given a refresh control by listSceneRefresh. */
    sceneRefreshes: 0,
    /** Whether JS gives the long list an anchor, as committed. */
    bigAnchored: false,
    /** The states the pan around the long list reported, comma-separated. */
    pan: '',
  },
  images: {
    /** Whether the Images screen shows the test server's images. */
    shown: false,
    /** The image checks (src/imageTests.ts): result lines as in `network.results`, their count, and whether all ran. */
    results: '',
    total: 0,
    done: false,
    /**
     The temporary folder link checks (`imagesLinkedPrepare`, `imagesLinkedProbe`): `ready` once the folder is known,
     then what reading and saving through the folder gave.
     */
    linked: '',
    /**
     `imagesAheadQueue`: `ready` once large decodes are queued and the images to decode ahead are fetched; then
     `imagesAheadDecode`: `decoding`, then how long a synchronous and a small decode took with the large ones queued,
     or the error.
     */
    ahead: '',
  },
}

/**
 Actions the native self-test runs through `globalThis.nitroWindowsExample.act(name, ...args)`, registered by the
 screens while they are shown: what a button does, without the latency of pressing it through UI Automation.
 */
export const probeActions: Record<string, (...args: number[]) => void> = {}
