import { afterAll, describe, expect, test } from 'bun:test'
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { packageDirectory } from '#tooling/packageDirectory'
import { HERMES_COMPILERS_VARIABLE, HERMES_MODULE_EXPORTS, hermesBinDirectory, hermesModuleSource, missingHermesCompilersMessage } from '../src/hermesCompilers'
import { packageRoot, resolutionRoots } from '../src/packageDirectory'

const directories: string[] = []

afterAll(async () => {
  await Promise.all(directories.map((directory) => rm(directory, { recursive: true, force: true })))
})

async function scratch(): Promise<string> {
  const directory = await mkdtemp(join(tmpdir(), 'nitro hermes compilers '))
  directories.push(directory)
  return directory
}

/** A folder with stand-ins for hermesc.exe and shermes.exe. */
async function compilersFolder(): Promise<string> {
  const bin = join(await scratch(), 'bin')
  await mkdir(bin)
  await writeFile(join(bin, 'hermesc.exe'), '')
  await writeFile(join(bin, 'shermes.exe'), '')
  return bin
}

const hermesPackage = packageDirectory('nitro-hermes', resolutionRoots(packageRoot()))
const hermesIndex = join(hermesPackage, 'src', 'index.ts')

describe('nitro-hermes in the bundle worker', () => {
  test('the stand-in exports what the installed nitro-hermes exports, so a new export shows up at a bump', async () => {
    const source = await readFile(hermesIndex, 'utf8')
    const exported = Array.from(source.matchAll(/^export\s+(?:const|let|function|async function)\s+(\w+)/gm), (match) => match[1])
    expect(exported.toSorted()).toEqual([...HERMES_MODULE_EXPORTS].toSorted())
  })

  test.skipIf(process.platform !== 'win32' || process.arch !== 'x64')('on x64 Windows, the stand-in gives what the installed nitro-hermes gives', async () => {
    const real: Record<string, unknown> = await import(hermesIndex)
    const file = join(await scratch(), 'index.ts')
    await writeFile(file, hermesModuleSource(hermesPackage, hermesBinDirectory(hermesPackage, {}), 'unused'))
    const standIn: Record<string, unknown> = await import(file)
    const values = (module: Record<string, unknown>) => Object.fromEntries(HERMES_MODULE_EXPORTS.map((name) => [name, module[name]]))
    expect(values(standIn)).toEqual(values(real))
    for (const name of HERMES_MODULE_EXPORTS) expect(typeof real[name]).toBe('string')
  })

  test('gives the compilers in the folder it is passed', async () => {
    const bin = await compilersFolder()
    const file = join(await scratch(), 'index.ts')
    await writeFile(file, hermesModuleSource(hermesPackage, bin, 'unused'))
    const loaded: Record<string, unknown> = await import(file)
    expect(Object.keys(loaded).toSorted()).toEqual([...HERMES_MODULE_EXPORTS].toSorted())
    expect(loaded.hermesBinDirectory).toBe(bin)
    expect(loaded.hermescPath).toBe(join(bin, 'hermesc.exe'))
    expect(loaded.shermesPath).toBe(join(bin, 'shermes.exe'))
    expect(loaded.executableSuffix).toBe('.exe')
    expect(loaded.hermesSourceDirectory).toBe(resolve(hermesPackage, 'hermes'))
  })

  test('throws the reason at import when the compilers are not there', async () => {
    const empty = await scratch()
    const message = missingHermesCompilersMessage('arm64')
    for (const bin of [undefined, empty]) {
      const file = join(await scratch(), 'index.ts')
      await writeFile(file, hermesModuleSource(hermesPackage, bin, message))
      await expect(import(file)).rejects.toThrow('bun install --cpu="*"')
    }
  })

  test('takes the folder the build names, else nitro-hermes-windows64 next to nitro-hermes', () => {
    expect(hermesBinDirectory(hermesPackage, { [HERMES_COMPILERS_VARIABLE]: 'C:\\stage\\bin' })).toBe('C:\\stage\\bin')
    const found = hermesBinDirectory(hermesPackage, {})
    if (process.platform === 'win32') expect(found).toMatch(/nitro-hermes-windows64[\\/]bin$/)
  })

  /** Imports nitro-hermes in a Bun run that reports the ARM64 CPU (as Bun on an ARM64 PC does), with `preloads` first. */
  async function importOnArm64(preloads: string[], bin: string): Promise<{ stdout: string; stderr: string; status: number }> {
    const arm64 = join(await scratch(), 'arm64.ts')
    await writeFile(arm64, "Object.defineProperty(process, 'arch', { value: 'arm64' })\n")
    const script = `const h = await import(${JSON.stringify(hermesIndex)}); console.log(JSON.stringify([process.arch, h.hermescPath, h.shermesPath]))`
    const child = Bun.spawn([process.execPath, ...[arm64, ...preloads].flatMap((file) => ['--preload', file]), '-e', script], {
      cwd: packageRoot(),
      env: { ...process.env, [HERMES_COMPILERS_VARIABLE]: bin },
      stdout: 'pipe',
      stderr: 'pipe',
    })
    const [stdout, stderr, status] = await Promise.all([new Response(child.stdout).text(), new Response(child.stderr).text(), child.exited])
    return { stdout: stdout, stderr: stderr, status: status }
  }

  test.skipIf(process.platform !== 'win32')('on an ARM64 PC, nitro-hermes alone has no compilers, and the worker preload gives the x64 ones', async () => {
    const bin = await compilersFolder()
    const alone = await importOnArm64([], bin)
    expect(alone.status).not.toBe(0)
    expect(alone.stderr).toContain('no Hermes compilers for win32-arm64')
    const preloaded = await importOnArm64([join(packageRoot(), 'src', 'preload.ts')], bin)
    expect(preloaded.stderr).toBe('')
    expect(preloaded.status).toBe(0)
    expect(JSON.parse(preloaded.stdout.trim())).toEqual(['arm64', join(bin, 'hermesc.exe'), join(bin, 'shermes.exe')])
  })
})
