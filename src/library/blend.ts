// Auto mix on two decks: loads the next track, schedules the blend on the context's clock, hands over and ends it.
// The player calls `tick` on the current deck's `timeupdate` and after the queue changed.
import { plan, type Beat, type Plan } from './autoMix.ts'
import type { Deck } from './deck.ts'

const LOAD_BEFORE = 30
const SCHEDULE_BEFORE = 5

export type BlendTrack = { path: string; length?: number }

export type BlendDeps = {
  context: Pick<AudioContext, 'currentTime'>
  decks: [Deck, Deck]
  url: (path: string) => string
  /** rekordbox's beat grid; null without one, rejects when its library can't be read. */
  beats: (path: string) => Promise<Beat[] | null>
  /** The track on the current deck. */
  playing: () => BlendTrack | null
  /** The track the queue plays after it; null at the end or when the library doesn't have it. */
  next: () => BlendTrack | null
  /** A blend began: the queue moves on, `current` is the incoming deck, which started at `entry`. */
  advance: (entry: number) => void
  say: (message: string) => void
}

export function createBlend(deps: BlendDeps) {
  let [current, other] = deps.decks
  const grids = new Map<string, { beats: Beat[] | null }>()
  let told = false
  /** A blend that waits for its start on the context's clock. */
  let scheduled: { pair: string; plan: Plan; when: number } | null = null
  /** When the running blend ends; `other` is the outgoing deck until then. */
  let until: number | null = null
  /** Where the blend of a pair of tracks should start, and the pair that wasn't decoded by then. */
  let due: { pair: string; from: number } | null = null
  let missed: string | null = null

  const ask = (path: string) => {
    if (grids.has(path)) return
    const grid: { beats: Beat[] | null } = { beats: null }
    grids.set(path, grid)
    deps.beats(path).then(
      (beats) => (grid.beats = beats),
      (error: unknown) => {
        if (!told) deps.say(String(error))
        told = true
      },
    )
  }

  const cancel = () => {
    scheduled = null
    other.pause()
    current.full()
  }

  /** Hands over to the incoming deck when its blend has begun. */
  const settle = () => {
    if (!scheduled || deps.context.currentTime < scheduled.when) return
    const { plan: begun, when } = scheduled
    scheduled = null
    until = when + begun.seconds
    ;[current, other] = [other, current]
    deps.advance(begun.entry)
  }

  /** Ends a running or scheduled blend: the current deck plays on alone at full volume. */
  const end = () => {
    settle()
    if (scheduled) cancel()
    if (until !== null) {
      until = null
      other.release()
      current.full()
    }
    due = null
    missed = null
  }

  /** Loads the next track and schedules its blend when their times have come. */
  const prepare = (playing: BlendTrack, next: BlendTrack, pair: string) => {
    const url = deps.url(next.path)
    if (other.src !== null && other.src !== url) other.release()
    if (current.paused || !current.ready) return
    const at = current.currentTime
    if (due?.pair === pair && at >= due.from) missed = pair
    if (missed === pair) return
    const decoded = other.src === url && other.ready
    const blend = plan(
      { beats: grids.get(playing.path)!.beats, length: current.duration, rate: current.rate, at },
      { beats: grids.get(next.path)!.beats, length: decoded ? other.duration : (next.length ?? current.duration) },
    )
    if (!blend) return
    due = { pair, from: blend.from }
    const left = (blend.from - at) / current.rate
    if (left > LOAD_BEFORE) return
    if (other.src !== url) void other.load(url)
    else if (decoded && left <= SCHEDULE_BEFORE) {
      const when = deps.context.currentTime + left
      other.start(when, blend.entry, blend.rate)
      other.fade(when, blend.seconds, 'in')
      current.fade(when, blend.seconds, 'out')
      scheduled = { pair, plan: blend, when }
    }
  }

  return {
    /** The deck of the current track. It changes with `load` and when a blend begins. */
    get current() {
      return current
    },
    tick: () => {
      settle()
      if (until !== null) {
        if (deps.context.currentTime < until) return
        end()
      }
      const playing = deps.playing()
      if (!playing) return
      const next = deps.next()
      const pair = JSON.stringify([playing.path, next?.path])
      if (scheduled) {
        if (scheduled.pair === pair) return
        cancel()
      }
      for (const path of grids.keys()) if (path !== playing.path && path !== next?.path) grids.delete(path)
      ask(playing.path)
      if (!next) return other.release()
      ask(next.path)
      prepare(playing, next, pair)
    },
    /** For the player before it changes the queue, so a blend that already sounds isn't taken for a waiting one. */
    settle,
    end,
    /** A track started without a blend, on the deck that already holds it if one does. Ask `current` to play it. */
    load: (url: string) => {
      end()
      if (other.src === url) [current, other] = [other, current]
      other.release()
      return current.load(url)
    },
    /** Auto mix was turned off: the current track plays on alone. */
    off: () => {
      end()
      other.release()
    },
    /** Lets go of both tracks. */
    stop: () => {
      end()
      current.release()
      other.release()
      grids.clear()
    },
    /** A queue was started: an unreadable rekordbox library is worth saying again. */
    newQueue: () => {
      told = false
      grids.clear()
    },
  }
}
