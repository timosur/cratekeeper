// The queue player's list and where it is in it. No React or audio, so it can be tested on its own.

export type QueueItem = { path: string; label: string; artist?: string; title?: string; length?: number; /** Where to begin, in seconds. */ startAt?: number }

export type Queue = {
  /** Copied when the queue starts: later filtering of the list it came from doesn't change it. */
  items: QueueItem[]
  /** Indexes into `items` in play order. */
  order: number[]
  pos: number
  shuffle: boolean
  /** Tracks skipped in a row. */
  skips: number
}

export const MAX_SKIPS = 3
const RESTART_AFTER = 3

type Rng = () => number

const inOrder = (length: number) => Array.from({ length }, (_, index) => index)

/** The list in a random order (Fisher–Yates). */
function shuffled(list: number[], rng: Rng) {
  const rest = [...list]
  for (let i = rest.length - 1; i > 0; i--) {
    const j = Math.floor(rng() * (i + 1))
    ;[rest[i], rest[j]] = [rest[j]!, rest[i]!]
  }
  return rest
}

/** The track at `index`, then the tracks after it in list order, or in random order when shuffled. */
export function start(items: QueueItem[], index: number, shuffle: boolean, rng: Rng = Math.random): Queue {
  const copy = [...items]
  return shuffle
    ? { items: copy, order: [index, ...shuffled(inOrder(copy.length).slice(index + 1), rng)], pos: 0, shuffle, skips: 0 }
    : { items: copy, order: inOrder(copy.length), pos: index, shuffle, skips: 0 }
}

/** Every track once in a random order, whichever comes first. */
export const startShuffled = (items: QueueItem[], rng: Rng = Math.random): Queue => ({ items: [...items], order: shuffled(inOrder(items.length), rng), pos: 0, shuffle: true, skips: 0 })

export const current = (queue: Queue) => queue.items[queue.order[queue.pos]!]!

/** The queue one track on; null at the end. */
export function next(queue: Queue): Queue | null {
  return queue.pos + 1 < queue.order.length ? { ...queue, pos: queue.pos + 1 } : null
}

/** After the first seconds of a track "previous" starts it again, before that the track before it plays. */
export function previous(queue: Queue, seconds: number): { queue: Queue; restart: boolean } {
  if (seconds > RESTART_AFTER || queue.pos === 0) return { queue, restart: true }
  return { queue: { ...queue, pos: queue.pos - 1 }, restart: false }
}

/** On: what comes after the current track is shuffled, what was played stays. Off: list order goes on after the current track. */
export function toggleShuffle(queue: Queue, rng: Rng = Math.random): Queue {
  const at = queue.order[queue.pos]!
  return queue.shuffle
    ? { ...queue, shuffle: false, order: inOrder(queue.items.length), pos: at }
    : { ...queue, shuffle: true, order: [...queue.order.slice(0, queue.pos + 1), ...shuffled(queue.order.slice(queue.pos + 1), rng)] }
}

/** The current track can't play: the next one, or null at the end and after three skips in a row. */
export function skip(queue: Queue): Queue | null {
  const skips = queue.skips + 1
  return skips >= MAX_SKIPS ? null : next({ ...queue, skips })
}

/** A track played: the skips in a row start again. */
export const played = (queue: Queue): Queue => (queue.skips ? { ...queue, skips: 0 } : queue)
