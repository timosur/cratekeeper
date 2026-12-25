// What the library's actions and the now-playing bar need of the sets: where they were stopped on this
// device, and which paths the player knows. No React, so it can be tested on its own.

export const POSITIONS_KEY = 'sets.positions'

/** What the player may play: library and sets, or null while either isn't read. */
export const knownPaths = (library: { track: { path: string } }[] | null, sets: { track: { path: string } }[] | null) =>
  library && sets && new Set([...library, ...sets].map((entry) => entry.track.path))

export type Store = Pick<Storage, 'getItem' | 'setItem'>
/** Seconds by path below the library's root. */
export type Positions = Record<string, number>

export function readPositions(storage: Store): Positions {
  try {
    const found: unknown = JSON.parse(storage.getItem(POSITIONS_KEY) ?? '{}')
    if (!found || typeof found !== 'object' || Array.isArray(found)) return {}
    return Object.fromEntries(Object.entries(found).filter((entry): entry is [string, number] => Number.isFinite(entry[1]) && (entry[1] as number) > 0))
  } catch {
    return {}
  }
}

const listeners = new Set<() => void>()
export const subscribePositions = (listener: () => void) => {
  listeners.add(listener)
  return () => void listeners.delete(listener)
}

/** `seconds` under 1 or missing removes the entry. */
export function remember(storage: Store, rel: string, seconds?: number) {
  const { [rel]: before, ...others } = readPositions(storage)
  const after = seconds !== undefined && seconds >= 1 ? Math.floor(seconds) : undefined
  if (before === after) return
  try {
    storage.setItem(POSITIONS_KEY, JSON.stringify(after === undefined ? others : { ...others, [rel]: after }))
  } catch {
    // A full or blocked storage only costs the position.
    return
  }
  listeners.forEach((listener) => listener())
}

/** A save renamed a set: it still continues where it was. */
export function movePosition(storage: Store, from: string, to: string) {
  const seconds = readPositions(storage)[from]
  remember(storage, from)
  // Whatever was left under the new name belonged to another file.
  remember(storage, to, seconds)
}
