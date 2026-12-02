import 'nitro-ui-runtime'
import { createElement } from 'react'
import { Application, renderRoot, ViewController, Window } from 'nitro-ui-renderer'
import { App } from './App'

Application.registerRoot((scene) => {
  const controller = new ViewController()
  controller.view.setBackgroundColor(undefined)
  const window = new Window(scene, controller)
  renderRoot(createElement(App), controller)
  return window
})
