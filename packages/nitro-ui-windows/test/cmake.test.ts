import { describe, expect, test } from 'bun:test'
import { cmakeLists, cmakeTargetName, cppWideString, modulesSource, rcString, resourceScript, toolchainFile, windowsAppSdkVersionNumbers } from '../src/cmake'

const modules = [
  { lib: 'NitroUICore', namespace: 'core' },
  { lib: 'NitroUIRenderer', namespace: 'renderer' },
  { lib: 'NitroGlass', namespace: 'glass' },
]

const project = cmakeLists({ executableName: 'My App', coreVersion: '0.8.0', modules: modules })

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
    expect(
      toolchainFile('C:\\Program Files (x86)\\Microsoft Visual Studio\\2022\\BuildTools\\VC\\Tools\\Llvm\\x64\\bin', {
        root: 'C:\\Program Files (x86)\\Windows Kits\\10\\',
        version: '10.0.26100.0',
      }),
    ).toMatchSnapshot()
  })
})

describe('cmakeLists', () => {
  test("builds Hermes static, with Intl on Windows' ICU, and -O3 even in Debug", () => {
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
    expect(() => cmakeLists({ executableName: 'App', coreVersion: '0.8.0', modules: modules.slice(1) })).toThrow(/NitroUICore/)
  })

  test('turns off C++20 module scanning', () => {
    expect(project).toContain('set(CMAKE_CXX_SCAN_FOR_MODULES OFF)')
  })

  test('needs nitro-ui-renderer, whose WinUI views the host shows', () => {
    expect(() => cmakeLists({ executableName: 'App', coreVersion: '0.8.0', modules: modules.slice(0, 1) })).toThrow(/nitro-ui-renderer/)
  })

  test("compiles the WinUI sources of the app's modules only", () => {
    expect(project).toContain('"${NITRO_WINDOWS}/nitro-ui-renderer/src/WinView.cpp"')
    expect(project).toContain('"${NITRO_WINDOWS}/nitro-ui-glass/include"')
    expect(project).not.toContain('nitro-ui-navigation')
    expect(project).not.toContain('nitro-links')
    expect(project).toContain('target_precompile_headers(NitroWindowsUI PRIVATE "${NITRO_WINDOWS}/nitro-ui-renderer/src/WinUI.hpp")')
  })

  test('links one URL launcher with either desktop or links and enables host hooks only for desktop apps', () => {
    const links = { lib: 'NitroLinks', namespace: 'links' }
    const desktop = { lib: 'NitroDesktop', namespace: 'desktop' }
    expect(project).not.toContain('ShellLauncher.cpp')
    for (const optional of [[desktop], [links], [desktop, links]]) {
      const built = cmakeLists({ executableName: 'App', coreVersion: '0.8.0', modules: [...modules, ...optional] })
      expect(built.match(/ShellLauncher\.cpp/g)).toHaveLength(1)
      expect(built.includes('nitro-links/src/HybridLinking.cpp')).toBe(optional.includes(links))
      expect(built.includes('nitro-desktop/src/App.cpp')).toBe(optional.includes(desktop))
      expect(built.includes('nitro-desktop/src/DesktopWindow.cpp')).toBe(optional.includes(desktop))
      expect(built.includes('nitro-desktop/src/WindowGeometry.cpp')).toBe(optional.includes(desktop))
      for (const source of ['AttachmentDrag', 'AttachmentFocus', 'AttachmentPointer', 'Dialog', 'Menu', 'MenuModel',
        'MenuRoles', 'Notifications', 'PopupMenu', 'Tray', 'ViewAttachment']) {
        expect(built.includes(`nitro-desktop/src/${source}.cpp`)).toBe(optional.includes(desktop))
      }
      expect(built.includes('NITRO_WINDOWS_DESKTOP')).toBe(optional.includes(desktop))
    }
  })

  test('builds the WinRT panel from IDL and ships the bootstrapper', () => {
    expect(project).toContain('COMMAND "${NITRO_MIDL}" /nologo /winrt')
    expect(project).toContain('-component "${NITRO_WINUI_COMPONENT}"')
    expect(project).toContain('Microsoft.WindowsAppRuntime.Bootstrap.lib')
    expect(project).toContain('Microsoft.WindowsAppRuntime.Bootstrap.dll')
    expect(project).toContain('add_executable(NitroWindowsApp WIN32')
  })

  test('rebuilds the panel metadata when the IDL or the referenced metadata changes', () => {
    const metadata = '"${NITRO_UNION_METADATA}/Windows.winmd" ${NITRO_WINAPPSDK_WINMDS}'
    expect(project).toContain(`DEPENDS "\${NITRO_WINUI_IDL}" ${metadata}`)
    expect(project).toContain(`DEPENDS "\${NITRO_WINUI_COMPONENT}/NitroWin.winmd" ${metadata}`)
  })

  test("compiles the app's own native sources", () => {
    expect(project).toContain('"${NITRO_STAGE}/app-native/*.cpp"')
  })

  test('names the executable after the app, spaces and all', () => {
    expect(project).toContain('OUTPUT_NAME "My App"')
    expect(project).toContain('"${NITRO_GENERATED}/${NITRO_APP_MANIFEST}"')
    expect(project).not.toContain('/manifest:no')
  })

  test('copies the bundle next to the executable whenever the bundle changes, without a relink', () => {
    expect(project).toContain('add_custom_command(OUTPUT "${NITRO_BUNDLE_COPY}"')
    expect(project).toContain('DEPENDS "${NITRO_BUNDLE_FILE}"')
    expect(project).toContain('add_dependencies(NitroWindowsApp NitroWindowsBundle)')
    expect(project).not.toContain('add_custom_command(TARGET NitroWindowsApp POST_BUILD')
  })
})

