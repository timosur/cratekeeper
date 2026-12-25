// What the phone page shows and sends. No React, so it can be tested on its own.

import { LIBRARIES, moveRequirements, type LibraryId, type TrackInfo } from '../shared/tracks.ts'

export const UNREACHABLE = "Can't reach Cratekeeper. Check that the Mac is awake, the app is open and the VPN is on."
export const UNPLAYABLE = "This file can't be played on the phone."
export const AUDIO_LOST = 'The audio stopped loading.'

/** Where the audio was, and whether it played. */
type Place = { at: number; playing: boolean }
export type AudioFailure = Place & { network: boolean }

/** What is known about the shown track's audio. */
type Audio = {
  path: string | null
  /** It loaded once, or the connection is what failed: the format is not at fault. */
  works: boolean
  /** Where to go on at the next successful load, after a failure. */
  place: Place | null
  /** Where the reload done without asking started; null while one may still be done. */
  since: number | null
}

type TrackList = { tracks: TrackInfo[]; genres: string[]; can_undo: boolean }

type State = {
  view: 'loading' | 'ready' | 'unavailable' | 'unreachable' | 'unpaired'
  library: LibraryId
  list: TrackList | null
  /** The path of the shown track. */
  shown: string | null
  /** An action is running. */
  busy: boolean
  /** Why the last action failed; stays until the next one. */
  message: string
  /** Why the library is not listed. */
  problem: string
  /** A move waiting for "Keep both" or "Cancel". */
  conflict: { path: string; genre: string; year: string; message: string } | null
  audio: Audio | null
  /** Goes up each time the player has to load the audio again. */
  reload: number
  /** 'lost' offers to reload, 'unplayable' blames the format. */
  audioProblem: 'lost' | 'unplayable' | null
  /** Typed years by library and path. */
  years: Record<string, string>
}

type Fetch = (url: string, init?: RequestInit) => Promise<Response>

export const shownTrack = (state: Pick<State, 'list' | 'shown'>) => state.list?.tracks.find((track) => track.path === state.shown)

const yearKey = (state: State) => `${state.library}:${state.shown}`

/** Why the genres are disabled. */
export function moveHints(track: TrackInfo, typedYear: string | undefined, hasYears: boolean) {
  const { needsYear, needsRating } = moveRequirements(track, typedYear, hasYears)
  return [...(needsYear ? ['Enter a four-digit year first.'] : []), ...(needsRating ? ['Rate the track first.'] : [])]
}

/** The shown track if it is still listed, else the next one of the old list, else the one before. */
function stillShown(old: TrackInfo[], shown: string | null, tracks: TrackInfo[]) {
  const listed = new Set(tracks.map((track) => track.path))
  const at = old.findIndex((track) => track.path === shown)
  const near = at < 0 ? [shown] : [...old.slice(at), ...old.slice(0, at).reverse()].map((track) => track.path)
  return near.find((path) => path !== null && listed.has(path)) ?? tracks[0]?.path ?? null
}

// shortcut: a change may copy to another disk for minutes, so it is given 5; a Mac that falls asleep
// without closing the connection is only reported then.
const TIMEOUTS = { readMs: 15_000, changeMs: 300_000 }

function audioRecovery(get: () => State, set: (change: Partial<State>) => void, load: () => Promise<void>) {
  return {
    /**
     * The player gave up. Reading the list tells a refused request or an unreachable Mac. Else the
     * audio is loaded once more, as a connection that was down for a moment looks like a bad format.
     */
    audioFailed: async ({ network, at, playing }: AudioFailure) => {
      const { shown: path, audio, reload, busy } = get()
      // Kept before the list read, which may fail too. A load that failed reports the start, so the first place counts.
      set({ audio: { path, works: network || !!audio?.works, place: audio?.place ?? { at, playing }, since: audio?.since ?? null } })
      if (!busy) await load()
      const after = get()
      // Coming back to 'ready' has already loaded it again.
      if (after.view !== 'ready' || after.shown !== path || after.reload !== reload || !after.audio?.place) return
      if (after.audio.since === null) set({ audio: { ...after.audio, since: after.audio.place.at }, reload: reload + 1 })
      else set({ audioProblem: after.audio.works ? 'lost' : 'unplayable' })
    },
    retryAudio: () => set({ audioProblem: null, reload: get().reload + 1 }),
    /** The audio is there; where to put it, if it had failed. */
    audioLoaded: () => {
      const { shown: path, audio } = get()
      set({ audio: { path, works: true, place: null, since: audio?.since ?? null }, audioProblem: null })
      return audio?.place ?? null
    },
    /** Playing well away from the last reload: the next failure is a new one. */
    audioPlayed: (at: number) => {
      const { audio } = get()
      if (audio && !audio.place && audio.since !== null && Math.abs(at - audio.since) > 5) set({ audio: { ...audio, since: null } })
    },
  }
}

