import { afterEach, beforeEach, describe, expect, test } from 'bun:test'
import { existsSync } from 'node:fs'
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { SUPPORTED_NITRO_UI_VERSION } from '#tooling/versions'
import { parseArch } from '../src/arch'
import { buildErrors, buildStamp, configureCommand, executablePath, parseJobs, stalePackages, symbolsProblem } from '../src/build'
import { windowsConfigSchema } from '../src/config'
import { UPSTREAM_IMPLEMENTATIONS, WINDOWS_IMPLEMENTATIONS, WINUI_SOURCES } from '../src/implementations'
import { APP_MANIFEST_PATH, initWindows } from '../src/init'
import { instancesOf, parseProcessList, unexpectedArguments } from '../src/runApp'
import { WINDOWS_APP_SDK_VERSION } from '../src/windowsAppSdk'

const packageRoot = join(import.meta.dir, '..')

describe('build options', () => {
  test('take x64 and positive job counts only', () => {
    expect(parseArch(undefined, 'x64')).toBe('x64')
    expect(parseArch(undefined, 'arm64')).toBe('arm64')
    expect(parseArch('arm64', 'x64')).toBe('arm64')
    expect(parseArch('ARM64', 'x64')).toBe('arm64')
    expect(parseArch('x64', 'arm64')).toBe('x64')
    expect(() => parseArch('x86', 'x64')).toThrow(/x64 and arm64/)
    expect(parseJobs('6')).toBe(6)
    expect(() => parseJobs('0')).toThrow(/--jobs/)
    expect(() => parseJobs('two')).toThrow(/--jobs/)
  })

  test('a build directory is rebuilt from scratch when the packages it was built from changed', () => {
    const before = { 'nitro-hermes': '0.5.0 C:\\app\\node_modules\\nitro-hermes', 'nitro-ui-layout': '0.5.0 C:\\app\\node_modules\\nitro-ui-layout' }
    const configure = ['cmake.exe', '-S', 'stage', '-B', 'build']
    expect(stalePackages(undefined, before)).toBeUndefined()
    expect(stalePackages(buildStamp(configure, before), before)).toBeUndefined()
    // The same directories (npm installs in place) with new versions, whose files can be older than the objects.
    const after = { 'nitro-hermes': '0.8.0 C:\\app\\node_modules\\nitro-hermes', 'nitro-ui-layout': '0.8.0 C:\\app\\node_modules\\nitro-ui-layout' }
    expect(stalePackages(buildStamp(configure, before), after)).toBe('nitro-hermes 0.5.0 -> 0.8.0, nitro-ui-layout 0.5.0 -> 0.8.0 since it was built')
    // The same version from another directory (another store entry), and a package staged or no longer staged.
    expect(stalePackages(buildStamp(configure, before), { ...before, 'nitro-hermes': '0.5.0 D:\\store\\nitro-hermes' })).toBe(
      'nitro-hermes 0.5.0 -> 0.5.0 since it was built',
    )
    expect(stalePackages(buildStamp(configure, before), { ...before, 'layout-provider': '0.8.0 C:\\p' })).toBe('layout-provider (none) -> 0.8.0 since it was built')
    // A stamp written before the packages were recorded (the configure command alone), or one that is not JSON.
    expect(stalePackages(JSON.stringify(configure), before)).toBe('it has no record of the packages it was built from')
    expect(stalePackages('{', before)).toBe('its record of the packages it was built from is unreadable')
    // A configure command that changed alone reconfigures (the stamp differs) but keeps the objects.
    expect(stalePackages(buildStamp([...configure, '-DX=1'], before), before)).toBeUndefined()
  })

  test('a build directory with files but no stamp is rebuilt from scratch', () => {
    const packages = { 'nitro-hermes': '0.8.0 C:\\app\\node_modules\\nitro-hermes' }
    // A removal that failed partway (a file in use) can delete the stamp and leave the objects.
    expect(stalePackages(undefined, packages, { hasFiles: true })).toBe('it has build files but no record of the packages they were built from')
    // A new or empty build directory has nothing to keep.
    expect(stalePackages(undefined, packages, { hasFiles: false })).toBeUndefined()
  })

  test('package directories are compared case-insensitively on Windows only', () => {
    const before = { 'nitro-hermes': '0.8.0 C:\\App\\node_modules\\nitro-hermes' }
    const respelled = { 'nitro-hermes': '0.8.0 c:/app/node_modules/nitro-hermes/' }
    expect(stalePackages(buildStamp([], before), respelled, { platform: 'win32' })).toBeUndefined()
    expect(stalePackages(buildStamp([], before), respelled, { platform: 'linux' })).toBe('nitro-hermes 0.8.0 -> 0.8.0 since it was built')
    // The version still counts as it is spelled, and another directory is still another directory.
    expect(stalePackages(buildStamp([], before), { 'nitro-hermes': '0.8.0-RC.1 C:\\App\\node_modules\\nitro-hermes' }, { platform: 'win32' })).toBe(
      'nitro-hermes 0.8.0 -> 0.8.0-RC.1 since it was built',
    )
    expect(stalePackages(buildStamp([], before), { 'nitro-hermes': '0.8.0 D:\\App\\node_modules\\nitro-hermes' }, { platform: 'win32' })).toBe(
      'nitro-hermes 0.8.0 -> 0.8.0 since it was built',
    )
  })

  test('configure Ninja with the generated toolchain, paths with spaces as single arguments', () => {
    const stageRoot = join('C:', 'My App', '.nitro', 'windows')
    const options = {
      cmake: 'cmake.exe',
      stageRoot: stageRoot,
      buildDirectory: join(stageRoot, 'build', 'debug'),
      configuration: 'Debug',
      ninja: 'ninja.exe',
      python: 'C:\\Program Files\\Python314\\python.exe',
      outputDirectory: join('C:', 'My App', 'windows', 'build', 'Debug'),
      bundleFile: join(stageRoot, 'bundle', 'main.js'),
    } as const
    const command = configureCommand(options)
    expect(command.slice(0, 7)).toEqual(['cmake.exe', '-S', stageRoot, '-B', join(stageRoot, 'build', 'debug'), '-G', 'Ninja'])
    expect(command).toContain(`-DCMAKE_TOOLCHAIN_FILE=${join(stageRoot, 'toolchain-clang.cmake')}`)
    expect(command).toContain('-DPython_EXECUTABLE=C:\\Program Files\\Python314\\python.exe')
    expect(command).toContain('-DNITRO_FRAMEWORK_SOURCE=')
    expect(command).toContain('-DNITRO_SYMBOLS_DIRECTORY=')
    // A Release build's PDB elsewhere (build --symbols), passed as one argument.
    const symbols = join('C:', 'My Symbols')
    expect(configureCommand({ ...options, symbolsDirectory: symbols })).toContain(`-DNITRO_SYMBOLS_DIRECTORY=${symbols}`)
    expect(executablePath(join('C:', 'My App'), { name: 'My App' }, 'Release')).toBe(join('C:', 'My App', 'windows', 'build', 'Release', 'My App.exe'))
  })

  test('--symbols takes a Release build only, and a directory outside the output directory', () => {
    const output = 'C:\\My App\\windows\\build\\Release'
    expect(symbolsProblem('C:\\symbols', true, output)).toBeUndefined()
    expect(symbolsProblem('C:\\My App\\windows\\build\\Release-symbols', true, output)).toBeUndefined()
    expect(symbolsProblem('C:\\My App\\windows\\build', true, output)).toBeUndefined()
    // A Debug build, and a caller that leaves `release` out.
    expect(symbolsProblem('C:\\symbols', false, output)).toContain('for --release builds')
    expect(symbolsProblem('C:\\symbols', undefined, output)).toContain('for --release builds')
    // The output directory itself, a directory in it, and either in another case: its files ship with the app.
    // `..` only as a whole segment leaves it: `..pdb` is a directory inside it, `..\Release\x` comes back into it.
    expect(symbolsProblem(`${output}\\..\\Release-symbols`, true, output)).toBeUndefined()
    for (const inside of [
      output,
      `${output}\\pdb`,
      'c:\\my app\\WINDOWS\\build\\release\\symbols',
      `${output}\\pdb\\..`,
      `${output}\\..pdb`,
      `${output}\\...`,
      `${output}\\..\\Release\\pdb`,
    ]) {
      expect(symbolsProblem(inside, true, output)).toContain('ship with the app')
    }
  })

  test('pick the errors out of a Ninja log', () => {
    const log = `[1/3] Building CXX object a.obj
[2/3] Building CXX object b.obj
FAILED: [code=1] b.obj
D:/app/b.cpp:3:5: error: use of undeclared identifier 'x'
    3 |     x();
      |     ^
1 error generated.
ninja: build stopped: subcommand failed.
`
    expect(buildErrors(log)).toEqual([
      'FAILED: [code=1] b.obj',
      "D:/app/b.cpp:3:5: error: use of undeclared identifier 'x'\n    3 |     x();\n      |     ^",
    ])
  })
})

