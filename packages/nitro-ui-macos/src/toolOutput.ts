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
