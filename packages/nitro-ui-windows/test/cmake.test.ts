import { describe, expect, test } from 'bun:test'
import { cmakeLists, cmakeTargetName, modulesSource, rcString, resourceScript, toolchainFile } from '../src/cmake'

const modules = [
  { lib: 'NitroUICore', namespace: 'core' },
  { lib: 'NitroUIRenderer', namespace: 'renderer' },
  { lib: 'NitroGlass', namespace: 'glass' },
]

const project = cmakeLists({ executableName: 'My App', coreVersion: '0.5.0', modules: modules })

/** The lines of `text` from the one starting with `start` up to the next blank line. */
function block(text: string, start: string): string {
  const lines = text.split('\n')
  const index = lines.findIndex((line) => line.startsWith(start))
  if (index === -1) throw new Error(`No line starts with ${start}`)
  const end = lines.findIndex((line, at) => at > index && line.trim() === '')
  return lines.slice(index, end === -1 ? undefined : end).join('\n')
}

describe('toolchainFile', () => {
  test("uses clang's GNU driver, llvm-rc, and lld from Visual Studio's LLVM", () => {
    expect(toolchainFile('C:\\Program Files (x86)\\Microsoft Visual Studio\\2022\\BuildTools\\VC\\Tools\\Llvm\\x64\\bin')).toMatchSnapshot()
  })
})

describe('cmakeLists', () => {
  test('builds Hermes static, without Intl, and -O3 even in Debug', () => {
    expect(block(project, '# ---------------------------------------------------------------------------- Hermes')).toMatchSnapshot()
  })

  test('works around the Windows-only build issues', () => {
    expect(project).toContain('target_compile_definitions(NitroLayoutStarlight PRIVATE BASE_NO_EXPORT)')
    expect(project).toContain('set_property(TARGET NitroUILayout PROPERTY LINK_LIBRARIES NitroLayout hermesvm_a jsi)')
    expect(project).toContain('COMPILE_OPTIONS "-include${NITRO_WINDOWS}/include/NitroWindows/Prelude.h"')
    expect(project).toMatch(/\$<\$<CONFIG:Debug>:DEBUG>/)
  })

  test('stages everything relative to the project, so the stage can move', () => {
    expect(project).toContain('set(NITRO_STAGE "${CMAKE_CURRENT_LIST_DIR}")')
    expect(project).not.toMatch(/[A-Za-z]:[\\/]/)
  })

  test('adds one library per module, NitroUICore first', () => {
    expect(project.indexOf('NitroUIRenderer')).toBeGreaterThan(project.indexOf('NitroUICore'))
    expect(project).toContain('nitro_windows_module(NitroUIRenderer')
    expect(project).toContain('nitro_windows_module(NitroGlass')
    expect(() => cmakeLists({ executableName: 'App', coreVersion: '0.5.0', modules: modules.slice(1) })).toThrow(/NitroUICore/)
  })

  test('turns off C++20 module scanning', () => {
    expect(project).toContain('set(CMAKE_CXX_SCAN_FOR_MODULES OFF)')
  })

  test('names the executable after the app, spaces and all', () => {
    expect(project).toContain('OUTPUT_NAME "My App"')
    expect(project).toContain('"${NITRO_GENERATED}/app.manifest"')
    expect(project).not.toContain('/manifest:no')
  })

  test('copies the bundle next to the executable whenever the bundle changes, without a relink', () => {
    expect(project).toContain('add_custom_command(OUTPUT "${NITRO_BUNDLE_COPY}"')
    expect(project).toContain('DEPENDS "${NITRO_BUNDLE_FILE}"')
    expect(project).toContain('add_dependencies(NitroWindowsApp NitroWindowsBundle)')
    expect(project).not.toContain('add_custom_command(TARGET NitroWindowsApp POST_BUILD')
  })
})

describe('generated sources', () => {
  test('register every module once', () => {
    expect(modulesSource(modules)).toMatchSnapshot()
  })

  test('describe the version in a resource script', () => {
    expect(resourceScript({ executableName: 'My App', displayName: 'My "Ünïcode" App', version: '1.2.3.4' })).toMatchSnapshot()
  })

  test('quote resource strings', () => {
    expect(rcString('C:\\a "b"')).toBe('"C:\\\\a ""b"""')
  })

  test('make target names from library names', () => {
    expect(cmakeTargetName('Nitro-Glass.2')).toBe('Nitro_Glass_2')
  })
})