describe('the Debug-only dev tools', () => {
  const withDevTools = [...modules, { lib: 'NitroUIDev', namespace: 'dev', debugOnly: true }]
  const debugProject = cmakeLists({ executableName: 'My App', coreVersion: '0.8.0', modules: withDevTools })
  const section = block(debugProject, '# ---------------------------------------------------------------------------- Debug only')

  test('are built, linked and announced to the app in one Debug section', () => {
    expect(section).toMatchSnapshot()
  })

  test('turn on for any spelling of Debug, as $<CONFIG:Debug> does', () => {
    expect(section).toContain('string(TOLOWER "${CMAKE_BUILD_TYPE}" NITRO_BUILD_TYPE)\nif(NITRO_BUILD_TYPE STREQUAL "debug")\n')
  })

  test('define NITRO_WINDOWS_DEV_TOOLS for the app exactly where they are built', () => {
    const define = 'target_compile_definitions(NitroWindowsApp PRIVATE NITRO_WINDOWS_DEV_TOOLS)'
    expect(section).toContain(define)
    expect(section.indexOf(define)).toBeLessThan(section.indexOf('endif()'))
    expect(debugProject.split(define)).toHaveLength(2)
    // The dev module is built and linked inside the section only.
    expect(section).toContain('nitro_windows_module(NitroUIDev "NitroUIDev")')
    expect(debugProject.split('nitro_windows_module(NitroUIDev')).toHaveLength(2)
    expect(debugProject.split('\n').filter((line) => line.includes('target_link_libraries(NitroWindowsApp') && line.includes('NitroUIDev'))).toEqual([
      '  target_link_libraries(NitroWindowsApp PRIVATE NitroUIDev NitroWindowsDevUI)',
    ])
  })

  test('leave the project without a Debug section when there are none', () => {
    expect(project).not.toContain('Debug only')
    expect(project).not.toContain('NITRO_WINDOWS_DEV_TOOLS')
  })

  test('are registered under the same definition', () => {
    const source = modulesSource(withDevTools, { appId: 'com.example.app', displayName: 'App', windowsAppSdk: '2.7.2' })
    expect(source).toContain('#if defined(NITRO_WINDOWS_DEV_TOOLS)\n#include <NitroUIDev/private/NitroUIDevOnLoad.hpp>\n#endif\n')
    expect(source).toContain('#if defined(NITRO_WINDOWS_DEV_TOOLS)\n    margelo::nitro::dev::registerAllNatives();\n#endif\n')
    expect(source).toContain('#include <NitroGlass/private/NitroGlassOnLoad.hpp>\n#if defined(NITRO_WINDOWS_DEV_TOOLS)')
    expect(source).not.toContain('defined(DEBUG)')
  })
})

