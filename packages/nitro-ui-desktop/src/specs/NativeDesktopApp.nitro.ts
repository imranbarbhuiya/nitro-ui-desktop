import { iOS, type HybridObject } from 'nitro-core'
import type {
  ActivationPolicy,
  BounceType,
  DesktopSubscription,
  DisplayInfo,
  LaunchAtLoginStatus,
  PowerEventType,
  SystemPathName,
} from './DesktopTypes'

export * from '#nitro/NativeDesktopApp'

@iOS({ language: 'swift', implementation: { className: 'HybridDesktopApp' } })
export declare class NativeDesktopApp extends HybridObject {
  static setDockBadge(label: string): void
  static getDockBadge(): string
  static bounceDock(type: BounceType): number
  static cancelBounceDock(requestId: number): void

  static hide(): void
  static show(): void
  static activate(): void
  static getActivationPolicy(): ActivationPolicy
  static setActivationPolicy(policy: ActivationPolicy): boolean
  static quit(): void

  static getLaunchAtLoginStatus(): LaunchAtLoginStatus
  static setLaunchAtLogin(enabled: boolean): boolean

  static requestSingleInstanceLock(lockName: string): boolean
  static releaseSingleInstanceLock(): void
  static addOnSecondInstanceListener(listener: (args: string[]) => void): DesktopSubscription

  static addOnOpenFilesListener(listener: (paths: string[]) => void): DesktopSubscription
  static addOnOpenUrlListener(listener: (url: string) => void): DesktopSubscription
  static setShouldQuitHandler(handler?: () => boolean): void

  static addRecentDocument(path: string): void
  static clearRecentDocuments(): void

  static getPath(name: SystemPathName): string
  static getLocale(): string
  static getPreferredLanguages(): string[]
  static isReducedMotionEnabled(): boolean
  static getAccentColor(): number

  static getScreens(): DisplayInfo[]
  static addOnScreensChangedListener(listener: (screens: DisplayInfo[]) => void): DesktopSubscription
  static addOnPowerEventListener(listener: (event: PowerEventType) => void): DesktopSubscription
}
