import type { ViewController, Window } from 'nitro-ui-renderer'

let currentWindow: Window | undefined
let currentController: ViewController | undefined

export function setHostWindow(window: Window, controller: ViewController): void {
  currentWindow = window
  currentController = controller
}

export function getHostWindow(): Window | undefined {
  return currentWindow
}

export function getHostController(): ViewController | undefined {
  return currentController
}
