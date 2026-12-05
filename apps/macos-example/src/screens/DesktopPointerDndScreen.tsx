import { useMemo, useRef, useState } from 'react'
import { useDesktopInteraction, type DesktopInteractionOptions } from 'nitro-ui-desktop'
import { Text, View, type ViewRef } from 'nitro-ui-renderer'
import { useExampleTheme } from '../theme'

export function DesktopPointerDndScreen() {
  const theme = useExampleTheme()
  const hoverBoxRef = useRef<ViewRef | null>(null)
  const focusBoxRef = useRef<ViewRef | null>(null)
  const dropZoneRef = useRef<ViewRef | null>(null)
  const dragOutRef = useRef<ViewRef | null>(null)

  const [hovered, setHovered] = useState(false)
  const [pointerPos, setPointerPos] = useState('0, 0')
  const [rightClicks, setRightClicks] = useState(0)
  const [middleClicks, setMiddleClicks] = useState(0)
  const [focused, setFocused] = useState(false)
  const [lastKey, setLastKey] = useState('none')
  const [dragOver, setDragOver] = useState(false)
  const [droppedSummary, setDroppedSummary] = useState('Drop text or files here')
  const [dragOutStatus, setDragOutStatus] = useState('Drag me out (text payload)')

  const hoverOptions = useMemo<DesktopInteractionOptions>(
    () => ({
      cursor: 'pointer',
      tooltip: 'Hover, move, right-click, or middle-click this card',
      onHoverChange: (isHovered: boolean, x: number, y: number) => {
        setHovered(isHovered)
        setPointerPos(`${Math.round(x)}, ${Math.round(y)}`)
      },
      onPointerMove: (x: number, y: number) => {
        setPointerPos(`${Math.round(x)}, ${Math.round(y)}`)
      },
      onSecondaryClick: () => {
        setRightClicks((c) => c + 1)
      },
      onMiddleClick: () => {
        setMiddleClicks((c) => c + 1)
      },
    }),
    [],
  )
  useDesktopInteraction(hoverBoxRef, hoverOptions)

  const focusOptions = useMemo<DesktopInteractionOptions>(
    () => ({
      cursor: 'text',
      tooltip: 'Focusable view with native focus ring and keyDown/keyUp events',
      focusable: true,
      showsFocusRing: true,
      onFocusChange: (isFocused: boolean) => {
        setFocused(isFocused)
      },
      onKeyDown: (event: { key: string; code: number }) => {
        setLastKey(`down:${event.key}(${event.code})`)
        return true
      },
      onKeyUp: (event: { key: string; code: number }) => {
        setLastKey(`up:${event.key}(${event.code})`)
      },
    }),
    [],
  )
  useDesktopInteraction(focusBoxRef, focusOptions)

  const dropOptions = useMemo<DesktopInteractionOptions>(
    () => ({
      cursor: 'copy',
      tooltip: 'Accepts dragged files and text',
      acceptsDrop: true,
      onDragHoverChange: (isOver: boolean) => {
        setDragOver(isOver)
      },
      onDrop: (event: { text?: string; files: string[] }) => {
        const parts: string[] = []
        if (event.text !== undefined) parts.push(`text=${event.text}`)
        if (event.files.length > 0) parts.push(`files=${event.files.join(',')}`)
        setDroppedSummary(`Dropped: ${parts.join(' | ')}`)
      },
    }),
    [],
  )
  useDesktopInteraction(dropZoneRef, dropOptions)

  const dragOutOptions = useMemo<DesktopInteractionOptions>(
    () => ({
      cursor: 'grab',
      tooltip: 'Drag source carrying text and file payloads',
      dragSource: { text: 'NitroUI Drag Payload', files: ['/tmp/nitro-drag-demo.txt'] },
      onDragStart: () => {
        setDragOutStatus('Dragging started')
      },
      onDragEnd: (succeeded: boolean) => {
        setDragOutStatus(`Drag ended (succeeded=${String(succeeded)})`)
      },
    }),
    [],
  )
  useDesktopInteraction(dragOutRef, dragOutOptions)

  return (
    <View layout={{ flex: 1, padding: 18, gap: 14 }}>
      <Text fontSize={16} fontWeight="bold" color={theme.textStrong}>
        Pointer, Hover, Cursor, Tooltip, Focus Ring & Drag-and-Drop
      </Text>

      <View layout={{ flexDirection: 'row', gap: 14 }}>
        <View
          ref={hoverBoxRef}
          style={{
            background: hovered ? (theme.isDark ? '#1e3a8a' : '#dbeafe') : theme.surface,
            cornerRadius: 12,
            borderColor: hovered ? '#2563eb' : theme.border,
          }}
          layout={{ flex: 1, padding: 14, gap: 6, borderWidth: 1 }}
        >
          <Text fontSize={14} fontWeight="semibold" color={theme.textStrong}>
            Hover + Right/Middle Click
          </Text>
          <Text fontSize={12} color={theme.textSecondary}>
            {`Hover: ${String(hovered)} | Pos: (${pointerPos})`}
          </Text>
          <Text fontSize={12} color={theme.textSecondary}>
            {`RightClicks: ${rightClicks} | MiddleClicks: ${middleClicks}`}
          </Text>
        </View>

        <View
          ref={focusBoxRef}
          style={{
            background: focused ? (theme.isDark ? '#3b0764' : '#f5f3ff') : theme.surface,
            cornerRadius: 12,
            borderColor: focused ? '#7c3aed' : theme.border,
          }}
          layout={{ flex: 1, padding: 14, gap: 6, borderWidth: 1 }}
        >
          <Text fontSize={14} fontWeight="semibold" color={theme.textStrong}>
            Focusable View + Focus Ring
          </Text>
          <Text fontSize={12} color={theme.textSecondary}>
            {`Focused: ${String(focused)} | LastKey: ${lastKey}`}
          </Text>
        </View>
      </View>

      <View layout={{ flexDirection: 'row', gap: 14 }}>
        <View
          ref={dropZoneRef}
          style={{
            background: dragOver ? (theme.isDark ? '#14532d' : '#dcfce7') : theme.surface,
            cornerRadius: 12,
            borderColor: dragOver ? '#16a34a' : theme.border,
          }}
          layout={{ flex: 1, padding: 14, gap: 6, borderWidth: 1 }}
        >
          <Text fontSize={14} fontWeight="semibold" color={theme.textStrong}>
            Drop Target (Files & Text)
          </Text>
          <Text fontSize={12} color={theme.textSecondary}>
            {droppedSummary}
          </Text>
        </View>

        <View
          ref={dragOutRef}
          style={{
            background: '#eff6ff',
            cornerRadius: 12,
            borderColor: '#93c5fd',
          }}
          layout={{ flex: 1, padding: 14, gap: 6, borderWidth: 1 }}
        >
          <Text fontSize={14} fontWeight="semibold" color="#1e40af">
            Drag Source (Drag Out)
          </Text>
          <Text fontSize={12} color="#1e3a8a">
            {dragOutStatus}
          </Text>
        </View>
      </View>
    </View>
  )
}
