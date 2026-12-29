import { describe, expect, test } from 'bun:test'
import { cxxLibName, type WindowsModule } from '../src/modules'
import { nitrogenOutput, windowsNitroJson } from '../src/nitrogenPass'

const module: WindowsModule = {
  packageName: 'nitro-ui-glass',
  directory: '/app/node_modules/nitro-ui-glass',
  lib: 'NitroGlass',
  namespace: 'glass',
  framework: false,
  nitroJson: {
    cxxNamespace: ['glass'],
    apple: { moduleName: 'NitroGlass' },
    android: { cxxLibName: 'NitroGlass', androidNamespace: ['glass'] },
    ignorePaths: ['lib'],
  },
}

describe('windowsNitroJson', () => {
  test("keeps the Apple block nitrogen requires and the package's C++ library name", () => {
    expect(windowsNitroJson(module)).toEqual({
      $schema: undefined,
      environment: 'bare',
      cxxNamespace: ['glass'],
      apple: { moduleName: 'NitroGlass' },
      android: { namespace: ['glass'], cxxLibName: 'NitroGlass', androidNamespace: ['glass'] },
      ignorePaths: ['lib', '**/node_modules'],
    })
  })

  test('adds an Apple block when the package has none', () => {
    const appleless = { ...module, nitroJson: { cxxNamespace: ['links'], android: { cxxLibName: 'NitroLinks' } } }
    expect(windowsNitroJson({ ...appleless, lib: 'NitroLinks' }).apple).toEqual({ moduleName: 'NitroLinks' })
  })

  test('names the library after android.cxxLibName', () => {
    expect(cxxLibName({ ...module.nitroJson, apple: { moduleName: 'Other' } })).toBe('NitroGlass')
  })
})

describe('nitrogenOutput', () => {
  test("drops nitrogen's progress lines and keeps everything else", () => {
    const output = [
      '🔧  Loading nitro.json config...',
      '🎉  Generated 1/1 HybridObject in 0.3s!',
      '🎉  Generated 25/25 HybridObjects in 1.0s!',
      '💡  Your code is in ./nitrogen/generated',
      '➕  Added 12 files',
      '❌  Something actually went wrong',
    ].join('\n')
    expect(nitrogenOutput(output)).toBe('❌  Something actually went wrong')
  })
})
