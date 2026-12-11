// The part of nitro-ui-harness's API that the networking tests in this folder use: describe, it, beforeAll, afterAll
// and a Jest-style expect. The harness itself has no Windows loader yet, so the native self-test
// (windows/native/SelfTest.cpp) runs these tests in the example app and reports each one as its own check.

type TestFunction = () => unknown
type Hook = () => unknown

interface TestCase {
  name: string
  run: TestFunction
  timeout: number
  suite: Suite
}

interface Suite {
  name: string
  beforeAll: Hook[]
  afterAll: Hook[]
  tests: TestCase[]
}

export interface TestResult {
  name: string
  passed: boolean
  detail: string
  milliseconds: number
}

/** The shortest time a test gets: the hosted runner is slower than a desktop and these tests talk to a local server. */
const MINIMUM_TIMEOUT = 30_000

const suites: Suite[] = []
let current: Suite | undefined

export function describe(name: string, body: () => void): void {
  const suite: Suite = { name: name, beforeAll: [], afterAll: [], tests: [] }
  suites.push(suite)
  const previous = current
  current = suite
  try {
    body()
  } finally {
    current = previous
  }
}

function currentSuite(): Suite {
  if (current === undefined) throw new Error('Tests and hooks must be declared inside describe().')
  return current
}

export function it(name: string, run: TestFunction, timeout?: number): void {
  const suite = currentSuite()
  suite.tests.push({ name: name, run: run, timeout: Math.max(timeout ?? 0, MINIMUM_TIMEOUT), suite: suite })
}

export function beforeAll(hook: Hook): void {
  currentSuite().beforeAll.push(hook)
}

export function afterAll(hook: Hook): void {
  currentSuite().afterAll.push(hook)
}

function describeError(error: unknown): string {
  if (error instanceof Error) return `${error.name}: ${error.message}`
  return String(error)
}

function withTimeout(run: () => unknown, milliseconds: number, label: string): Promise<void> {
  return new Promise<void>((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error(`${label} did not finish within ${milliseconds} ms`)), milliseconds)
    Promise.resolve()
      .then(run)
      .then(
        () => {
          clearTimeout(timer)
          resolve()
        },
        (error: unknown) => {
          clearTimeout(timer)
          reject(error)
        },
      )
  })
}

/** Runs every declared test in order, suite by suite, calling `onResult` after each. */
export async function runAll(onResult: (result: TestResult) => void): Promise<void> {
  for (const suite of suites) {
    let setupError: unknown
    for (const hook of suite.beforeAll) {
      try {
        await withTimeout(hook, MINIMUM_TIMEOUT, 'beforeAll')
      } catch (error) {
        setupError = error
        break
      }
    }
    for (const test of suite.tests) {
      const name = `${suite.name} › ${test.name}`
      const started = Date.now()
      if (setupError !== undefined) {
        onResult({ name: name, passed: false, detail: `beforeAll failed: ${describeError(setupError)}`, milliseconds: 0 })
        continue
      }
      try {
        await withTimeout(test.run, test.timeout, 'the test')
        onResult({ name: name, passed: true, detail: '', milliseconds: Date.now() - started })
      } catch (error) {
        onResult({ name: name, passed: false, detail: describeError(error), milliseconds: Date.now() - started })
      }
    }
    for (const hook of suite.afterAll) {
      try {
        await withTimeout(hook, MINIMUM_TIMEOUT, 'afterAll')
      } catch (error) {
        onResult({ name: `${suite.name} › afterAll`, passed: false, detail: describeError(error), milliseconds: 0 })
      }
    }
  }
}

export function declaredTestCount(): number {
  return suites.reduce((total, suite) => total + suite.tests.length, 0)
}

// ------------------------------------------------------------------------------------------------------------ expect

abstract class AsymmetricMatcher {
  abstract asymmetricMatch(actual: unknown): boolean
  abstract toString(): string
}

class ObjectContaining extends AsymmetricMatcher {
  constructor(private readonly expected: Record<string, unknown>) {
    super()
  }
  asymmetricMatch(actual: unknown): boolean {
    return matchesObject(actual, this.expected)
  }
  toString(): string {
    return `ObjectContaining(${show(this.expected)})`
  }
}

class StringContaining extends AsymmetricMatcher {
  constructor(private readonly expected: string) {
    super()
  }
  asymmetricMatch(actual: unknown): boolean {
    return typeof actual === 'string' && actual.includes(this.expected)
  }
  toString(): string {
    return `StringContaining(${JSON.stringify(this.expected)})`
  }
}

function show(value: unknown): string {
  if (value instanceof AsymmetricMatcher) return value.toString()
  if (value instanceof ArrayBuffer) return `ArrayBuffer(${value.byteLength})`
  if (ArrayBuffer.isView(value)) return `${value.constructor.name}(${value.byteLength})`
  if (typeof value === 'string') return JSON.stringify(value.length > 200 ? `${value.slice(0, 200)}…` : value)
  if (value instanceof Error) return `${value.name}: ${value.message}`
  try {
    const text = JSON.stringify(value)
    if (text === undefined) return String(value)
    return text.length > 300 ? `${text.slice(0, 300)}…` : text
  } catch {
    return String(value)
  }
}

function isObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null
}

