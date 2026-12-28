import { useEffect, useMemo, useState } from 'react'
import { Image, TapGestureRecognizer, Text, View } from 'nitro-ui-renderer'
import { Widgets } from 'nitro-ui-widgets'
import { accents, dayColor, initialFocus, isFocusData, weeks, type Accent, type FocusData } from '../focusData'

const sessionMinutes = 25
const accentNames: Accent[] = ['green', 'orange', 'violet', 'blue']

function useTap(onTap: () => void) {
  return useMemo(() => {
    const gesture = new TapGestureRecognizer()
    gesture.onTap = onTap
    return [gesture]
  }, [onTap])
}

function Swatch({ accent, selected, onSelect }: { accent: Accent; selected: boolean; onSelect: (accent: Accent) => void }) {
  const tap = useTap(useMemo(() => () => onSelect(accent), [accent, onSelect]))
  return (
    <View
      style={{ cornerRadius: 15, borderColor: selected ? '#FFFFFF' : '#00000000' }}
      layout={{ width: 30, height: 30, borderWidth: 2, alignItems: 'center', justifyContent: 'center' }}
      gestureRecognizers={tap}
    >
      <View style={{ background: accents[accent][2], cornerRadius: 10 }} layout={{ width: 20, height: 20 }} />
    </View>
  )
}

function remaining(endsAt: number, now: number): string {
  const seconds = Math.max(0, Math.ceil((endsAt - now) / 1000))
  return `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, '0')}`
}

function storedFocus(): FocusData {
  const stored = Widgets.getData('focus')
  return isFocusData(stored) ? stored : initialFocus
}

/** A focus tracker that shares its data with `widgets/focus.widget.tsx`. */
export function FocusScreen() {
  const [data, setData] = useState(storedFocus)
  const [now, setNow] = useState(() => Date.now())
  const running = data.endsAt !== null

  useEffect(() => {
    Widgets.setData('focus', data)
  }, [data])
  useEffect(() => {
    if (running === false) return
    const timer = setInterval(() => setNow(Date.now()), 100)
    return () => clearInterval(timer)
  }, [running])

  const toggle = useTap(useMemo(() => () => {
    setNow(Date.now())
    setData((current) => {
      if (current.endsAt === null) return { ...current, endsAt: Date.now() + sessionMinutes * 60_000 }
      const today = Number(current.days.at(-1))
      return {
        ...current,
        endsAt: null,
        today: current.today + sessionMinutes,
        streak: today === 0 ? current.streak + 1 : current.streak,
        days: `${current.days.slice(0, -1)}${Math.min(4, today + 3)}`,
      }
    })
  }, []))
  const selectAccent = useMemo(() => (accent: Accent) => setData((current) => ({ ...current, accent: accent })), [])
  const bright = accents[data.accent][3]

  return (
    <View style={{ background: '#14161B' }} layout={{ flex: 1, flexDirection: 'column', padding: 32, gap: 26 }}>
      <View layout={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' }}>
        <View layout={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
          <Image image={{ sfSymbol: 'flame.fill' }} style={{ tintColor: bright }} layout={{ width: 22, height: 24 }} />
          <Text fontSize={19} fontWeight="semibold" color="#FFFFFF">{`${data.streak} day streak`}</Text>
        </View>
        <View layout={{ flexDirection: 'row', gap: 6 }}>
          {accentNames.map((accent) => <Swatch key={accent} accent={accent} selected={accent === data.accent} onSelect={selectAccent} />)}
        </View>
      </View>
      <View layout={{ flexDirection: 'row', justifyContent: 'space-between' }}>
        {Array.from({ length: weeks }, (_, week) => (
          <View key={week} layout={{ flexDirection: 'column', gap: 6 }}>
            {Array.from({ length: 7 }, (_, day) => (
              <View key={day} style={{ background: dayColor(data.accent, Number(data.days[week * 7 + day])), cornerRadius: 6 }} layout={{ width: 25, height: 25 }} />
            ))}
          </View>
        ))}
      </View>
      <View layout={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' }}>
        <View layout={{ flexDirection: 'column', gap: 2 }}>
          <Text fontSize={44} fontWeight="bold" color={running ? bright : '#FFFFFF'}>{data.endsAt === null ? `${data.today}m` : remaining(data.endsAt, now)}</Text>
          <Text fontSize={14} fontWeight="medium" color="#8B919E">{running ? 'in focus' : 'today'}</Text>
        </View>
        <View style={{ background: running ? '#2A2E37' : accents[data.accent][2], cornerRadius: 24 }} layout={{ width: 168, height: 48, alignItems: 'center', justifyContent: 'center' }} gestureRecognizers={toggle}>
          <Text fontSize={16} fontWeight="semibold" color="#FFFFFF">{running ? 'Finish session' : 'Start session'}</Text>
        </View>
      </View>
    </View>
  )
}
