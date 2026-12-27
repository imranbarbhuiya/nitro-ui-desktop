import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import {
  AnimationCurve,
  List,
  ListDataSource,
  TapGestureRecognizer,
  Text,
  TextInput,
  useColorScheme,
  useViewSize,
  View,
  type ListRenderers,
  type TextInputChange,
  type TextInputEdit,
  type TextInputRef,
  type ViewRef,
} from 'nitro-ui-renderer'

type SelfSizingRowTypes = {
  /** A row that is as tall as the text of the input in it. */
  input: { placeholder: string }
  label: { text: string }
}

/** The self-sizing row at the top of its list: the list does not scroll when that row grows. */
const selfSizingRowAnchor = { type: 'input', key: 'input', alignment: 0 } as const

interface SelfSizingInputBridge {
  /** Replaces the text of the self-sizing input, outside a React update. */
  setText(text: string): void
  /** Anchors the list with the self-sizing row to that row's top, or removes the anchor. */
  setRowAnchored(isAnchored: boolean): void
  /** Makes the text below the input fade in each time `useViewSize` reports a new size. */
  setFadesOnResize(fades: boolean): void
  /** The height `useViewSize` last reported for the view around the input. */
  measuredHeight(): number | undefined
  /** Whether the update that anchors the list has been committed. */
  isRowAnchored(): boolean
}

declare global {
  var __nitroSelfSizingInput: SelfSizingInputBridge | undefined
}

