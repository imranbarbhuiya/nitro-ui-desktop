import { Application as CoreApplication } from 'nitro-ui-core'
import { Linking } from 'nitro-links'
import type { Window, WindowScene } from 'nitro-ui-renderer'
import { Fonts } from 'nitro-ui-renderer/hybrids'

interface AppStateBridge {
  /** The states and URLs reported since the last call, and the current states. */
  take(): string
  /** Makes the window's closed listener throw, which the native check sees even though the runtime goes with the window. */
  reportClosed(): void
  fonts(name: string): string
  /** Asks which URLs an app can open; `take` returns the answers. */
  checkLinks(urls: string[]): void
}

declare global {
  var __nitroAppState: AppStateBridge | undefined
}

/** Records what the scene and the app report, for `SelfTestRunner+AppState.swift`. */
export function installAppStateChecks(scene: WindowScene, window: Window): void {
  let sceneStates: string[] = []
  let appStates: string[] = []
  let urls: string[] = []
  const links: Record<string, boolean | string> = {}
  scene.addOnActivationStateChangedListener((state) => sceneStates.push(state))
  scene.addOnOpenURLListener((url) => urls.push(url))
  CoreApplication.addOnStateChangedListener((state) => appStates.push(state))
  globalThis.__nitroAppState = {
    take: () => {
      const report = JSON.stringify({
        scene: scene.activationState,
        app: CoreApplication.state,
        sceneStates: sceneStates,
        appStates: appStates,
        urls: urls,
        links: links,
      })
      sceneStates = []
      appStates = []
      urls = []
      return report
    },
    reportClosed: () => {
      window.addOnClosedListener(() => {
        throw new Error('NITRO_WINDOW_CLOSED_CHECK')
      })
    },
    fonts: (name) => {
      const before = Fonts.hasFont(name)
      Fonts.expectFont(name)
      Fonts.rejectFont(name, `NITRO_FONT_CHECK ${name}`)
      return `${before},${Fonts.hasFont(name)}`
    },
    checkLinks: (candidates) => {
      for (const url of candidates) {
        Linking.canOpenURL(url).then(
          (canOpen) => { links[url] = canOpen },
          (error: unknown) => { links[url] = String(error) },
        )
      }
    },
  }
}
