import type { CrosshairSnapshot } from '../types'

/** True when two crosshair snapshots show the same bar values (idle-stable). */
export function crosshairSnapshotsEqual(
  a: CrosshairSnapshot | null | undefined,
  b: CrosshairSnapshot | null | undefined,
): boolean {
  if (a === b) return true
  if (!a || !b) return false
  if (
    a.time !== b.time ||
    a.open !== b.open ||
    a.high !== b.high ||
    a.low !== b.low ||
    a.close !== b.close ||
    a.volume !== b.volume
  ) {
    return false
  }
  const aKeys = Object.keys(a.indicators)
  const bKeys = Object.keys(b.indicators)
  if (aKeys.length !== bKeys.length) return false
  for (const id of aKeys) {
    if (a.indicators[id] !== b.indicators[id]) return false
  }
  return true
}
