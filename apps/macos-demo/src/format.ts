/** `100,000` on every platform: `toLocaleString()` doesn't group digits in the Windows build of Hermes. */
export function formatCount(count: number) {
  return String(count).replace(/\B(?=(\d{3})+$)/g, ',')
}
