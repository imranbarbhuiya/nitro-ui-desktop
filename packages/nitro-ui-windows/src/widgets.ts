import type { WidgetDeclaration, WidgetFamily } from '#tooling/widgetSource'

/** The Widgets Board's sizes. It has no extra large one, and the accessory families are for the Lock Screen and Apple Watch. */
const boardSizes: ReadonlySet<WidgetFamily> = new Set(['small', 'medium', 'large'])

/** The argument Windows starts the app with to serve its widgets, without a window. */
export const WIDGET_PROVIDER_ARGUMENT = '-NitroUIWidgetProvider'

/** The widgets the Widgets Board can show, each with only the families it has a size for. Warns about the ones it drops. */
export function boardWidgets(declarations: readonly WidgetDeclaration[]): WidgetDeclaration[] {
  const kinds = new Set<string>()
  const widgets: WidgetDeclaration[] = []
  for (const declaration of declarations) {
    if (kinds.has(declaration.kind)) throw new Error(`Two widgets use the kind "${declaration.kind}". Each kind must be unique.`)
    kinds.add(declaration.kind)
    const families = declaration.families.filter((family) => boardSizes.has(family))
    if (families.length === 0) {
      console.warn(`[nitro-ui-windows] Skipping widget "${declaration.kind}": Windows shows only the small, medium and large families.`)
      continue
    }
    widgets.push({ ...declaration, families: families })
  }
  return widgets
}
