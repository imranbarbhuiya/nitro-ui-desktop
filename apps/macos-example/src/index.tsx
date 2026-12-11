// Ahead of nitro-ui-runtime on purpose: see the module.
import './checks/earlyGlobals'
import 'nitro-ui-runtime'
import { createElement } from 'react'
import { Application, renderRoot, ViewController, Window } from 'nitro-ui-renderer'
import { App } from './App'
import { setHostWindow } from './checks/hostContext'

Application.registerRoot((scene) => {
  const controller = new ViewController()
  controller.view.setBackgroundColor(0xffffffff)
  const window = new Window(scene, controller)
  setHostWindow(window, controller)
  renderRoot(createElement(App), controller)
  return window
})
