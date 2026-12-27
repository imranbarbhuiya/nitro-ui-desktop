// Ahead of nitro-ui-runtime on purpose: see the module.
import './earlyGlobals'
import 'nitro-ui-runtime'
import { createElement } from 'react'
import { Application, renderRoot, ViewController, Window } from 'nitro-ui-renderer'
import { App } from './App'
import { installAppStateProbe } from './appStateProbe'
import { exitIfAsked, exitInRootCallbackIfAsked } from './exitProbe'
import { installSelfTestProbe } from './selfTestProbe'

// The dev loop test's exit mode: exits from here, before the root window exists, or from the root callback (a no-op
// otherwise).
exitIfAsked()

Application.registerRoot((scene) => {
  exitInRootCallbackIfAsked()
  const controller = new ViewController()
  const window = new Window(scene, controller)
  renderRoot(createElement(App), controller)
  installSelfTestProbe(controller)
  installAppStateProbe(scene)
  return window
})
