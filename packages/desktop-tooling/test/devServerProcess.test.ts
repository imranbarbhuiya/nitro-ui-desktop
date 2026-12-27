import { afterEach, describe, expect, spyOn, test } from 'bun:test'
import { labelDevServerLogs } from '../src/bundlerOverride'
import { FORWARDED_SIGNALS, stopOnSignals } from '../src/run'

describe('stopOnSignals', () => {
  test('sends the child one SIGTERM, whatever signals come and however many', () => {
    const before = FORWARDED_SIGNALS.map((signal) => process.listenerCount(signal))
    const sent: NodeJS.Signals[] = []
    const undo = stopOnSignals({ kill: (signal) => void sent.push(signal) })
    process.emit('SIGINT', 'SIGINT')
    process.emit('SIGTERM', 'SIGTERM')
    process.emit('SIGHUP', 'SIGHUP')
    expect(sent).toEqual(['SIGTERM'])
    undo()
    expect(FORWARDED_SIGNALS.map((signal) => process.listenerCount(signal))).toEqual(before)
  })
})

describe('labelDevServerLogs', () => {
  const original = console.log
  afterEach(() => {
    console.log = original
  })

  test('names the desktop platform in console lines, and leaves other output alone', () => {
    const log = spyOn(console, 'log').mockImplementation(() => {})
    labelDevServerLogs('windows')
    console.log('[JS ios] info: hello [JS ios]')
    console.log('Bundled in 20 ms', { modules: 3 })
    console.log(42)
    expect(log.mock.calls).toEqual([['[JS windows] info: hello [JS ios]'], ['Bundled in 20 ms', { modules: 3 }], [42]])
  })
})
