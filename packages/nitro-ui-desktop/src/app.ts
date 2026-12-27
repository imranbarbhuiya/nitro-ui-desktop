import { assertDesktopSupported, assertMacOSSupported } from './platform'
import type {
  ActivationPolicy,
  BounceType,
  DesktopSubscription,
  DisplayInfo,
  LaunchAtLoginStatus,
  PowerEventType,
  SystemPathName,
} from './specs/DesktopTypes'
import { NativeDesktopApp } from './specs/NativeDesktopApp.nitro'

export const DesktopApp = {
  /** Sets the Dock badge or Windows taskbar overlay. An empty string clears it. */
  setDockBadge(label: string): void {
    assertDesktopSupported('DesktopApp.setDockBadge')
    NativeDesktopApp.setDockBadge(label)
  },

  /** Returns the current Dock badge or Windows taskbar overlay text. */
  getDockBadge(): string {
    assertDesktopSupported('DesktopApp.getDockBadge')
    return NativeDesktopApp.getDockBadge()
  },

  /** Bounces the Dock icon or flashes the Windows taskbar button and returns the request ID. */
  bounceDock(type: BounceType = 'informational'): number {
    assertDesktopSupported('DesktopApp.bounceDock')
    return NativeDesktopApp.bounceDock(type)
  },

  /** Cancels a Dock bounce or taskbar flash. */
  cancelBounceDock(requestId: number): void {
    assertDesktopSupported('DesktopApp.cancelBounceDock')
    NativeDesktopApp.cancelBounceDock(requestId)
  },

  hide(): void {
    assertDesktopSupported('DesktopApp.hide')
    NativeDesktopApp.hide()
  },

  show(): void {
    assertDesktopSupported('DesktopApp.show')
    NativeDesktopApp.show()
  },

  activate(): void {
    assertDesktopSupported('DesktopApp.activate')
    NativeDesktopApp.activate()
  },

  /** macOS-only: returns the current application activation policy. */
  getActivationPolicy(): ActivationPolicy {
    assertMacOSSupported('DesktopApp.getActivationPolicy')
    return NativeDesktopApp.getActivationPolicy()
  },

  /** macOS-only: changes the application activation policy. */
  setActivationPolicy(policy: ActivationPolicy): boolean {
    assertMacOSSupported('DesktopApp.setActivationPolicy')
    return NativeDesktopApp.setActivationPolicy(policy)
  },

  quit(): void {
    assertDesktopSupported('DesktopApp.quit')
    NativeDesktopApp.quit()
  },

  getLaunchAtLoginStatus(): LaunchAtLoginStatus {
    assertDesktopSupported('DesktopApp.getLaunchAtLoginStatus')
    return NativeDesktopApp.getLaunchAtLoginStatus()
  },

  setLaunchAtLogin(enabled: boolean): boolean {
    assertDesktopSupported('DesktopApp.setLaunchAtLogin')
    return NativeDesktopApp.setLaunchAtLogin(enabled)
  },

  requestSingleInstanceLock(lockName: string): boolean {
    assertDesktopSupported('DesktopApp.requestSingleInstanceLock')
    return NativeDesktopApp.requestSingleInstanceLock(lockName)
  },

  releaseSingleInstanceLock(): void {
    assertDesktopSupported('DesktopApp.releaseSingleInstanceLock')
    NativeDesktopApp.releaseSingleInstanceLock()
  },

  onSecondInstance(listener: (args: string[]) => void): DesktopSubscription {
    assertDesktopSupported('DesktopApp.onSecondInstance')
    return NativeDesktopApp.addOnSecondInstanceListener(listener)
  },

  onOpenFiles(listener: (paths: string[]) => void): DesktopSubscription {
    assertDesktopSupported('DesktopApp.onOpenFiles')
    return NativeDesktopApp.addOnOpenFilesListener(listener)
  },

  onOpenUrl(listener: (url: string) => void): DesktopSubscription {
    assertDesktopSupported('DesktopApp.onOpenUrl')
    return NativeDesktopApp.addOnOpenUrlListener(listener)
  },

  /** Intercepts quit attempts. Return `false` to cancel termination. */
  setShouldQuitHandler(handler?: () => boolean): void {
    assertDesktopSupported('DesktopApp.setShouldQuitHandler')
    NativeDesktopApp.setShouldQuitHandler(handler)
  },

  addRecentDocument(path: string): void {
    assertDesktopSupported('DesktopApp.addRecentDocument')
    NativeDesktopApp.addRecentDocument(path)
  },

  clearRecentDocuments(): void {
    assertDesktopSupported('DesktopApp.clearRecentDocuments')
    NativeDesktopApp.clearRecentDocuments()
  },

  getPath(name: SystemPathName): string {
    assertDesktopSupported('DesktopApp.getPath')
    return NativeDesktopApp.getPath(name)
  },

  getLocale(): string {
    assertDesktopSupported('DesktopApp.getLocale')
    return NativeDesktopApp.getLocale()
  },

  getPreferredLanguages(): string[] {
    assertDesktopSupported('DesktopApp.getPreferredLanguages')
    return NativeDesktopApp.getPreferredLanguages()
  },

  isReducedMotionEnabled(): boolean {
    assertDesktopSupported('DesktopApp.isReducedMotionEnabled')
    return NativeDesktopApp.isReducedMotionEnabled()
  },

  /** Returns the current system accent color packed as `0xRRGGBBAA`. */
  getAccentColor(): number {
    assertDesktopSupported('DesktopApp.getAccentColor')
    return NativeDesktopApp.getAccentColor()
  },

  getScreens(): DisplayInfo[] {
    assertDesktopSupported('DesktopApp.getScreens')
    return NativeDesktopApp.getScreens()
  },

  onScreensChanged(listener: (screens: DisplayInfo[]) => void): DesktopSubscription {
    assertDesktopSupported('DesktopApp.onScreensChanged')
    return NativeDesktopApp.addOnScreensChangedListener(listener)
  },

  onPowerEvent(listener: (event: PowerEventType) => void): DesktopSubscription {
    assertDesktopSupported('DesktopApp.onPowerEvent')
    return NativeDesktopApp.addOnPowerEventListener(listener)
  },
}
