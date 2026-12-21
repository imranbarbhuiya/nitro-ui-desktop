import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import {
  Keyboard,
  List,
  ListDataSource,
  renderRoot,
  TapGestureRecognizer,
  Text,
  TextInput,
  useRootContext,
  View,
  ViewController,
  type ListRenderers,
  type TextInputEdit,
  type TextInputRef,
} from 'nitro-ui-renderer'
import { probeActions, probeState } from './probeState'
import { useExampleTheme } from './theme'

/** A marked (IME composition) range as the probe logs it: `start-end`, or `none`. */
function markedRange(range: { start: number; end: number } | undefined): string {
  return range === undefined ? 'none' : `${range.start}-${range.end}`
}

/** Keeps letters only, upper-cased, at most 6: a filter doing what a max length and a keyboard type would. */
export function codeFilter(edit: TextInputEdit): string {
  probeState.input.codeEdits++
  return edit.proposedText.replace(/[^a-z]/gi, '').toUpperCase().slice(0, 6)
}

type SelfSizingRowTypes = {
  /** A row as tall as the text of the input in it. */
  input: { placeholder: string }
  label: { text: string }
  /** The last row: a self-sizing input of its own, cleared from an effect (inputSelfSizingEndClear). */
  endInput: { placeholder: string }
}

/** `lines` lines of text, `1` to `lines`; empty for 0. */
function linesOf(lines: number): string {
  return Array.from({ length: lines }, (_, index) => String(index + 1)).join('\n')
}

/** `words` words, `w1 w2 …`, one line at a wide width and several at a narrow one; empty for 0. */
function wordsOf(words: number): string {
  return Array.from({ length: words }, (_, index) => `w${index + 1}`).join(' ')
}

function useTap(onTap: () => void) {
  return useMemo(() => {
    const gesture = new TapGestureRecognizer()
    gesture.onTap = onTap
    return [gesture]
  }, [onTap])
}

/** A sheet the "Clear the row and open a sheet" button presents. */
function SelfSizingSheet({ controller }: { controller: ViewController }) {
  const theme = useExampleTheme()
  const close = useMemo(
    () => () =>
      controller.dismiss(true, () => {
        probeState.input.sheetsClosed++
      }),
    [controller],
  )
  const closeTap = useTap(close)
  return (
    <View style={{ background: theme.card }} layout={{ flex: 1, flexDirection: 'column', padding: 24, gap: 12, alignItems: 'flex-start' }}>
      <Text fontSize={16} color={theme.textStrong}>
        Self-sizing sheet
      </Text>
      <View style={{ background: theme.chip, cornerRadius: 10 }} layout={{ paddingVertical: 8, paddingHorizontal: 16 }} gestureRecognizers={closeTap}>
        <Text fontSize={14} color={theme.textStrong}>
          Close self-sizing sheet
        </Text>
      </View>
    </View>
  )
}

/**
 A single-line field with a greeting, a filtered code field, a multiline field and a button that dismisses the keyboard.
 Below them, inputs that take their height from their text, alone and in a list row: nothing re-renders when they are
 edited, so each lays its tree out itself.
 */
