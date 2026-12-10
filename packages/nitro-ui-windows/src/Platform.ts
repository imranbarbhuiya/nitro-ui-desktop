import { Platform as CorePlatform } from 'nitro-ui-core'

export type PlatformOS = 'ios' | 'android' | 'windows'

export interface WindowsPlatform {
  /** The platform the app runs on. Replaced with `'windows'` in Windows bundles. */
  readonly OS: PlatformOS
  /**
   * Returns the value for the current platform.
   * On Windows, returns `windows` when provided and falls back to `ios` otherwise.
   */
  select<IOS, Android>(values: { ios: IOS; android: Android }): IOS | Android
  select<IOS, Android, Windows>(values: { ios: IOS; android: Android; windows: Windows }): IOS | Android | Windows
  select<IOS, Android, Windows>(values: { ios: IOS; android: Android; windows?: Windows }): IOS | Android | Windows
}

function readCoreOS(): PlatformOS {
  const value: string = CorePlatform.OS
  if (value === 'windows') return 'windows'
  if (value === 'android') return 'android'
  return 'ios'
}

function selectPlatform<IOS, Android>(values: { ios: IOS; android: Android }): IOS | Android
function selectPlatform<IOS, Android, Windows>(values: { ios: IOS; android: Android; windows: Windows }): IOS | Android | Windows
function selectPlatform<IOS, Android, Windows>(values: { ios: IOS; android: Android; windows?: Windows }): IOS | Android | Windows
function selectPlatform<IOS, Android, Windows>(values: { ios: IOS; android: Android; windows?: Windows }): IOS | Android | Windows {
  const os = readCoreOS()
  if (os === 'windows') {
    if (values.windows !== undefined) {
      return values.windows
    }
    return values.ios
  }
  return CorePlatform.select(values)
}

export const Platform: WindowsPlatform = {
  get OS(): PlatformOS {
    return readCoreOS()
  },
  select: selectPlatform,
}
