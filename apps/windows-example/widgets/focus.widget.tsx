import { Box, Column, DateText, defineWidget, Icon, Row, Spacer, Text, Widgets } from 'nitro-ui-widgets'
import { accents, dayColor, initialFocus, isFocusData, weeks, type Accent, type FocusData } from '../src/focusData'

function Streak({ accent, label }: { accent: Accent; label: string }) {
  return (
    <Row spacing={5}>
      <Icon image={{ sfSymbol: 'flame.fill' }} size={14} color={accents[accent][3]} />
      <Text size={13} weight="semibold" color="#FFFFFF">{label}</Text>
    </Row>
  )
}

/** The running session's countdown, or the minutes focused today. */
function Session({ data: { accent, today, endsAt }, size }: { data: FocusData; size: number }) {
  return (
    <Column alignment="start" spacing={0}>
      {endsAt === null
        ? <Text size={size} weight="bold" color="#FFFFFF">{`${today}m`}</Text>
        : <DateText date={new Date(endsAt)} format="timer" size={size} weight="bold" color={accents[accent][3]} />}
      <Text size={12} weight="medium" color="#8B919E">{endsAt === null ? 'today' : 'in focus'}</Text>
    </Column>
  )
}

/** One column per week, the newest on the right. */
function Weeks({ data: { accent, days }, count, width }: { data: FocusData; count: number; width: number }) {
  const cell = (width - (count - 1) * 3) / count
  return (
    <Row spacing={3}>
      {Array.from({ length: count }, (_, week) => (
        <Column key={week} spacing={3}>
          {Array.from({ length: 7 }, (_, day) => (
            <Box key={day} width={cell} height={cell} cornerRadius={cell / 4} background={dayColor(accent, Number(days[(weeks - count + week) * 7 + day]))} />
          ))}
        </Column>
      ))}
    </Row>
  )
}

function LastWeek({ data: { accent, days }, step }: { data: FocusData; step: number }) {
  return (
    <Row alignment="bottom" spacing={6}>
      {[...days.slice(-7)].map(Number).map((level, day) => (
        <Box key={day} width={14} height={14 + level * step} cornerRadius={5} background={dayColor(accent, level)} />
      ))}
    </Row>
  )
}

const margins = 32

export default defineWidget<FocusData>({
  kind: 'focus',
  displayName: 'Focus',
  description: 'Your streak, and the session that is running.',
  families: ['small', 'medium', 'large'],
  background: '#14161B',
  placeholder: initialFocus,
  timeline() {
    const stored = Widgets.getData('focus')
    return { entries: [{ date: new Date(), data: isFocusData(stored) ? stored : initialFocus }], refresh: 'never' }
  },
  render(data, { family, size }) {
    const width = size.width - margins
    if (family === 'small') {
      return (
        <Row fillWidth fillHeight alignment="bottom">
          <Column alignment="start" fillHeight>
            <Streak accent={data.accent} label={`${data.streak} days`} />
            <Spacer />
            <Session data={data} size={30} />
          </Column>
          <Spacer />
          <LastWeek data={data} step={14} />
        </Row>
      )
    }
    return (
      <Column alignment="start" fillWidth fillHeight justify="top">
        <Streak accent={data.accent} label={`${data.streak} day streak`} />
        <Spacer />
        <Weeks data={data} count={weeks} width={width} />
        <Spacer />
        <Row fillWidth alignment="bottom">
          <Session data={data} size={family === 'large' ? 44 : 30} />
          <Spacer />
          <LastWeek data={data} step={family === 'large' ? 18 : 8} />
        </Row>
      </Column>
    )
  },
})
