// Loading a playlist and looking up what the library lacks on Bandcamp and Discogs. No React, so it can be tested on its own.

import { call } from '../../shared/backend.ts'
import { artistNames } from '../../shared/tracks.ts'
import { sameTrack, withoutVersion } from './match.ts'
import type { Price, Vinyl } from './shops.ts'

type Track = { artists: string; title: string; duration_seconds: number }
type Playlist = { name: string; tracks: Track[]; capped: boolean; total: number | null }
type Hit = { title: string; artist: string; url: string | null }
type Offer = { title: string; tracks: { title: string; artist: string }[]; for_sale: number }
type FolderOf = (track: Track) => string | undefined
type Shop = 'bandcamp' | 'discogs'
type Check = {
  checking: { done: number; total: number } | null
  /** Why the lookups stopped. */
  stopped: string | null
}
/** False once the answers of a track are no longer wanted. */
type Current = () => boolean

type State = {
  playlist: Playlist | null
  isLoading: boolean
  /** The matching Bandcamp page, by place in the playlist. */
  links: (string | undefined)[]
  /** What that page asks, by place in the playlist. */
  prices: (Price | undefined)[]
  /** The matching vinyl release, by place in the playlist. */
  vinyls: (Vinyl | undefined)[]
  bandcamp: Check
  discogs: Check
}

const IDLE: Check = { checking: null, stopped: null }

/** What Discogs checks stop with when the token is the reason (`vinyl/discogs.rs`). */
const TOKEN_REASONS = ['Discogs rejected the token.', 'No Discogs token saved.']

