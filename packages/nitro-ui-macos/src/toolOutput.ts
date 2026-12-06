/** Picks what a tool printed on success that is still worth showing. */
export type SuccessOutputFilter = (output: string) => string

/** Shows everything the tool printed. */
export const showAll: SuccessOutputFilter = (output) => output.trim()

/** Shows nothing, for tools that only echo the paths they wrote. */
export const showNothing: SuccessOutputFilter = () => ''

/** Shows every line except the ones matching a known non-actionable message. */
export function withoutLines(...patterns: RegExp[]): SuccessOutputFilter {
  return (output) =>
    output
      .split('\n')
      .filter((line) => line.trim() !== '' && patterns.some((pattern) => pattern.test(line)) === false)
      .join('\n')
}

/** `codesign --force` notes that it re-signs a binary the linker already signed ad hoc. */
export const codesignOutput = withoutLines(/: replacing existing signature$/)

/** `vtool` and `strip` warn that editing the binary invalidates its signature; `build` signs the bundle afterwards. */
export const binaryEditOutput = withoutLines(
  /\bvtool warning: code signature will be invalid for /,
  /\bwarning: changes being made to the file will invalidate the code signature in: /,
)

const hdiutilNoise = withoutLines(
  /^created: /,
  // macOS 26+ prefers `diskutil image create from`, which older hosts don't have.
  /^hdiutil: WARNING: 'hdiutil create .*' is deprecated\./,
)

/**
 * `hdiutil create` echoes the image it wrote (`package` prints the path itself) and, on macOS 26+,
 * warns that `create` is deprecated. It ends the echo without a newline, so the warning can share its line.
 */
export const hdiutilOutput: SuccessOutputFilter = (output) => hdiutilNoise(output.replace(/(?<!^|\n)hdiutil: /g, '\nhdiutil: '))

/** `stapler staple` reports progress and success on separate lines. */
export const staplerOutput = withoutLines(/^Processing: /, /^The staple and validate action worked!$/)

/**
 * Keeps the warnings, errors, and notices from `actool --output-format human-readable-text`,
 * dropping its section headers and the `compilation-results` list of files it wrote.
 */
export const actoolOutput: SuccessOutputFilter = (output) => {
  const kept: string[] = []
  let inResults = false
  for (const line of output.split('\n')) {
    const section = /^\/\* com\.apple\.actool\.([\w.-]+) \*\/$/.exec(line.trim())
    if (section !== null) {
      inResults = section[1] === 'compilation-results'
    } else if (inResults === false && line.trim() !== '') {
      kept.push(line)
    }
  }
  return kept.join('\n')
}

const ansiColor = /\u001B\[[0-9;]*m/g
const terminalLink = /\u001B\]8;[^\u001B]*\u001B\\/g

/** Drops the color codes and link markers `swift build` prints even when its output is piped. */
export function stripAnsi(text: string): string {
  return text.replace(ansiColor, '').replace(terminalLink, '')
}

/** One compiler or linker message from `swift build`, with the include chain, code snippet, and notes printed with it. */
export interface CompilerDiagnostic {
  severity: 'error' | 'warning' | 'note'
  /** The source file it points at, when it points at one. */
  file?: string
  text: string
}

const locatedHeader = /^(.+?):\d+:\d+: (error|warning|note|remark): /
const toolHeader = /^(?:[\w.+-]+: )?(error|warning): /
const swiftBuildNoise = [
  /^\[\d+ ?\/ ?\d+\]/,
  /^\[Planning /,
  /^Building for /,
  /^Build complete!/,
  /^\d+ (?:warning|error)s? generated\.$/,
  /^\[#\w+\]: </,
  /^error: Build failed$/,
  /^error: .* failed with a nonzero exit code\./,
]

/**
 * Splits `swift build` output into its diagnostics, dropping progress lines and the build system's own summaries.
 * A diagnostic is its header line plus the lines after it up to a blank line or the next header; `In file included from`
 * lines join the diagnostic they lead to, and located notes join the diagnostic before them.
 */
export function compilerDiagnostics(output: string): CompilerDiagnostic[] {
  const diagnostics: CompilerDiagnostic[] = []
  let current: { severity: CompilerDiagnostic['severity']; file?: string; lines: string[] } | undefined
  let includeChain: string[] = []
  let skipNext = false

  const finish = () => {
    if (current !== undefined) {
      const text = current.lines.join('\n').trimEnd()
      if (diagnostics.some((diagnostic) => diagnostic.text === text) === false) {
        diagnostics.push({ severity: current.severity, file: current.file, text: text })
      }
    }
    current = undefined
  }

  for (const rawLine of stripAnsi(output).split('\n')) {
    const line = rawLine.trimEnd()
    if (skipNext) {
      skipNext = false
      continue
    }
    if (line === 'Failed frontend command:') {
      finish()
      skipNext = true
      continue
    }
    if (line === '' || swiftBuildNoise.some((pattern) => pattern.test(line))) {
      finish()
      continue
    }
    if (line.startsWith('In file included from ')) {
      if (includeChain.length === 0) finish()
      includeChain.push(line)
      continue
    }
    const located = locatedHeader.exec(line)
    if (located !== null) {
      const severity = located[2] === 'error' ? 'error' : located[2] === 'warning' ? 'warning' : 'note'
      if (severity === 'note' && current !== undefined && includeChain.length === 0) {
        current.lines.push(line)
        continue
      }
      finish()
      current = { severity: severity, file: located[1], lines: [...includeChain, line] }
      includeChain = []
      continue
    }
    const tool = toolHeader.exec(line) ?? (line.startsWith('Undefined symbols for architecture ') ? ['', 'error'] : null)
    if (tool !== null) {
      finish()
      current = { severity: tool[1] === 'error' ? 'error' : 'warning', lines: [line] }
      includeChain = []
      continue
    }
    current?.lines.push(line)
  }
  finish()
  return diagnostics
}
