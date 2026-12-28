import { createHash } from 'node:crypto'

// The app's COM servers must keep the same CLSIDs across updates and architecture changes.
export function comClassId(purpose: 'NitroDesktop.Toast' | 'NitroUI.Widgets', appId: string, publisher: string): string {
  const bytes = createHash('sha256').update(`${purpose}\0${appId}\0${publisher}`).digest()
  bytes[6] = (bytes.readUInt8(6) & 0x0f) | 0x80 // UUIDv8
  bytes[8] = (bytes.readUInt8(8) & 0x3f) | 0x80
  const hex = bytes.toString('hex', 0, 16).toUpperCase()
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`
}