describe('running instances', () => {
  test('match the executable as a Windows path', () => {
    const processes = parseProcessList('4|\r\n1200|C:\\Apps\\My App\\windows\\build\\Debug\\My App.exe\r\n1300|c:\\apps\\my app\\windows\\build\\debug\\my app.exe\r\n1400|C:\\Other\\My App.exe\r\nnot a process\r\n')
    expect(processes.map((entry) => entry.pid)).toEqual([1200, 1300, 1400])
    expect(instancesOf('C:/Apps/My App/windows/build/Debug/My App.exe', processes)).toEqual([1200, 1300])
  })
})

describe('init', () => {
  let root: string
  beforeEach(async () => {
    root = await mkdtemp(join(tmpdir(), 'nitro ui windows init '))
    await writeFile(join(root, 'package.json'), `${JSON.stringify({ name: 'my-app', scripts: { windows: 'custom' } }, undefined, 2)}\n`)
    await writeFile(join(root, 'app.json'), JSON.stringify({ name: 'My App' }))
  })
  afterEach(async () => {
    await rm(root, { recursive: true, force: true })
  })

  test('writes a valid config and manifest, and never overwrites', async () => {
    const first = await initWindows({ root: root, quiet: true })
    expect(first.created.sort()).toEqual([APP_MANIFEST_PATH, 'windows/config.json'])
    const config = windowsConfigSchema.parse(JSON.parse(await readFile(join(root, 'windows', 'config.json'), 'utf8')))
    expect(config).toMatchObject({ name: 'My App', displayName: 'My App', publisher: 'CN=NitroUI Developer', minimumWindows: '10.0.19041.0' })

    const manifest = await readFile(join(root, APP_MANIFEST_PATH), 'utf8')
    expect(manifest).toContain('<dpiAwareness xmlns="http://schemas.microsoft.com/SMI/2016/WindowsSettings">PerMonitorV2</dpiAwareness>')
    expect(manifest).toContain('<longPathAware xmlns="http://schemas.microsoft.com/SMI/2016/WindowsSettings">true</longPathAware>')
    expect(manifest).toContain('<activeCodePage xmlns="http://schemas.microsoft.com/SMI/2019/WindowsSettings">UTF-8</activeCodePage>')

    expect(await readFile(join(root, '.gitignore'), 'utf8')).toContain('.nitro/windows/\nwindows/build/\nwindows/dist/')
    // An existing script is kept.
    expect(first.scriptsAdded.sort()).toEqual(['windows:build', 'windows:package', 'windows:start'])
    expect(JSON.parse(await readFile(join(root, 'package.json'), 'utf8')).scripts.windows).toBe('custom')

    const second = await initWindows({ root: root, quiet: true })
    expect(second.created).toEqual([])
    expect(second.skipped.sort()).toEqual([APP_MANIFEST_PATH, 'windows/config.json'])
    expect(second.gitignoreUpdated).toBe(false)
  })

  test('explains identities Windows cannot use, and writes nothing', async () => {
    await expect(initWindows({ root: root, appId: 'not valid', quiet: true })).rejects.toThrow(/appId[\s\S]*--app-id/)
    expect(existsSync(join(root, 'windows'))).toBe(false)
  })
})