export function InputScreen() {
  const theme = useExampleTheme()
  const root = useRootContext()
  const [name, setName] = useState('')
  const dismissTap = useMemo(() => {
    const gesture = new TapGestureRecognizer()
    gesture.onTap = () => {
      void Keyboard.dismiss().then(() => {
        probeState.input.dismissed++
      })
    }
    return [gesture]
  }, [])

  const selfSizingRef = useRef<TextInputRef | null>(null)
  const rowInputRef = useRef<TextInputRef | null>(null)
  const endRowInputRef = useRef<TextInputRef | null>(null)
  // A self-sizing input whose width changes, and a fixed-height one whose border width changes (inputFit*).
  const fitInputRef = useRef<TextInputRef | null>(null)
  const [fitWidth, setFitWidth] = useState(400)
  const [fitBorder, setFitBorder] = useState(1)
  const [manyInputs, setManyInputs] = useState(0)
  const [manySelfSizing, setManySelfSizing] = useState(false)
  // The last row's input cleared from a layout effect (mode 0) or an effect (mode 1) of a commit: its row shrinks while
  // React commits.
  const [endClear, setEndClear] = useState({ count: 0, mode: 0 })
  const clearEndRow = (mode: number) => {
    if (endClear.count === 0 || endClear.mode !== mode) return
    probeState.input.endClears++
    probeState.input.endClearing = true
    try {
      endRowInputRef.current?.setText('')
    } catch (error) {
      probeState.input.endClearError = String(error)
    } finally {
      probeState.input.endClearing = false
    }
  }
  useLayoutEffect(() => clearEndRow(0), [endClear])
  useEffect(() => clearEndRow(1), [endClear])
  const selfSizingRows = useMemo(() => {
    const source = new ListDataSource<SelfSizingRowTypes>()
    source.replaceData(
      [
        { key: 'input', type: 'input', data: { placeholder: 'Self-sizing row' } },
        { key: 'below', type: 'label', data: { text: 'Row below the self-sizing row' } },
        ...Array.from({ length: 8 }, (_, index) => ({ key: `row${index + 3}`, type: 'label' as const, data: { text: `Self-sizing list row ${index + 3}` } })),
        { key: 'endInput', type: 'endInput', data: { placeholder: 'Self-sizing last row' } },
      ],
      false,
    )
    return source
  }, [])
  const selfSizingRenderers: ListRenderers<SelfSizingRowTypes> = useMemo(
    () => ({
      input: ({ item }) => (
        <TextInput
          ref={rowInputRef}
          multiline={true}
          placeholder={item.data.placeholder}
          style={{ background: theme.card, borderColor: theme.border }}
          layout={{ height: undefined, padding: 6, borderWidth: 1 }}
        />
      ),
      endInput: ({ item }) => (
        <TextInput
          ref={endRowInputRef}
          multiline={true}
          placeholder={item.data.placeholder}
          style={{ background: theme.card, borderColor: theme.border }}
          layout={{ height: undefined, padding: 6, borderWidth: 1 }}
        />
      ),
      label: ({ item }) => (
        <View layout={{ padding: 6 }}>
          <Text fontSize={12} color={theme.textStrong}>
            {item.data.text}
          </Text>
        </View>
      ),
    }),
    [theme],
  )
  useEffect(() => {
    probeActions.inputSelfSizingSetText = (lines = 0) => selfSizingRef.current?.setText(linesOf(lines))
    probeActions.inputSelfSizingRowSetText = (lines = 0) => rowInputRef.current?.setText(linesOf(lines))
    probeActions.inputSelfSizingEndSetText = (lines = 0) => endRowInputRef.current?.setText(linesOf(lines))
    probeActions.inputSelfSizingEndClear = (mode = 0) => setEndClear((current) => ({ count: current.count + 1, mode: mode }))
    probeActions.inputFitSetText = (words = 0) => fitInputRef.current?.setText(wordsOf(words))
    probeActions.inputFitWidth = (width = 400) => setFitWidth(width)
    probeActions.inputFitBorder = (width = 1) => setFitBorder(width)
    probeActions.inputMany = (count = 0, selfSizing = 0) => {
      setManySelfSizing(selfSizing !== 0)
      setManyInputs(count)
    }
    return () => {
      delete probeActions.inputSelfSizingSetText
      delete probeActions.inputSelfSizingRowSetText
      delete probeActions.inputSelfSizingEndSetText
      delete probeActions.inputSelfSizingEndClear
      delete probeActions.inputFitSetText
      delete probeActions.inputFitWidth
      delete probeActions.inputFitBorder
      delete probeActions.inputMany
    }
  }, [])
  // One handler that shrinks the row and presents a sheet, whose presentation is a React update of its own.
  const clearAndPresent = useMemo(
    () => () => {
      probeState.input.clearAndPresent++
      try {
        rowInputRef.current?.setText('')
        const sheet = new ViewController()
        renderRoot(<SelfSizingSheet controller={sheet} />, sheet)
        root.present(sheet, true, () => {
          probeState.input.sheetsShown++
        })
      } catch (error) {
        probeState.input.clearAndPresentError = String(error)
      }
    },
    [root],
  )
  const clearAndPresentTap = useTap(clearAndPresent)

  return (
    <View style={{ background: theme.canvas }} layout={{ flex: 1, flexDirection: 'column', padding: 24, gap: 12 }}>
      <Text fontSize={20} fontWeight="semibold" color={theme.textStrong}>
        {name === '' ? 'Hello, stranger' : `Hello, ${name}`}
      </Text>
      <TextInput
        placeholder="Your name"
        onTextChanged={(change) => {
          probeState.input.nameChanges++
          probeState.input.name = change.text
          probeState.input.nameEvents += `text ${markedRange(change.markedTextRange)};`
          setName(change.text)
        }}
        onSelectionChanged={(change) => {
          probeState.input.nameSelections++
          probeState.input.nameEvents += `selection ${markedRange(change.markedTextRange)};`
        }}
      />
      <TextInput
        placeholder="Code: letters only, up to 6"
        onBeforeTextChange={codeFilter}
        onTextChanged={(change) => {
          probeState.input.code = change.text
        }}
      />
      <TextInput
        multiline
        placeholder="Notes"
        onTextChanged={(change) => {
          probeState.input.notes = change.text
        }}
      />
      <View style={{ background: '#2563eb', cornerRadius: 10 }} layout={{ alignSelf: 'flex-start', paddingVertical: 10, paddingHorizontal: 20 }} gestureRecognizers={dismissTap}>
        <Text fontSize={14} fontWeight="semibold" color="#ffffff">
          Dismiss keyboard
        </Text>
      </View>
      <View layout={{ flexDirection: 'row', gap: 12, alignItems: 'flex-start' }}>
        <View layout={{ width: 260, gap: 4 }}>
          {/* `height: undefined` removes the fixed height a multiline TextInput has by default. */}
          <TextInput
            ref={selfSizingRef}
            multiline={true}
            placeholder="Self-sizing"
            style={{ background: theme.card, borderColor: theme.border }}
            layout={{ height: undefined, padding: 6, borderWidth: 1 }}
          />
          <Text fontSize={12} color={theme.textStrong}>
            Below the self-sizing input
          </Text>
        </View>
        <List
          dataSource={selfSizingRows}
          renderers={selfSizingRenderers}
          estimatedItemSize={30}
          showsVerticalScrollIndicator={false}
          showsHorizontalScrollIndicator={false}
          style={{ background: theme.card, borderColor: theme.border }}
          layout={{ width: 260, height: 170, borderWidth: 1 }}
        />
        <View style={{ background: theme.chip, cornerRadius: 10 }} layout={{ paddingVertical: 8, paddingHorizontal: 16 }} gestureRecognizers={clearAndPresentTap}>
          <Text fontSize={14} color={theme.textStrong}>
            Clear the row and open a sheet
          </Text>
        </View>
      </View>
      <View layout={{ flexDirection: 'row', gap: 12, alignItems: 'flex-start' }}>
        <TextInput
          ref={fitInputRef}
          multiline={true}
          placeholder="Widening"
          style={{ background: theme.card, borderColor: theme.border }}
          layout={{ width: fitWidth, height: undefined, padding: 6, borderWidth: 1 }}
        />
        <TextInput multiline={true} placeholder="Bordered" style={{ background: theme.card, borderColor: theme.border }} layout={{ width: 120, height: 60, borderWidth: fitBorder }} />
        <TextInput
          multiline={true}
          placeholder="A placeholder too long for one line at this width"
          style={{ background: theme.card, borderColor: theme.border }}
          layout={{ width: 160, height: undefined, padding: 6, borderWidth: 1 }}
        />
      </View>
      {manyInputs > 0
        ? // Rows of six, each input in a view of its own, as wide as the window lets it be (wider than a TextBox's least
          // width): a resize gives every one a new width. Fixed-height by default, or self-sizing.
          Array.from({ length: Math.ceil(manyInputs / 6) }, (_, row) => (
            <View key={row} layout={{ flexDirection: 'row', gap: 4 }}>
              {Array.from({ length: Math.min(6, manyInputs - row * 6) }, (_, column) => (
                <View key={column} layout={{ flex: 1 }}>
                  <TextInput
                    multiline={true}
                    placeholder={`${manySelfSizing ? 'Sizing' : 'Fixed'} ${row * 6 + column + 1}`}
                    style={{ background: theme.card, borderColor: theme.border }}
                    layout={manySelfSizing ? { borderWidth: 1, height: undefined } : { borderWidth: 1 }}
                  />
                </View>
              ))}
            </View>
          ))
        : null}
    </View>
  )
}
