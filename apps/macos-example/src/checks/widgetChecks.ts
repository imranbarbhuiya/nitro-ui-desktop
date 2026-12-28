import { Widgets } from 'nitro-ui-widgets'

declare global {
  /** Stores data for a widget kind, reads it back, and removes it when asked. For `SelfTestRunner+Widgets.swift`. */
  var __nitroWidgetData: ((kind: string, remove: boolean) => string) | undefined
}

export function installWidgetChecks(): void {
  globalThis.__nitroWidgetData = (kind, remove) => {
    const missing = Widgets.getData(kind)
    Widgets.setData(kind, { text: 'é"\n', list: [1, null] })
    const stored = Widgets.getData(kind)
    if (remove) {
      Widgets.removeData(kind)
      Widgets.removeData(kind)
    }
    return JSON.stringify({ missing: missing === undefined, stored: stored, removed: Widgets.getData(kind) === undefined, appGroup: Widgets.appGroup ?? null })
  }
}