/** `pause` is the least time in milliseconds between two Discogs requests, which keeps them under its rate limit. */
export function createSession(pause = 1200) {
  let state: State = { playlist: null, isLoading: false, links: [], prices: [], vinyls: [], bandcamp: IDLE, discogs: IDLE }
  const listeners = new Set<() => void>()
  const set = (change: Partial<State>) => {
    state = { ...state, ...change }
    listeners.forEach((listener) => listener())
  }
  const setCheck = (shop: Shop, change: Partial<Check>) => set({ [shop]: { ...state[shop], ...change } })
  const setAt = <K extends 'links' | 'prices' | 'vinyls'>(key: K, index: number, value: State[K][number]) => {
    const list = [...state[key]]
    list[index] = value
    set({ [key]: list })
  }
  let latestLoad = 0
  let open = true
  let folderOf: FolderOf | null = null
  let hasToken = false

  /** One shop's lookups over the tracks the library lacks, one after the other. */
  const createQueue = (shop: Shop, ready: () => boolean, lookUpTrack: (track: Track, index: number, current: Current) => Promise<void>) => {
    // Places still to look up, fixed once per playlist: what leaves the library later brings no new request.
    let queue: number[] | null = null
    let total = 0
    let running: Playlist | null = null

    const run = async () => {
      const { playlist } = state
      if (!open || !ready() || !playlist || !folderOf || state[shop].stopped !== null || running === playlist) return
      if (!queue) {
        const owned = folderOf
        queue = playlist.tracks.flatMap((track, index) => (owned(track) ? [] : [index]))
        total = queue.length
      }
      const todo = queue
      running = playlist
      // Another playlist, a closed session or a removed token makes this run, and its late answers, outdated.
      const current = () => open && ready() && state.playlist === playlist
      while (current() && todo.length) {
        const index = todo[0]!
        const track = playlist.tracks[index]!
        setCheck(shop, { checking: { done: total - todo.length, total } })
        if (!folderOf(track)) {
          try {
            await lookUpTrack(track, index, current)
          } catch (error) {
            if (current()) setCheck(shop, { stopped: String(error), checking: null })
            break
          }
          if (!current()) break
        }
        todo.shift()
      }
      if (running === playlist) running = null
      if (state.playlist === playlist && (!ready() || (open && !todo.length))) setCheck(shop, { checking: null })
    }

    return {
      run,
      reset: () => {
        queue = null
      },
    }
  }

  const lookUpOnBandcamp = async (track: Track, index: number, current: Current) => {
    const hits = await call<Hit[]>('bandcamp_search', { query: `${artistNames(track.artists)[0]} ${withoutVersion(track.title)}` })
    if (!current()) return
    const url = hits.find((hit) => hit.url && sameTrack(track, hit))?.url ?? undefined
    setAt('links', index, url)
    if (!url) return
    // Without a price the link still counts, so a failure stops nothing.
    const price = await call<Price>('bandcamp_price', { url }).catch(() => undefined)
    if (current()) setAt('prices', index, price)
  }

  // Resolves when the next Discogs request may be sent.
  let turn: Promise<unknown> = Promise.resolve()
  /** Nothing, and no request, once the answer is no longer wanted. */
  const askDiscogs = async <T>(current: Current, command: string, args: Record<string, unknown>) => {
    const mine = turn
    turn = mine.then(() => new Promise((done) => setTimeout(done, pause)))
    await mine
    if (!current()) return undefined
    const answer = await call<T>(command, args)
    return current() ? answer : undefined
  }

  const lookUpOnDiscogs = async (track: Track, index: number, current: Current) => {
    const artist = artistNames(track.artists)[0]
    const ids = await askDiscogs<number[]>(current, 'vinyl_candidates', { artist, title: withoutVersion(track.title) })
    let soldOut: Vinyl | undefined
    for (const id of ids ?? []) {
      // null: Discogs no longer has the release.
      const release = await askDiscogs<Offer | null>(current, 'vinyl_offer', { id })
      if (release === undefined) return
      if (!release?.tracks.some((result) => sameTrack(track, result))) continue
      const price = release.for_sale > 0 ? await askDiscogs<Price | null>(current, 'vinyl_price', { id }) : null
      if (price === undefined) return
      if (price) return setAt('vinyls', index, { id, title: release.title, offer: { price, count: release.for_sale } })
      soldOut ??= { id, title: release.title }
    }
    if (soldOut && current()) setAt('vinyls', index, soldOut)
  }

  const queues = {
    bandcamp: createQueue('bandcamp', () => true, lookUpOnBandcamp),
    discogs: createQueue('discogs', () => hasToken, lookUpOnDiscogs),
  }
  const lookUp = async () => {
    await Promise.all([queues.bandcamp.run(), queues.discogs.run()])
  }

  return {
    subscribe: (listener: () => void) => {
      listeners.add(listener)
      return () => void listeners.delete(listener)
    },
    snapshot: () => state,
    /** True once this playlist is listed; false when a newer load has taken over. Throws if it failed, keeping the listed one. */
    load: async (link: string) => {
      const load = ++latestLoad
      set({ isLoading: true })
      try {
        const playlist = await call<Playlist>('load_playlist', { link })
        if (load !== latestLoad) return false
        queues.bandcamp.reset()
        queues.discogs.reset()
        set({ playlist, isLoading: false, links: [], prices: [], vinyls: [], bandcamp: IDLE, discogs: IDLE })
        void lookUp()
        return true
      } catch (error) {
        if (load !== latestLoad) return false
        set({ isLoading: false })
        throw error
      }
    },
    /** null while the library has not been read. */
    setLibrary: (next: FolderOf | null) => {
      folderOf = next
      return lookUp()
    },
    /** Whether a Discogs token is saved; told each time the screen is shown. */
    setToken: (next: boolean) => {
      // A check that stopped because of the token starts again: it may have been replaced since.
      const { stopped } = state.discogs
      if (next && TOKEN_REASONS.some((reason) => stopped?.includes(reason))) setCheck('discogs', { stopped: null })
      hasToken = next
      return queues.discogs.run()
    },
    resume: (shop: Shop) => {
      setCheck(shop, { stopped: null })
      return queues[shop].run()
    },
    open: () => {
      open = true
    },
    close: () => {
      open = false
    },
  }
}