function equals(actual: unknown, expected: unknown): boolean {
  if (expected instanceof AsymmetricMatcher) return expected.asymmetricMatch(actual)
  if (Object.is(actual, expected)) return true
  if (!isObject(actual) || !isObject(expected)) return false
  if (Array.isArray(actual) !== Array.isArray(expected)) return false
  if (Array.isArray(actual) && Array.isArray(expected)) {
    return actual.length === expected.length && actual.every((item, index) => equals(item, expected[index]))
  }
  if (actual instanceof ArrayBuffer && expected instanceof ArrayBuffer) {
    return equals(Array.from(new Uint8Array(actual)), Array.from(new Uint8Array(expected)))
  }
  const keys = (object: Record<string, unknown>) => Object.keys(object).filter((key) => object[key] !== undefined)
  const actualKeys = keys(actual)
  const expectedKeys = keys(expected)
  return actualKeys.length === expectedKeys.length && expectedKeys.every((key) => equals(actual[key], expected[key]))
}

function matchesObject(actual: unknown, expected: Record<string, unknown>): boolean {
  if (!isObject(actual)) return false
  return Object.keys(expected).every((key) => {
    const want = expected[key]
    const have = actual[key]
    if (want instanceof AsymmetricMatcher) return want.asymmetricMatch(have)
    if (isObject(want) && !Array.isArray(want) && !(want instanceof ArrayBuffer)) return matchesObject(have, want)
    return equals(have, want)
  })
}

function propertyAt(value: unknown, path: string | string[]): { found: boolean; value: unknown } {
  const keys = Array.isArray(path) ? path : path.split('.')
  let target: unknown = value
  for (const key of keys) {
    if (target === null || target === undefined || !(key in Object(target))) return { found: false, value: undefined }
    target = (target as Record<string, unknown>)[key]
  }
  return { found: true, value: target }
}

type Constructor = abstract new (...args: never[]) => unknown

class Matchers {
  constructor(
    private readonly actual: unknown,
    private readonly negated = false,
  ) {}

  get not(): Matchers {
    return new Matchers(this.actual, !this.negated)
  }

  private check(passed: boolean, description: string): void {
    if (passed === this.negated) {
      throw new Error(`expected ${show(this.actual)} ${this.negated ? 'not ' : ''}${description}`)
    }
  }

  toBe(expected: unknown): void {
    this.check(Object.is(this.actual, expected), `to be ${show(expected)}`)
  }
  toEqual(expected: unknown): void {
    this.check(equals(this.actual, expected), `to equal ${show(expected)}`)
  }
  toMatchObject(expected: Record<string, unknown>): void {
    this.check(matchesObject(this.actual, expected), `to match ${show(expected)}`)
  }
  toBeNull(): void {
    this.check(this.actual === null, 'to be null')
  }
  toBeInstanceOf(expected: Constructor): void {
    this.check(this.actual instanceof expected, `to be an instance of ${expected.name}`)
  }
  toBeGreaterThan(expected: number): void {
    this.check((this.actual as number) > expected, `to be greater than ${expected}`)
  }
  toBeGreaterThanOrEqual(expected: number): void {
    this.check((this.actual as number) >= expected, `to be at least ${expected}`)
  }
  toBeLessThan(expected: number): void {
    this.check((this.actual as number) < expected, `to be less than ${expected}`)
  }
  toBeLessThanOrEqual(expected: number): void {
    this.check((this.actual as number) <= expected, `to be at most ${expected}`)
  }
  toContain(expected: unknown): void {
    const actual = this.actual
    const contains = typeof actual === 'string' ? actual.includes(String(expected)) : Array.isArray(actual) && actual.includes(expected)
    this.check(contains, `to contain ${show(expected)}`)
  }
  toHaveLength(expected: number): void {
    this.check(isObject(this.actual) || typeof this.actual === 'string' ? (this.actual as { length: number }).length === expected : false, `to have length ${expected}`)
  }
  toMatch(expected: RegExp | string): void {
    const actual = String(this.actual)
    this.check(typeof expected === 'string' ? actual.includes(expected) : expected.test(actual), `to match ${String(expected)}`)
  }
  toHaveProperty(path: string | string[], ...value: unknown[]): void {
    const property = propertyAt(this.actual, path)
    const passed = property.found && (value.length === 0 || equals(property.value, value[0]))
    this.check(passed, `to have property ${show(path)}${value.length === 0 ? '' : ` = ${show(value[0])}`}${property.found ? ` (it is ${show(property.value)})` : ''}`)
  }
  toThrow(expected?: Constructor | string | RegExp): void {
    let thrown: unknown
    let threw = false
    try {
      ;(this.actual as () => unknown)()
    } catch (error) {
      threw = true
      thrown = error
    }
    let passed = threw
    if (threw && expected !== undefined) {
      const message = thrown instanceof Error ? thrown.message : String(thrown)
      if (typeof expected === 'string') passed = message.includes(expected)
      else if (expected instanceof RegExp) passed = expected.test(message)
      else passed = thrown instanceof expected
    }
    if (passed === this.negated) {
      throw new Error(`expected the function ${this.negated ? 'not ' : ''}to throw${expected === undefined ? '' : ` ${typeof expected === 'function' ? expected.name : String(expected)}`}${threw ? `; it threw ${show(thrown)}` : ''}`)
    }
  }
}

export const expect = Object.assign((actual: unknown) => new Matchers(actual), {
  objectContaining: (expected: Record<string, unknown>) => new ObjectContaining(expected),
  stringContaining: (expected: string) => new StringContaining(expected),
})
