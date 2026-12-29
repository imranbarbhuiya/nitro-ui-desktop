import { createElement, type ComponentType } from 'react'
import { createDesktopWindow, type DesktopWindow, type DesktopWindowOptions } from 'nitro-ui-desktop'

/** A window with `Content` that the native self-test opens and closes through a bridge. */
export function fixtureWindow(options: DesktopWindowOptions, Content: ComponentType) {
  let window: DesktopWindow | undefined
  return {
    current: () => window,
    open: () => {
      window = createDesktopWindow(options, () => createElement(Content))
      return 'ok'
    },
    close: () => {
      window?.destroy()
      window = undefined
      return 'ok'
    },
  }
}
