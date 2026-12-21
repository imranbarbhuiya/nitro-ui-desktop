import { type ReactNode, useEffect, useState } from 'react'
import { Text, View } from 'nitro-ui-renderer'
import { probeActions } from './probeState'
import { useExampleTheme } from './theme'

const black = '#000000'

/** A `boxShadow` entry, as the View style takes it. */
type BoxShadow = { offsetX: number; offsetY: number; blurRadius?: number; spreadDistance?: number; color: string; inset?: boolean }

/**
 * A fixture for the self-test's pixel checks: a box on white with its tag under it. The self-test finds the tag's label
 * and reads the box (the column's first child) from the composed window.
 */
function Fixture({ tag, children }: { tag: string; children: ReactNode }) {
  return (
    <View layout={{ flexDirection: 'column', alignItems: 'center', gap: 28 }}>
      {children}
      <Text fontSize={10} color="#475569">
        {tag}
      </Text>
    </View>
  )
}

/**
 * Box shadows: the macOS example's card (VisualsAnimScreen: soft, multiple with spread, inset, and on a translucent
 * background), then fixtures on white that the self-test samples: a blur's falloff, an offset, a spread around rounded
 * corners, an inset shadow under a child, a shadow outside a clipping view, the box's own area left clear, and a shadow
 * added to a view that already has children. Probe actions resize, re-round, clear, add and unmount them.
 */