describe('generated sources', () => {
  test('register every module once', () => {
    expect(modulesSource(modules, { appId: 'com.example.app', displayName: 'My "Ünïcode" App', windowsAppSdk: '2.7.2' })).toMatchSnapshot()
  })

  test('list the widgets the provider serves, and refuse to link it without them', () => {
    const app = { appId: 'com.example.app', displayName: 'My App', windowsAppSdk: '2.7.2' }
    const withWidgets = [...modules, { lib: 'NitroWidgets', namespace: 'widgets' }]
    const widgets = {
      classId: '11111111-2222-3333-4444-555555555555',
      scheme: 'myapp',
      declarations: [
        { kind: 'focus', displayName: 'Focus', description: 'Streak.', families: ['small', 'large'] as const, background: '#14161B' },
        { kind: 'steps', displayName: 'Steps', description: 'Steps.', families: ['medium'] as const },
      ].map((widget) => ({ ...widget, families: [...widget.families] })),
    }
    const source = modulesSource(withWidgets, { ...app, widgets: widgets })
    expect(source).toContain('{"focus", "#14161B", true, false, true},')
    expect(source).toContain('{"steps", nullptr, false, true, false},')
    expect(source).toContain('return L"{11111111-2222-3333-4444-555555555555}";')
    expect(source).toContain('return "myapp";')
    expect(modulesSource(withWidgets, { ...app, widgets: { ...widgets, scheme: undefined } })).toContain('return "";')
    expect(modulesSource(withWidgets, { ...app, widgets: { ...widgets, declarations: [] } })).toContain('return {};')
    expect(modulesSource(modules, { ...app, widgets: widgets })).not.toContain('NitroWidgets')
    expect(() => modulesSource(withWidgets, app)).toThrow('its widgets were not read')
  })

  test('encode the Windows App SDK release for the bootstrapper', () => {
    expect(windowsAppSdkVersionNumbers('2.7.2')).toEqual({ majorMinor: '0x00020007', runtimeVersion: '0x0002000700020000ull' })
    expect(() => windowsAppSdkVersionNumbers('1.6.250205')).toThrow(/1\.6\.250205/)
  })

  test('escape C++ wide strings', () => {
    expect(cppWideString('My App')).toBe('L"My App"')
    expect(cppWideString('a"b\\c?')).toBe('L"a\\x22" L"b\\x5c" L"c\\x3f"')
    expect(cppWideString('Ünï')).toBe('L"\\xdc" L"n\\xef"')
    expect(cppWideString('😀')).toBe('L"\\xd83d" L"\\xde00"')
  })

  test('describe the version in a resource script', () => {
    expect(resourceScript({ executableName: 'My App', displayName: 'My "Ünïcode" App', version: '1.2.3.4' })).toMatchSnapshot()
  })

  test('puts the app icon first and names its contents, so a new picture rebuilds it', () => {
    const script = resourceScript({ executableName: 'App', displayName: 'App', version: '1.0.0.0', icon: { path: 'C:\\app\\app.ico', hash: 'abc123' } })
    expect(script).toContain('// abc123\n1 ICON "C:\\\\app\\\\app.ico"\n')
  })

  test('quote resource strings', () => {
    expect(rcString('C:\\a "b"')).toBe('"C:\\\\a ""b"""')
  })

  test('make target names from library names', () => {
    expect(cmakeTargetName('Nitro-Glass.2')).toBe('Nitro_Glass_2')
  })
})
