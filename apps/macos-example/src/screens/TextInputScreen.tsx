import { useCallback, useMemo, useRef, useState } from 'react'
import {
  TapGestureRecognizer,
  Text,
  TextInput,
  useColorScheme,
  View,
  type TextInputChange,
  type TextInputEdit,
  type TextInputRef,
} from 'nitro-ui-renderer'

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
    </View>
  )
}
