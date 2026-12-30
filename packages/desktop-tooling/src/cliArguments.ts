import { realpathSync } from 'node:fs'
import { isMissingFile } from './files'

/** The app directory with symlinks resolved, so paths match the ones the system reports for the running app. */
export function appRoot(path: string): string {
  try {
    return realpathSync(path)
  } catch (error) {
    if (isMissingFile(error)) throw new Error(`Directory not found: ${path}`)
    throw error
  }
}

export function parseJobs(value: string | undefined): number | undefined {
  if (value === undefined) return undefined
  const parsed = Number(value)
  if (Number.isInteger(parsed) === false || parsed < 1) {
    throw new Error(`Invalid --jobs value "${value}". Expected a positive integer.`)
  }
  return parsed
}

export function parsePort(value: string | undefined): number | undefined {
  if (value === undefined) return undefined
  // Decimal digits only: Number() would also take 0x50, 1e3 or 80.0.
  const port = /^\d+$/.test(value) ? Number(value) : Number.NaN
  if (Number.isInteger(port) === false || port < 1 || port > 65535) {
    throw new Error(`Invalid --port "${value}". Expected an integer between 1 and 65535.`)
  }
  return port
}
