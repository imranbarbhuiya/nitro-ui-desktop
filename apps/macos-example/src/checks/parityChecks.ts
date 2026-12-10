import { Linking } from 'nitro-links'
import { Keyboard } from 'nitro-ui-renderer'
import { getHostWindow } from './hostContext'

export interface ParityScreenActions {
  pushDetail: () => void
  pushHiddenHeader: () => void
  openSheet: () => void
  goBack: () => void
  startAnimatedPropsTest: () => string
  stopAnimatedPropsTest: () => string
}

export interface ParityTestBridge {
  showSplash: (name: string) => string
  hideSplash: () => string
  dismissKeyboard: (keepFocus: boolean) => void
  getKeyboardDismissResult: () => string
  startAnimatedPropsTest: () => string
  stopAnimatedPropsTest: () => string
  pushDetail: () => void
  pushHiddenHeader: () => void
  openSheet: () => void
  goBack: () => void
  /** `Linking.openURL` from the `nitro-links` package. */
  openURL: (url: string) => Promise<void>
}

declare global {
  var __nitroParityBridge: ParityTestBridge | undefined
}

let screenActions: ParityScreenActions = {
  pushDetail: () => {},
  pushHiddenHeader: () => {},
  openSheet: () => {},
  goBack: () => {},
  startAnimatedPropsTest: () => 'error:ParityScreen not mounted',
  stopAnimatedPropsTest: () => 'ok',
}

export function registerParityScreenActions(actions: ParityScreenActions): () => void {
  screenActions = actions
  return () => {
    screenActions = {
      pushDetail: () => {},
      pushHiddenHeader: () => {},
      openSheet: () => {},
      goBack: () => {},
      startAnimatedPropsTest: () => 'error:ParityScreen not mounted',
      stopAnimatedPropsTest: () => 'ok',
    }
  }
}

export function installParityTestBridge(): void {
  let keyboardDismissResult = ''

  globalThis.__nitroParityBridge = {
    showSplash: (name: string) => {
      const windowRef = getHostWindow()
      if (windowRef === undefined) {
        return 'error:missing host window'
      }
      try {
        windowRef.showSplashScreen(name)
        return 'ok'
      } catch (error: unknown) {
        return `error:${String(error)}`
      }
    },

    hideSplash: () => {
      const windowRef = getHostWindow()
      if (windowRef === undefined) {
        return 'error:missing host window'
      }
      try {
        windowRef.hideSplashScreen()
        return 'ok'
      } catch (error: unknown) {
        return `error:${String(error)}`
      }
    },

    dismissKeyboard: (keepFocus: boolean) => {
      keyboardDismissResult = ''
      void Keyboard.dismiss({ animated: false, keepFocus: keepFocus }).then(
        () => {
          keyboardDismissResult = 'resolved'
        },
        (error: unknown) => {
          keyboardDismissResult = `error:${String(error)}`
        },
      )
    },

    getKeyboardDismissResult: () => keyboardDismissResult,

    startAnimatedPropsTest: () => screenActions.startAnimatedPropsTest(),
    stopAnimatedPropsTest: () => screenActions.stopAnimatedPropsTest(),
    pushDetail: () => {
      screenActions.pushDetail()
    },
    pushHiddenHeader: () => {
      screenActions.pushHiddenHeader()
    },
    openSheet: () => {
      screenActions.openSheet()
    },
    goBack: () => {
      screenActions.goBack()
    },
    openURL: (url: string) => Linking.openURL(url),
  }
}