export function createSession(fetch: Fetch, { readMs, changeMs } = TIMEOUTS) {
  let state: State = { view: 'loading', library: 'electronic', list: null, shown: null, busy: false, message: '', problem: '', conflict: null, audio: null, reload: 0, audioProblem: null, years: {} }
  const listeners = new Set<() => void>()
  const set = (change: Partial<State>) => {
    const before = state.view
    state = { ...state, ...change }
    // The conflict and what is known about the audio belong to one track.
    if (state.conflict && state.conflict.path !== state.shown) state.conflict = null
    if (state.audio && state.audio.path !== state.shown) state.audio = null
    if (!state.audio || state.view !== 'ready') state.audioProblem = null
    // Back with a track whose audio failed, however that happened: load it again.
    else if (before !== 'ready' && state.audio.place) {
      state.audio = { ...state.audio, since: state.audio.place.at }
      state.reload += 1
    }
    listeners.forEach((listener) => listener())
  }
  // Only the answer to the read started last counts.
  let latest = 0
  // The track an undo brought back, to be shown once it is listed.
  let wanted: string | null = null

  const unpaired = () => set({ view: 'unpaired', list: null, shown: null, message: '' })

  const post = (url: string, body: object, ms: number) =>
    fetch(url, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body), signal: AbortSignal.timeout(ms) })

  const load = async () => {
    const read = ++latest
    try {
      const response = await fetch(`/api/${state.library}`, { signal: AbortSignal.timeout(readMs) })
      const text = await response.text()
      if (read !== latest) return
      if (response.status === 401) return unpaired()
      if (!response.ok) return set({ view: 'unavailable', list: null, shown: null, message: '', problem: text || `Cratekeeper answered ${response.status}.` })
      const list = JSON.parse(text) as TrackList
      const back = list.tracks.find((track) => track.path === wanted)?.path
      wanted = null
      set({ view: 'ready', list, shown: back ?? stillShown(state.list?.tracks ?? [], state.shown, list.tracks) })
    } catch {
      if (read === latest) set({ view: 'unreachable' })
    }
  }

  const act = async (run: () => Promise<void>) => {
    if (state.busy) return
    latest++
    set({ busy: true, message: '', conflict: null })
    try {
      await run()
    } finally {
      set({ busy: false })
    }
  }

  /** Sends a change once, whatever happens to it, and then reads the list. */
  const change = async (route: string, body: object, done?: (answer: string) => void, taken?: (message: string) => void) => {
    let status: number
    let answer: string
    try {
      const response = await post(`/api/${state.library}/${route}`, body, changeMs)
      status = response.status
      answer = await response.text()
    } catch {
      return set({ view: 'unreachable' })
    }
    if (status === 401) return unpaired()
    if (status === 409 && taken) taken(answer)
    else if (status >= 300) set({ message: answer || `Cratekeeper answered ${status}.` })
    else done?.(answer)
    await load()
  }

  /** An action on the shown track; nothing without one. */
  const onShown = (run: (track: TrackInfo) => Promise<void>) => {
    const track = state.view === 'ready' ? shownTrack(state) : undefined
    return track ? act(() => run(track)) : Promise.resolve()
  }

  const sendMove = (move: { path: string; genre: string; year: string }, keepBoth: boolean) =>
    change('move', { ...move, keep_both: keepBoth }, undefined, (message) => set({ conflict: { ...move, message } }))

  return {
    subscribe: (listener: () => void) => {
      listeners.add(listener)
      return () => void listeners.delete(listener)
    },
    snapshot: () => state,
    /** At the start and when the page comes back; a running action reads the list itself. */
    reload: () => (state.busy ? Promise.resolve() : load()),
    retry: () => {
      set({ view: 'loading', message: '' })
      return load()
    },
    select: (library: LibraryId) => {
      if (state.busy || library === state.library) return Promise.resolve()
      wanted = null
      set({ library, view: 'loading', list: null, shown: null, message: '' })
      return load()
    },
    step: (by: -1 | 1) => {
      const tracks = state.list?.tracks ?? []
      const next = tracks[tracks.findIndex((track) => track.path === state.shown) + by]
      if (!state.busy && next) set({ shown: next.path, message: '' })
    },
    typedYear: (): string | undefined => state.years[yearKey(state)],
    typeYear: (year: string) => set({ years: { ...state.years, [yearKey(state)]: year } }),
    rate: (stars: number) =>
      onShown(({ path }) =>
        change('rate', { path, stars }, () => {
          const list = state.list!
          set({ list: { ...list, tracks: list.tracks.map((track) => (track.path === path ? { ...track, rating: stars } : track)) } })
        }),
      ),
    move: (genre: string) =>
      onShown((track) => {
        const { moveYear } = moveRequirements(track, state.years[yearKey(state)], LIBRARIES[state.library].hasYears)
        return sendMove({ path: track.path, genre, year: moveYear ?? '' }, false)
      }),
    keepBoth: () => {
      const conflict = state.conflict
      return conflict ? act(() => sendMove({ path: conflict.path, genre: conflict.genre, year: conflict.year }, true)) : Promise.resolve()
    },
    cancel: () => set({ conflict: null }),
    trash: () => onShown(({ path }) => change('trash', { path })),
    undo: () =>
      state.view === 'ready'
        ? act(() =>
            change('undo', {}, (answer) => {
              wanted = (JSON.parse(answer) as { path: string }).path
            }),
          )
        : Promise.resolve(),
    ...audioRecovery(() => state, set, load),
    pair: (code: string) =>
      act(async () => {
        try {
          const response = await post('/api/pair', { code }, readMs)
          if (!response.ok) return set({ message: (await response.text()) || `Cratekeeper answered ${response.status}.` })
        } catch {
          return set({ view: 'unreachable' })
        }
        set({ view: 'loading' })
        await load()
      }),
  }
}

export type Session = ReturnType<typeof createSession>
