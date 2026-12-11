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
}