export function TextInputScreen() {
  const colorScheme = useColorScheme()
  const isDark = colorScheme === 'dark'
  const cardBg = isDark ? '#1e293b' : '#ffffff'
  const fieldBg = isDark ? '#0f172a' : '#f8fafc'
  const fieldBorder = isDark ? '#475569' : '#cbd5e1'
  const labelColor = isDark ? '#e2e8f0' : '#334155'
  const headingColor = isDark ? '#f8fafc' : '#111827'
  const firstRef = useRef<TextInputRef | null>(null)
  const secondRef = useRef<TextInputRef | null>(null)
  const multiRef = useRef<TextInputRef | null>(null)

  const [firstText, setFirstText] = useState('')
  const [firstSelection, setFirstSelection] = useState('none')
  const [firstMarked, setFirstMarked] = useState('none')
  const [secondText, setSecondText] = useState('')
  const [multiText, setMultiText] = useState('')

  const handleFirstChanged = useCallback((change: TextInputChange) => {
    setFirstText(change.text)
    if (change.markedTextRange !== undefined) {
      setFirstMarked(`${change.markedTextRange.start}-${change.markedTextRange.end}`)
    } else {
      setFirstMarked('none')
    }
  }, [])

  const handleFirstSelection = useCallback((change: TextInputChange) => {
    if (change.selectedTextRange !== undefined) {
      setFirstSelection(`${change.selectedTextRange.start}-${change.selectedTextRange.end}`)
    } else {
      setFirstSelection('none')
    }
  }, [])

  // Reject digit '9' to test synchronous onBeforeTextChange filtering.
  const handleBeforeChange = useCallback((edit: TextInputEdit): string => {
    if (edit.proposedText.includes('9')) {
      return edit.text
    }
    return edit.proposedText
  }, [])

  // The inputs below take their height from their text and nothing re-renders on an edit, so each one has to lay its
  // tree out itself. `height: undefined` removes the fixed height a multiline TextInput has by default.
  const selfSizingRef = useRef<TextInputRef | null>(null)
  const [isSelfSizingRowAnchored, setSelfSizingRowAnchored] = useState(false)
  // Set in an effect: by then the list has the anchor of this render.
  const committedRowAnchor = useRef(false)
  useEffect(() => {
    committedRowAnchor.current = isSelfSizingRowAnchored
  }, [isSelfSizingRowAnchored])
  const { ref: measuredRef, size: measuredSize } = useViewSize()
  const fadingRef = useRef<ViewRef | null>(null)
  const fadesOnResize = useRef(false)
  const measuredHeight = useRef<number | undefined>(undefined)
  useLayoutEffect(() => {
    measuredHeight.current = measuredSize?.height
    const view = fadingRef.current
    if (!fadesOnResize.current || view === null) return
    view.opacity = 0.2
    view.animate(0.4, AnimationCurve.Linear, () => {
      view.opacity = 1
    }).startAnimation()
  }, [measuredSize])
  useEffect(() => {
    globalThis.__nitroSelfSizingInput = {
      setFadesOnResize: (fades) => {
        fadesOnResize.current = fades
      },
      measuredHeight: () => measuredHeight.current,
      setText: (text) => {
        selfSizingRef.current?.setText(text)
      },
      setRowAnchored: setSelfSizingRowAnchored,
      isRowAnchored: () => committedRowAnchor.current,
    }
    return () => {
      globalThis.__nitroSelfSizingInput = undefined
    }
  }, [])
  const selfSizingRows = useMemo(() => {
    const source = new ListDataSource<SelfSizingRowTypes>()
    source.replaceData(
      [
        { key: 'input', type: 'input', data: { placeholder: 'Self-sizing row' } },
        { key: 'below', type: 'label', data: { text: 'Row below the self-sizing row' } },
      ],
      false,
    )
    return source
  }, [])
  const selfSizingRenderers: ListRenderers<SelfSizingRowTypes> = useMemo(
    () => ({
      input: ({ item }) => (
        <TextInput
          multiline={true}
          placeholder={item.data.placeholder}
          style={{ background: fieldBg, borderColor: fieldBorder }}
          layout={{ height: undefined, padding: 6, borderWidth: 1 }}
        />
      ),
      label: ({ item }) => (
        <View layout={{ padding: 6 }}>
          <Text fontSize={12} color={labelColor}>
            {item.data.text}
          </Text>
        </View>
      ),
    }),
    [fieldBg, fieldBorder, labelColor],
  )

  const controlledSetTap = useMemo(() => {
    const gesture = new TapGestureRecognizer()
    gesture.onTap = () => {
      firstRef.current?.setText('CONTROLLED')
    }
    return [gesture]
  }, [])

  return (
    <View layout={{ flex: 1, padding: 20, gap: 12 }}>
      <Text fontSize={16} fontWeight="bold" color={headingColor}>
        Single-line, Multiline, IME, Tab Order & Edit Menu
      </Text>
      <View
        style={{ background: cardBg, cornerRadius: 12, borderColor: fieldBorder }}
        layout={{ padding: 14, gap: 10, borderWidth: 1 }}
      >
        <Text fontSize={13} fontWeight="semibold" color={labelColor}>
          {`Input 1 (blocks '9'): "${firstText}" | sel:${firstSelection} | marked:${firstMarked}`}
        </Text>
        <View layout={{ flexDirection: 'row', gap: 10, alignItems: 'center' }}>
          <TextInput
            ref={firstRef}
            placeholder="Single-line input (Tab to next)"
            onTextChanged={handleFirstChanged}
            onSelectionChanged={handleFirstSelection}
            onBeforeTextChange={handleBeforeChange}
            style={{ background: fieldBg, cornerRadius: 8, borderColor: fieldBorder }}
            layout={{ flex: 1, height: 38, paddingHorizontal: 10, borderWidth: 1 }}
          />
          <View
            style={{ background: '#2563eb', cornerRadius: 8 }}
            layout={{ paddingVertical: 8, paddingHorizontal: 12 }}
            gestureRecognizers={controlledSetTap}
          >
            <Text fontSize={12} fontWeight="semibold" color="#ffffff">
              Apply Controlled
            </Text>
          </View>
        </View>

        <Text fontSize={13} fontWeight="semibold" color={labelColor}>
          {`Input 2 (Tab target): "${secondText}"`}
        </Text>
        <TextInput
          ref={secondRef}
          placeholder="Second single-line input"
          onTextChanged={(change) => {
            setSecondText(change.text)
          }}
          style={{ background: fieldBg, cornerRadius: 8, borderColor: fieldBorder }}
          layout={{ height: 38, paddingHorizontal: 10, borderWidth: 1 }}
        />

        <Text fontSize={13} fontWeight="semibold" color={labelColor}>
          {`Multiline Input (${multiText.split('\n').length} lines): "${multiText.replace(/\n/g, '\\n')}"`}
        </Text>
        <TextInput
          ref={multiRef}
          multiline={true}
          placeholder="Multiline editor (Enter inserts newline)"
          onTextChanged={(change) => {
            setMultiText(change.text)
          }}
          style={{ background: fieldBg, cornerRadius: 8, borderColor: fieldBorder }}
          layout={{ height: 96, padding: 10, borderWidth: 1 }}
        />
      </View>
      <View layout={{ flexDirection: 'row', gap: 12, alignItems: 'flex-start' }}>
        <View layout={{ width: 260, gap: 4 }}>
          <View ref={measuredRef}>
            <TextInput
              ref={selfSizingRef}
              multiline={true}
              placeholder="Self-sizing"
              style={{ background: fieldBg, borderColor: fieldBorder }}
              layout={{ height: undefined, padding: 6, borderWidth: 1 }}
            />
          </View>
          <View ref={fadingRef}>
            <Text fontSize={12} color={labelColor}>
              Below the self-sizing input
            </Text>
          </View>
        </View>
        <List
          dataSource={selfSizingRows}
          renderers={selfSizingRenderers}
          estimatedItemSize={30}
          anchorItem={isSelfSizingRowAnchored ? selfSizingRowAnchor : undefined}
          showsVerticalScrollIndicator={false}
          showsHorizontalScrollIndicator={false}
          style={{ background: cardBg, borderColor: fieldBorder }}
          layout={{ width: 260, height: 170, borderWidth: 1 }}
        />
      </View>
    </View>
  )
}
