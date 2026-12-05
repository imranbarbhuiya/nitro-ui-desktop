import { describe, expect, test } from 'bun:test'
import { appLogPredicate, appOutputPath, formatAppLogLine } from '../src/appLogs'

describe('app logs', () => {
  test('predicate selects the app binary and errors from frameworks it loads', () => {
    expect(appLogPredicate('/Apps/My App.app/Contents/MacOS/MyApp')).toBe(
      'processImagePath == "/Apps/My App.app/Contents/MacOS/MyApp" AND (senderImagePath BEGINSWITH "/Apps/My App.app/Contents/MacOS/" OR ' +
        '(messageType >= 16 AND NOT (subsystem == "com.apple.appintents" OR eventMessage BEGINSWITH "Error registering app with AppIntents framework")))',
    )
  })

  test('formats JS console and native lines like the NitroUI dev server', () => {
    const js = JSON.stringify({ messageType: 'Info', category: 'JavaScript', eventMessage: 'CROSS_PLATFORM_READY os=macos', subsystem: 'com.example.app' })
    expect(formatAppLogLine(js)).toBe('[JS] info CROSS_PLATFORM_READY os=macos')
    const native = JSON.stringify({ messageType: 'Error', category: 'Layout', eventMessage: 'Unable to satisfy constraints' })
    expect(formatAppLogLine(native)).toBe('[macOS] error Unable to satisfy constraints')
  })

  test('skips the stream banner and malformed lines', () => {
    expect(formatAppLogLine('Filtering the log data using "processImagePath == ..."')).toBeUndefined()
    expect(formatAppLogLine('{not json')).toBeUndefined()
    expect(formatAppLogLine(JSON.stringify({ messageType: 'Info' }))).toBeUndefined()
  })

  test('app output goes to one file per configuration under .nitro/macos/logs', () => {
    expect(appOutputPath('/app', false)).toBe('/app/.nitro/macos/logs/debug.log')
    expect(appOutputPath('/app', true)).toBe('/app/.nitro/macos/logs/release.log')
  })
})
