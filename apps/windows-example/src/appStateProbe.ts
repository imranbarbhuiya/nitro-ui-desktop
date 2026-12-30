import { Linking } from 'nitro-links'
import { Application } from 'nitro-ui-core'
import type { WindowScene } from 'nitro-ui-renderer'
import { Fonts } from 'nitro-ui-renderer/hybrids'
import { probeActions, probeState } from './probeState'

/** URLs the self-test asks `Linking.canOpenURL` about: a web page, a scheme no app has, and what `openURL` refuses. */
const candidates = ['https://example.com', 'nitro-no-app-has-this-scheme://x', 'file:///C:/Windows', 'shell:startup']

/** Records what the app and its scene report, for the native self-test. */
export function installAppStateProbe(scene: WindowScene): void {
  const report = probeState.appState
  report.initialURLs = scene.initialURLs.join('|')
  scene.addOnActivationStateChangedListener((state) => {
    report.sceneStates += `${state},`
  })
  scene.addOnOpenURLListener((url) => {
    report.urls += url
  })
  Application.addOnStateChangedListener((state) => {
    report.appStates += `${state},`
  })
  probeActions.appState = () => {
    report.scene = scene.activationState
    report.app = Application.state
  }
  probeActions.canOpenURLs = () => {
    Promise.all(candidates.map((url) => Linking.canOpenURL(url))).then(
      (answers) => { report.canOpen = answers.join() },
      (error: unknown) => { report.canOpen = String(error) },
    )
  }
  probeActions.expectFont = () => {
    Fonts.expectFont('NitroPendingFont')
    report.hasFont = String(Fonts.hasFont('NitroPendingFont'))
  }
}