describe('native implementations', () => {
  test('have a header for every class Windows implements itself', () => {
    for (const [lib, classes] of Object.entries(WINDOWS_IMPLEMENTATIONS)) {
      const directory = lib === 'NitroUICore' ? 'nitro-ui-core' : WINUI_SOURCES[lib]?.directory
      expect(directory, lib).toBeDefined()
      for (const name of classes.filter((candidate) => UPSTREAM_IMPLEMENTATIONS.has(candidate) === false)) {
        expect(existsSync(join(packageRoot, 'native', directory!, 'include', lib, `${name}.hpp`))).toBe(true)
      }
    }
  })
})

describe('cli', () => {
  async function cli(...args: string[]): Promise<{ exitCode: number; output: string }> {
    const child = Bun.spawn([process.execPath, join(packageRoot, 'src', 'bin.js'), ...args], { cwd: tmpdir(), stdout: 'pipe', stderr: 'pipe' })
    const [stdout, stderr, exitCode] = await Promise.all([new Response(child.stdout).text(), new Response(child.stderr).text(), child.exited])
    return { exitCode: exitCode, output: `${stdout}${stderr}` }
  }

  test('create takes an app name, --no-install and --package', async () => {
    const missing = await cli('create')
    expect(missing.exitCode).toBe(1)
    expect(missing.output).toContain('Specify a project name or directory, for example: bunx nitro-ui-windows create MyApp')
    const root = await cli('create', 'MyApp', '--root', '.')
    expect(root.exitCode).toBe(1)
    expect(root.output).toContain("create doesn't take --root.")
    const two = await cli('create', 'MyApp', 'Other')
    expect(two.exitCode).toBe(1)
    expect(two.output).toContain('Other')
    // Checked before anything is scaffolded or downloaded.
    const invalid = await cli('create', 'my-app', '--no-install', '--package', '1.0.0')
    expect(invalid.exitCode).toBe(1)
    expect(invalid.output).toContain('Cannot create an app named "my-app". Use a name containing only letters and numbers, starting with a letter.')
    const help = await cli('--help')
    expect(help.output).toContain('create <AppName> [--no-install] [--package <spec>]')
    expect(help.output).not.toContain('later release')
  })

  test('start takes a port and the root only', async () => {
    const port = await cli('start', '--port', 'eighty')
    expect(port.exitCode).toBe(1)
    expect(port.output).toContain('--port')
    // Number() reads these as 80, 1000, 80 and 8081.
    for (const notDecimal of ['0x50', '1e3', '80.0', ' 8081']) {
      const result = await cli('start', '--port', notDecimal)
      expect(result.exitCode).toBe(1)
      expect(result.output).toContain(`Invalid --port "${notDecimal}"`)
    }
    const release = await cli('start', '--release')
    expect(release.exitCode).toBe(1)
    expect(release.output).toContain("start doesn't take --release")
  })

  test('run takes --server only for a Debug run that launches the app', async () => {
    const server = ['--server', 'http://127.0.0.1:9000']
    for (const [option, reason] of [
      ['--release', 'not with --release'],
      ['--no-dev-server', 'not with --no-dev-server'],
      ['--build-only', 'not with --build-only'],
    ] as const) {
      const result = await cli('run', option, ...server)
      expect(result.exitCode).toBe(1)
      expect(result.output).toContain(`--server goes with a Debug run that launches the app, ${reason}`)
    }
  })

  test('the help names NITRO_DEV_SERVER_URL for run and start', async () => {
    const result = await cli('--help')
    expect(result.output.match(/NITRO_DEV_SERVER_URL/g)).toHaveLength(2)
  })

  test('prints an unexpected argument without its user name and password', async () => {
    const result = await cli('run', 'http://admin:Kq7zXv9w@127.0.0.1:7000', 'extra')
    expect(result.exitCode).toBe(1)
    expect(result.output).toContain('Unexpected argument for run: http://***@127.0.0.1:7000 extra. A dev server address goes after --server.')
    expect(result.output).not.toContain('Kq7zXv9w')
    expect(result.output).not.toContain('admin')
  })

  test('says how to pass a dev server address given without --server, with the address as run takes it', async () => {
    const result = await cli('run', 'HTTP://127.0.0.1:8081/app/')
    expect(result.exitCode).toBe(1)
    expect(result.output).toContain(
      'Unexpected argument for run: HTTP://127.0.0.1:8081/app/. A dev server address goes after --server: `nitro-ui-windows run --server http://127.0.0.1:8081/app`.',
    )
    expect(unexpectedArguments('windows', ['127.0.0.1:7000'])).toBe(
      'Unexpected argument for windows: 127.0.0.1:7000. A dev server address goes after --server: `nitro-ui-windows windows --server http://127.0.0.1:7000`.',
    )
    // Not an address, or not run or windows: as given, and no hint.
    expect(unexpectedArguments('run', ['release'])).toBe('Unexpected argument for run: release.')
    expect(unexpectedArguments('build', ['127.0.0.1:7000'])).toBe('Unexpected argument for build: 127.0.0.1:7000.')
  })

  test('prints no password in the path of an address given without --server, nor a command with it', async () => {
    // run takes `admin:1234` for a host and a port, and the rest for a path, which may be a password.
    const result = await cli('run', 'http://admin:1234/Kq7zXv9w@host:7000')
    expect(result.exitCode).toBe(1)
    expect(result.output).toContain('Unexpected argument for run: http://admin:1234/***. A dev server address goes after --server.')
    expect(result.output).not.toContain('Kq7zXv9w')
    expect(result.output).not.toContain('--server http')
    // The same with the @ written as %40, and an @ in a path that is no password: no command either.
    expect(unexpectedArguments('run', ['http://admin:1234/Kq7zXv9w%40host:7000'])).toBe(
      'Unexpected argument for run: http://admin:1234/***. A dev server address goes after --server.',
    )
    expect(unexpectedArguments('run', ['http://127.0.0.1:8081/a@b'])).toBe('Unexpected argument for run: http://127.0.0.1:8081/***. A dev server address goes after --server.')
  })

  test('rejects options a command does not take', async () => {
    const result = await cli('prepare', '--release')
    expect(result.exitCode).toBe(1)
    expect(result.output).toContain("prepare doesn't take --release")
  })

  test('the help describes Windows support, modules without Windows code and runtime requirements', async () => {
    const result = await cli('--help')
    expect(result.exitCode).toBe(0)
    expect(result.output).toContain(`Run NitroUI ${SUPPORTED_NITRO_UI_VERSION} apps on Windows`)
    expect(result.output).toContain('PARITY.md')
    expect(result.output).toContain('has no Windows implementation')
    expect(result.output).toContain(`Windows App Runtime ${WINDOWS_APP_SDK_VERSION}`)
  })
})
