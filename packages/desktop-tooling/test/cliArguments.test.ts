import { expect, test } from 'bun:test'
import { parseJobs, parsePort } from '../src/cliArguments'

test('--jobs takes a positive integer', () => {
  expect(parseJobs(undefined)).toBeUndefined()
  expect(parseJobs('4')).toBe(4)
  for (const value of ['0', '-2', 'abc', '1.5']) expect(() => parseJobs(value)).toThrow(`Invalid --jobs value "${value}".`)
})

test('--port takes decimal digits from 1 to 65535', () => {
  expect(parsePort(undefined)).toBeUndefined()
  expect(parsePort('1')).toBe(1)
  expect(parsePort('65535')).toBe(65535)
  for (const value of ['0', '65536', '-1', '0x50', '1e3', '80.0', 'eighty', '']) expect(() => parsePort(value)).toThrow(`Invalid --port "${value}".`)
})
