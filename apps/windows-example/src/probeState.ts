/**
 * What the example's screens observed, read by the native self-test (windows/native/SelfTest.cpp) through
 * `globalThis.nitroWindowsExample.state`. Plain counters, so recording costs nothing in a normal run.
 */
export const probeState = {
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
    /** onBeforeTextChange calls of the code field, and its last reported text. */
    codeEdits: 0,
    code: '',
    notes: '',
    /** Keyboard.dismiss() calls that resolved. */
    dismissed: 0,
  },
  gestures: {
    /** The states each recognizer reported, comma-separated (`began,changed,ended`). */
    press: '',
    pan: '',
    row: '',
    /** Taps on the long-press card and on the puck, the card's double taps and the puck's two-finger taps. */
    cardTaps: 0,
    puckTaps: 0,
    cardDoubleTaps: 0,
    puckPairTaps: 0,
    /** The pan's latest translation in the pan area, its top speed (points per second) and most contacts. */
    panX: 0,
    panY: 0,
    panSpeed: 0,
    panTouches: 0,
  },
  keys: {
    /** Presses the root controller's key listeners saw: K, Ctrl+K (`command`), Escape. */
    k: 0,
    commandK: 0,
    escape: 0,
  },
  motion: {
    /** The Motion box's model values after the latest action. */
    opacity: 1,
    x: 0,
    scale: 1,
    rotation: 0,
  },
}
