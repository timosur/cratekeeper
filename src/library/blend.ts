// Auto mix on two decks: loads the next track, schedules the blend on the context's clock, hands over and ends it.
// The player calls `tick` on the current deck's `timeupdate` and after the queue changed.
import { plan, type Grid, type NoBlend, type Plan } from './autoMix.ts'
import type { Deck } from './deck.ts'

const LOAD_BEFORE = 30
const SCHEDULE_BEFORE = 5

export type BlendTrack = { path: string; length?: number }

/** What comes at the end of the playing track, heard at `rate`: a blend, one that runs `now`, or why there is none. */
export type Preview = { plan: Plan; rate: number } | 'now' | NoBlend | 'unloaded'

export type BlendDeps = {
  context: Pick<AudioContext, 'currentTime'>
  decks: [Deck, Deck]
  url: (path: string) => string
  /** rekordbox's beat grid; null without one, rejects when its library can't be read. */
  beats: (path: string) => Promise<Grid | null>
  /** The track on the current deck. */
  playing: () => BlendTrack | null
  /** The track the queue plays after it; null at the end or when the library doesn't have it. */
  next: () => BlendTrack | null
  /** A blend began: the queue moves on, `current` is the incoming deck, which started at `entry`. */
  advance: (entry: number) => void
  say: (message: string) => void
  /** A beat grid was read, so `preview` can answer something else. */
  changed: () => void
}

export function createBlend(deps: BlendDeps) {
  let [current, other] = deps.decks
  const grids = new Map<string, { grid: Grid | null; read: boolean }>()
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
    const entry: { grid: Grid | null; read: boolean } = { grid: null, read: false }
    grids.set(path, entry)
    void deps
      .beats(path)
      .then(
        (grid) => (entry.grid = grid),
        (error: unknown) => {
          if (!told) deps.say(String(error))
          told = true
        },
      )
      .then(() => {
        entry.read = true
        deps.changed()
      })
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

  const pairOf = (playing: BlendTrack, next: BlendTrack | null) => JSON.stringify([playing.path, next?.path])
  const decoded = (next: BlendTrack) => other.src === deps.url(next.path) && other.ready
  const planned = (playing: BlendTrack, next: BlendTrack) =>
    plan(
      { grid: grids.get(playing.path)?.grid ?? null, length: current.duration, rate: current.rate, at: current.currentTime },
      { grid: grids.get(next.path)?.grid ?? null, length: decoded(next) ? other.duration : (next.length ?? current.duration) },
    )

  /** Loads the next track and schedules its blend when their times have come. */
  const prepare = (playing: BlendTrack, next: BlendTrack, pair: string) => {
    const url = deps.url(next.path)
    if (other.src !== null && other.src !== url) other.release()
    if (current.paused || !current.ready) return
    const at = current.currentTime
    if (due?.pair === pair && at >= due.from) missed = pair
    if (missed === pair) return
    const blend = planned(playing, next)
    if (typeof blend === 'string') return
    due = { pair, from: blend.from }
    const left = (blend.from - at) / current.rate
    if (left > LOAD_BEFORE) return
    if (other.src !== url) void other.load(url)
    else if (decoded(next) && left <= SCHEDULE_BEFORE) {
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
      const playing = deps.playing()
      const next = deps.next()
      if (playing) {
        for (const path of grids.keys()) if (path !== playing.path && path !== next?.path) grids.delete(path)
        ask(playing.path)
        if (next) ask(next.path)
      }
      if (until !== null) {
        if (deps.context.currentTime < until) return
        end()
      }
      if (!playing) return
      const pair = pairOf(playing, next)
      if (scheduled) {
        if (scheduled.pair === pair) return
        cancel()
      }
      if (!next) return other.release()
      prepare(playing, next, pair)
    },
    /** What comes at the end of the current track; null for the last one and while something is still being read. */
    preview: (): Preview | null => {
      if (until !== null) return 'now'
      const playing = deps.playing()
      const next = deps.next()
      if (!playing || !next || !current.ready) return null
      const pair = pairOf(playing, next)
      if (scheduled?.pair === pair) return { plan: scheduled.plan, rate: current.rate }
      if (missed === pair) return 'unloaded'
      if (!grids.get(playing.path)?.read || !grids.get(next.path)?.read) return null
      const blend = planned(playing, next)
      return typeof blend === 'string' ? blend : { plan: blend, rate: current.rate }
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