export function ShadowsScreen() {
  const theme = useExampleTheme()
  const [blurWidth, setBlurWidth] = useState(60)
  const [spreadRadius, setSpreadRadius] = useState(10)
  const [offsetShadows, setOffsetShadows] = useState<BoxShadow[]>([{ offsetX: 10, offsetY: 0, blurRadius: 0, spreadDistance: 0, color: black }])
  const [lateShadows, setLateShadows] = useState<BoxShadow[] | undefined>(undefined)
  const [fixturesShown, setFixturesShown] = useState(true)

  useEffect(() => {
    probeActions.shadowsResize = (width = 100) => setBlurWidth(width)
    probeActions.shadowsRadius = (radius = 2) => setSpreadRadius(radius)
    probeActions.shadowsClear = () => setOffsetShadows([])
    probeActions.shadowsAddLate = () => setLateShadows([{ offsetX: 0, offsetY: 0, blurRadius: 0, spreadDistance: 4, color: black }])
    probeActions.shadowsUnmount = () => setFixturesShown(false)
    return () => {
      for (const name of ['shadowsResize', 'shadowsRadius', 'shadowsClear', 'shadowsAddLate', 'shadowsUnmount']) {
        delete probeActions[name]
      }
    }
  }, [])

  return (
    <View style={{ background: theme.canvas }} layout={{ flex: 1, padding: 20, gap: 14 }}>
      <View style={{ background: theme.card, cornerRadius: 12, borderColor: theme.border }} layout={{ padding: 14, gap: 12, borderWidth: 1 }}>
        <Text fontSize={16} fontWeight="bold" color={theme.textStrong}>
          Box Shadows (Outset, Spread, Inset & Multi-Shadow)
        </Text>
        <View layout={{ flexDirection: 'row', gap: 24, paddingVertical: 8, paddingHorizontal: 10 }}>
          <View
            style={{
              background: theme.card,
              cornerRadius: 14,
              boxShadow: [{ offsetX: 0, offsetY: 8, blurRadius: 16, spreadDistance: 0, color: '#1e3a8a44' }],
            }}
            layout={{ width: 120, height: 64, justifyContent: 'center', alignItems: 'center' }}
          >
            <Text fontSize={12} fontWeight="semibold" color={theme.textStrong}>
              Outset Soft
            </Text>
          </View>
          <View
            style={{
              background: '#eff6ff',
              cornerRadius: 14,
              boxShadow: [
                { offsetX: 0, offsetY: 4, blurRadius: 10, spreadDistance: 3, color: '#2563eb44' },
                { offsetX: 0, offsetY: 1, blurRadius: 3, spreadDistance: 0, color: '#00000033' },
              ],
            }}
            layout={{ width: 120, height: 64, justifyContent: 'center', alignItems: 'center' }}
          >
            <Text fontSize={12} fontWeight="semibold" color="#1e40af">
              Multi + Spread
            </Text>
          </View>
          <View
            style={{
              background: theme.chip,
              cornerRadius: 14,
              borderColor: theme.border,
              boxShadow: [{ offsetX: 0, offsetY: 3, blurRadius: 8, spreadDistance: 0, color: '#0f172a55', inset: true }],
            }}
            layout={{ width: 120, height: 64, justifyContent: 'center', alignItems: 'center', borderWidth: 1 }}
          >
            <Text fontSize={12} fontWeight="semibold" color={theme.textSecondary}>
              Inset Shadow
            </Text>
          </View>
          <View
            style={{
              background: theme.isDark ? '#1e293b99' : '#ffffff99',
              cornerRadius: 14,
              borderColor: '#94a3b8',
              boxShadow: [{ offsetX: 0, offsetY: 6, blurRadius: 12, spreadDistance: 2, color: '#0f172a44' }],
            }}
            layout={{ width: 132, height: 64, justifyContent: 'center', alignItems: 'center', borderWidth: 1 }}
          >
            <Text fontSize={12} fontWeight="semibold" color={theme.textStrong}>
              Translucent
            </Text>
          </View>
        </View>
      </View>

      {fixturesShown && (
        <View style={{ background: '#ffffff' }} layout={{ flexDirection: 'row', flexWrap: 'wrap', paddingHorizontal: 30, paddingVertical: 24, gap: 44 }}>
          <Fixture tag="sh:blur">
            <View
              style={{ background: '#ffffff', boxShadow: [{ offsetX: 0, offsetY: 0, blurRadius: 8, spreadDistance: 0, color: black }] }}
              layout={{ width: blurWidth, height: 40 }}
            />
          </Fixture>
          <Fixture tag="sh:offset">
            <View style={{ background: '#ffffff', boxShadow: offsetShadows }} layout={{ width: 60, height: 40 }} />
          </Fixture>
          <Fixture tag="sh:spread">
            <View
              style={{ background: '#ffffff', cornerRadius: spreadRadius, boxShadow: [{ offsetX: 0, offsetY: 0, blurRadius: 0, spreadDistance: 6, color: black }] }}
              layout={{ width: 60, height: 40 }}
            />
          </Fixture>
          <Fixture tag="sh:inset">
            <View
              style={{ background: '#ffffff', boxShadow: [{ offsetX: 0, offsetY: 0, blurRadius: 0, spreadDistance: 5, color: black, inset: true }] }}
              layout={{ width: 60, height: 40 }}
            >
              <View style={{ background: '#00c000' }} layout={{ position: 'absolute', left: 0, top: 0, width: 10, height: 10 }} />
            </View>
          </Fixture>
          <Fixture tag="sh:clip">
            <View
              style={{ background: '#ffffff', boxShadow: [{ offsetX: 0, offsetY: 0, blurRadius: 0, spreadDistance: 4, color: black }] }}
              layout={{ width: 60, height: 40, overflow: 'hidden' }}
            >
              <View style={{ background: '#ff0000' }} layout={{ position: 'absolute', left: 40, top: 15, width: 100, height: 10 }} />
            </View>
          </Fixture>
          <Fixture tag="sh:clear">
            <View style={{ boxShadow: [{ offsetX: 6, offsetY: 6, blurRadius: 0, spreadDistance: 0, color: black }] }} layout={{ width: 60, height: 40 }} />
          </Fixture>
          <Fixture tag="sh:late">
            <View style={{ background: '#ffffff', boxShadow: lateShadows }} layout={{ width: 60, height: 40 }}>
              <View style={{ background: '#00c000' }} layout={{ position: 'absolute', left: 0, top: 0, width: 10, height: 10 }} />
            </View>
          </Fixture>
        </View>
      )}
    </View>
  )
}
