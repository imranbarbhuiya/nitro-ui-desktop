import { describe, expect, test } from 'bun:test'
import { appLogPredicate, appOutputPath, formatAppLogLine } from '../src/appLogs'
import { notMacOS } from './macosOnly'

describe('app logs', () => {
  test('predicate selects what the app binary logs, without Nitro internals', () => {
    const own =
      'processImagePath == "/Apps/My App.app/Contents/MacOS/MyApp" AND senderImagePath BEGINSWITH "/Apps/My App.app/Contents/MacOS/" ' +
      'AND NOT (subsystem == "com.margelo.nitro" AND messageType < 16)'
    const executable = '/Apps/My App.app/Contents/MacOS/MyApp'
    expect(appLogPredicate(executable, { javaScript: true })).toBe(own)
    // The dev server prints the console output itself.
    expect(appLogPredicate(executable, { javaScript: false })).toBe(`${own} AND category != "JavaScript"`)
  })

  test('formats JS console and native lines', () => {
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

  test.skipIf(notMacOS)('app output goes to one file per configuration under .nitro/macos/logs', () => {
    expect(appOutputPath('/app', false)).toBe('/app/.nitro/macos/logs/debug.log')
    expect(appOutputPath('/app', true)).toBe('/app/.nitro/macos/logs/release.log')
  })
})
