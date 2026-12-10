import { describe, expect, test } from 'bun:test'
import { rewriteSpecForWindows } from '../src/specRewrite'

const options = { fileName: 'Label.nitro.ts', cxxLibName: 'NitroUIRenderer' }

describe('rewriteSpecForWindows', () => {
  test('replaces both platform decorators with one C++ @Android decorator', () => {
    const source = `import { Android, iOS, type HybridObject } from 'nitro-core'

/** A label. */
@iOS({ language: 'swift', implementation: { className: 'HybridLabel' } })
@Android({ language: 'kotlin', implementation: { className: 'HybridLabel' } })
export declare class Label implements HybridObject {
  text: string
}
`
    const result = rewriteSpecForWindows(source, options)
    expect(result.code).toBe(`import { Android, iOS, type HybridObject } from 'nitro-core'

/** A label. */
@Android({ language: 'c++', implementation: { className: 'HybridLabel', include: '<NitroUIRenderer/HybridLabel.hpp>' } })
export declare class Label implements HybridObject {
  text: string
}
`)
    expect(result.classes).toEqual([
      {
        name: 'Label',
        implementation: 'HybridLabel',
        decorator: "@Android({ language: 'c++', implementation: { className: 'HybridLabel', include: '<NitroUIRenderer/HybridLabel.hpp>' } })",
      },
    ])
  })

  test('uses the local names of aliased decorator imports', () => {
    const source = `import { iOS as Apple, Android as Droid } from 'nitro-core'
@Apple({ language: 'swift' })
@Droid({ language: 'kotlin' })
export declare class Label {}
`
    const result = rewriteSpecForWindows(source, options)
    expect(result.code).toContain("@Droid({ language: 'c++', implementation: { className: 'HybridLabel'")
    expect(result.code).not.toContain('@Apple')
  })

  test('treats the Apple decorator as iOS', () => {
    const source = `import { Android, Apple } from 'nitro-core'
@Apple({ language: 'swift', implementation: { className: 'HybridAppleLabel' } })
@Android({ language: 'kotlin', implementation: { className: 'HybridDroidLabel' } })
export declare class Label {}
`
    const result = rewriteSpecForWindows(source, options)
    expect(result.code).not.toContain('@Apple')
    expect(result.classes[0]?.implementation).toBe('HybridAppleLabel')
  })

  test('adds the Android import when the spec only targets iOS', () => {
    const source = `import { iOS, type HybridObject } from 'nitro-core'
@iOS({ language: 'swift', implementation: { className: 'HybridAppleOnly' } })
export declare class AppleOnly implements HybridObject {}
`
    const result = rewriteSpecForWindows(source, options)
    expect(result.code.startsWith("import { Android, iOS, type HybridObject } from 'nitro-core'")).toBe(true)
    expect(result.classes[0]?.implementation).toBe('HybridAppleOnly')
  })

  test('keeps the C++ options and leaves abstract specs without an implementation', () => {
    const source = `import { Android, iOS, type HybridObject } from 'nitro-core'
@iOS({ language: 'swift', allowMultipleImplementations: true, allowInheritance: true })
@Android({ language: 'kotlin', allowMultipleImplementations: true, allowInheritance: true })
export declare class View implements HybridObject {}
`
    const result = rewriteSpecForWindows(source, { fileName: 'View.nitro.ts', cxxLibName: 'NitroUIRenderer' })
    expect(result.code).toContain("@Android({ language: 'c++', allowMultipleImplementations: true, allowInheritance: true })")
    expect(result.classes[0]?.implementation).toBeUndefined()
  })

  test('drops Swift- and Kotlin-only options and reports them', () => {
    const source = `import { Android, iOS } from 'nitro-core'
@iOS({ language: 'swift', protocolConformances: ['UIViewRepresentable'] })
@Android({ language: 'kotlin', implementedInterfaces: ['android.view.View'] })
export declare class Label {}
`
    const result = rewriteSpecForWindows(source, options)
    expect(result.code).not.toContain('protocolConformances')
    expect(result.code).not.toContain('implementedInterfaces')
    expect(result.classes[0]?.dropped).toEqual(['implementedInterfaces', 'protocolConformances'])
  })

  test('falls back to Hybrid<Class> when neither decorator names a class', () => {
    const source = `import { Android } from 'nitro-core'
@Android({ language: 'kotlin' })
export declare class Timers {}
`
    expect(rewriteSpecForWindows(source, { fileName: 'Timers.nitro.ts', cxxLibName: 'NitroUICore' }).classes[0]?.implementation).toBe('HybridTimers')
  })

  test('rejects options it does not know', () => {
    const source = `import { Android } from 'nitro-core'
@Android({ language: 'kotlin', somethingNew: true })
export declare class Label {}
`
    expect(() => rewriteSpecForWindows(source, options)).toThrow(/somethingNew/)
  })

  test('rejects decorators that disagree on a C++ option', () => {
    const source = `import { Android, iOS } from 'nitro-core'
@iOS({ language: 'swift', allowInheritance: true })
@Android({ language: 'kotlin', allowInheritance: false })
export declare class Label {}
`
    expect(() => rewriteSpecForWindows(source, options)).toThrow(/allowInheritance/)
  })

  test('leaves files without platform decorators unchanged', () => {
    const source = `export interface Point { x: number; y: number }\n`
    expect(rewriteSpecForWindows(source, options)).toEqual({ code: source, classes: [] })
  })

  test('ignores decorators of the same name imported from elsewhere', () => {
    const source = `import { Android } from './not-nitro'
@Android({ language: 'kotlin' })
export declare class Label {}
`
    expect(rewriteSpecForWindows(source, options).classes).toEqual([])
  })
})
