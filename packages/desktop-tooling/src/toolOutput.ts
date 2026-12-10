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

const ansiColor = /\u001B\[[0-9;]*m/g
const terminalLink = /\u001B\]8;[^\u001B]*\u001B\\/g

/** Drops the color codes and link markers build tools print even when their output is piped. */
export function stripAnsi(text: string): string {
  return text.replace(ansiColor, '').replace(terminalLink, '')
}
