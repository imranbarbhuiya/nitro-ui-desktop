import { useCallback, useRef, useState } from 'react'
import {
  Text,
  TextInput,
  View,
  type TextInputChange,
  type TextInputRef,
} from 'nitro-ui-renderer'
import { Card, MetricTile, SectionHeading } from '../components/DemoPrimitives'
import { Button } from '../controls'
import type { DemoTheme } from '../theme'

export function InputScreen({ theme }: { theme: DemoTheme }) {
  const titleRef = useRef<TextInputRef | null>(null)
  const bodyRef = useRef<TextInputRef | null>(null)

  const [title, setTitle] = useState('')
  const [body, setBody] = useState('')
  const [selectionSummary, setSelectionSummary] = useState('0–0')
  const [markedSummary, setMarkedSummary] = useState('Idle')
  const [compositionCount, setCompositionCount] = useState(0)

  const handleBodyChange = useCallback((change: TextInputChange) => {
    setBody(change.text)
    if (change.markedTextRange !== undefined) {
      setMarkedSummary(`Composing [${change.markedTextRange.start}..${change.markedTextRange.end}]`)
      setCompositionCount((count) => count + 1)
    } else {
      setMarkedSummary('Idle')
    }
  }, [])

  const handleBodySelection = useCallback((change: TextInputChange) => {
    if (change.selectedTextRange !== undefined) {
      setSelectionSummary(`${change.selectedTextRange.start}–${change.selectedTextRange.end}`)
    }
  }, [])

  const appendSnippet = useCallback(
    (snippet: string) => {
      const next = body.length === 0 ? snippet : `${body}\n${snippet}`
      bodyRef.current?.setText(next)
      setBody(next)
    },
    [body],
  )

  const words = body.trim() === '' ? 0 : body.trim().split(/\s+/).length
  const lines = body === '' ? 0 : body.split('\n').length

  return (
    <View layout={{ flex: 1, padding: 22, gap: 14 }}>
      <SectionHeading
        title="Composer"
        subtitle="Single-line and multiline text fields with IME composition and Edit menu Undo and Redo."
        theme={theme}
        rightSlot={
          <Button
            title="Clear All"
            onPress={() => {
              titleRef.current?.setText('')
              bodyRef.current?.setText('')
              setTitle('')
              setBody('')
              setSelectionSummary('0–0')
            }}
          />
        }
      />

      <View layout={{ flexDirection: 'row', gap: 10 }}>
        <MetricTile label="Characters" value={String(body.length)} detail={`${words} words`} theme={theme} />
        <MetricTile label="Lines" value={String(lines)} detail={`Selection ${selectionSummary}`} theme={theme} />
        <MetricTile
          label="IME Status"
          value={markedSummary}
          detail={`Marked updates: ${compositionCount}`}
          theme={theme}
          accentColor={markedSummary.startsWith('Composing') ? theme.warning : theme.success}
        />
      </View>

      <Card theme={theme} flex={1} gap={12}>
        <View layout={{ gap: 6 }}>
          <Text fontSize={12} fontWeight="semibold" color={theme.textSecondary}>
            Subject
          </Text>
          <TextInput
            ref={titleRef}
            placeholder="Enter a subject line..."
            onTextChanged={(change) => {
              setTitle(change.text)
            }}
            style={{
              background: theme.inputBg,
              cornerRadius: 8,
              borderColor: theme.inputBorder,
            }}
            layout={{ height: 36, paddingHorizontal: 12, borderWidth: 1 }}
          />
        </View>

        <View layout={{ flexDirection: 'row', gap: 8, flexWrap: 'wrap', alignItems: 'center' }}>
          <Text fontSize={12} color={theme.textSecondary}>
            Insert:
          </Text>
          <Button
            title="Heading"
            size="small"
            onPress={() => {
              appendSnippet('## Notes for Thursday')
            }}
          />
          <Button
            title="Checklist"
            size="small"
            onPress={() => {
              appendSnippet('- [x] Review agenda and send follow-up')
            }}
          />
          <Button
            title="Quote"
            size="small"
            onPress={() => {
              appendSnippet('> Thanks everyone for the quick feedback today.')
            }}
          />
        </View>

        <View layout={{ flex: 1, gap: 6 }}>
          <Text fontSize={12} fontWeight="semibold" color={theme.textSecondary}>
            Message
          </Text>
          <TextInput
            ref={bodyRef}
            multiline={true}
            placeholder="Write a message, compose with a CJK or accented input method, or use Edit → Undo..."
            onTextChanged={handleBodyChange}
            onSelectionChanged={handleBodySelection}
            style={{
              background: theme.inputBg,
              cornerRadius: 10,
              borderColor: theme.inputBorder,
            }}
            layout={{ flex: 1, minHeight: 160, padding: 12, borderWidth: 1 }}
          />
        </View>

        <View layout={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' }}>
          <Text fontSize={11} color={theme.textTertiary}>
            {title !== '' ? `Draft: "${title}"` : 'Untitled draft'}
          </Text>
          <Text fontSize={11} color={theme.textTertiary}>
            Supports standard Edit menu shortcuts
          </Text>
        </View>
      </Card>
    </View>
  )
}
