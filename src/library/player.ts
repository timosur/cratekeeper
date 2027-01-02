// The queue player: plays a list track after track, whichever screen is shown. On one audio element, or with
// auto mix on decks that blend them (`output.ts`). No React, so it can be tested with fakes; `getPlayer()`
// makes the one the app uses.
import { call, fileUrl, onMac } from '../shared/backend.ts'
import { getCover } from '../shared/covers.ts'
import type { Grid } from './autoMix.ts'
import type { Preview } from './blend.ts'
import { Deck } from './deck.ts'
import { createOutput, type Mix } from './output.ts'
import { AUDIO_LOST, createAudioRecovery } from '../screens/sort/audioRecovery.ts'
import { current, next, played, previous, skip, start, startShuffled, toggleShuffle, type Queue, type QueueItem } from './queue.ts'

const SHUFFLE_KEY = 'player.shuffle'
const AUTO_MIX_KEY = 'player.autoMix'
// MediaError codes; the global isn't there in tests.
const MEDIA_ERR_NETWORK = 2

/** How auto mix will pass into the next track; no track when the last one is already blending in. */
export type Upcoming = { track: QueueItem | null; blend: Preview }

export type PlayerState = { queue: Queue | null; playing: boolean; shuffle: boolean; cover: string | null; autoMix: boolean | undefined; upcoming: Upcoming | null; barHidden: boolean }

export type PlayerDeps = {
  element: HTMLAudioElement
  /** The element's address for a track. */
  url: (path: string) => string
  /** Resolves once the Mac answers for the track's library; rejects if it refuses. */
  reachable: (path: string) => Promise<unknown>
  /** Whether the Mac says the track's own file is gone (a 404), which a stale list of the library can't tell. */
  gone: (path: string) => Promise<boolean>
  /** The track's picture as a `data:` URL. */
  cover: (path: string) => Promise<string | null>
  storage: Pick<Storage, 'getItem' | 'setItem'>
  doc: Pick<Document, 'addEventListener'>
  session?: MediaSession
  metadata: (init: { title: string; artist: string; artwork: { src: string }[] }) => MediaMetadata
  rng?: () => number
  /** Where auto mix is offered: makes its audio. */
  mix?: () => Mix
}

const fileName = (path: string) => path.slice(path.lastIndexOf('/') + 1)

/** Hands the track to the lock screen, and its cover once it has been read. */
function showTrack(deps: PlayerDeps, track: QueueItem, stillCurrent: () => boolean, shown: (cover: string) => void) {
  const { session } = deps
  const update = (src?: string) => {
    if (session) session.metadata = deps.metadata({ title: track.title || track.label, artist: track.artist ?? '', artwork: src ? [{ src }] : [] })
  }
  update()
  void deps
    .cover(track.path)
    .then((src) => {
      if (!src || !stillCurrent()) return
      shown(src)
      update(src)
    })
    .catch(() => undefined)
}

export type Player = ReturnType<typeof createPlayer>

/** Lock screen and media keys. While Sort's player sounds, play and pause go to it instead of the queue. */
function keySession(session: MediaSession | undefined, duration: () => number, api: Pick<Player, 'play' | 'pause' | 'previous' | 'next' | 'seek'>) {
  /** Sort's player while it sounds, null for the queue. */
  let held: { play: () => void; pause: () => void } | null = null
  if (!session) return () => {}
  session.setActionHandler('play', () => (held?.play ?? api.play)())
  session.setActionHandler('pause', () => (held?.pause ?? api.pause)())
  session.setActionHandler('previoustrack', api.previous)
  session.setActionHandler('nexttrack', api.next)
  session.setActionHandler('seekto', (details) => duration() && details.seekTime != null && api.seek(details.seekTime / duration()))
  return (player: { play: () => void; pause: () => void } | null) => {
    held = player
  }
}

/** The track the queue plays after this one; null at the end or when the library doesn't have it. */
function upcoming(queue: Queue | null, known: Set<string> | null) {
  const after = queue && next(queue)
  const track = after && current(after)
  return track && (!known || known.has(track.path)) ? track : null
}

function coming(output: ReturnType<typeof createOutput>, queue: Queue | null, known: Set<string> | null): Upcoming | null {
  const blend = output.preview()
  return blend && { track: upcoming(queue, known), blend }
}

/** Seeks a newly loaded track to its start time, and handles the element's own troubles, which a deck doesn't have: a lost connection, or a file it can't play. */
function recoverElement(
  deps: PlayerDeps,
  output: ReturnType<typeof createOutput>,
  queue: { track: () => QueueItem | null; skip: (reason: string) => void; say: (message: string) => void },
) {
  const el = deps.element
  /** The track last loaded, and where the element still has to seek to once it has it. */
  const pending = { path: '', at: 0 }
  let lost = false
  const recovery = createAudioRecovery({
    reachable: () => deps.reachable(queue.track()!.path),
    load: () => el.load(),
    show: (problem) => {
      const track = queue.track()
      if (!track) return
      lost = problem === 'lost'
      if (problem === 'unplayable') {
        void deps.gone(track.path).catch(() => false).then((gone) => queue.track() === track && queue.skip(gone ? 'not in the library any more' : "can't be played"))
      } else if (lost) queue.say(AUDIO_LOST)
    },
  })
  /** Whether the element has the track; events can still arrive after `stop`. */
  const has = () => output.onElement && output.loaded()
  el.addEventListener('error', () => {
    if (!has() || !queue.track()) return
    const network = el.error?.code === MEDIA_ERR_NETWORK
    void recovery.failed({ network, at: pending.at || el.currentTime, playing: !el.paused })
  })
  el.addEventListener('loadedmetadata', () => {
    if (!has()) return
    const from = recovery.loaded()
    const begin = pending.at
    pending.at = 0
    if (!from) {
      if (begin) el.currentTime = begin
      return
    }
    el.currentTime = from.at
    if (from.playing) void el.play().catch(() => undefined)
  })
  el.addEventListener('timeupdate', () => has() && !el.paused && !el.seeking && recovery.played(el.currentTime))
  return {
    pending,
    reset: recovery.reset,
    /** A track is about to be loaded, to begin at `at`. */
    begin: (path: string, at: number) => {
      recovery.reset()
      Object.assign(pending, { path, at })
    },
    /** Tries again if the connection was lost; false when it wasn't. */
    retried: () => {
      if (lost) recovery.retry()
      return lost
    },
    forget: () => {
      lost = false
    },
  }
}

/** Hiding and showing the now-playing bar; the queue stays either way. */
function barControls(set: (patch: Partial<PlayerState>) => void, pause: () => void) {
  return {
    hideBar: () => set({ barHidden: true }),
    showBar: () => set({ barHidden: false }),
    /** Another player starts: pauses the queue and hides its bar. */
    giveWay: () => {
      pause()
      set({ barHidden: true })
    },
  }
}

/** For what never plays on a deck, like a set. */
function elementControls(
  el: HTMLAudioElement,
  output: ReturnType<typeof createOutput>,
  pending: { path: string; at: number },
  getQueue: () => Queue | null,
  setQueue: (queue: Queue) => void,
  load: (at: number, autoplay: boolean) => void,
) {
  /** The path of the queue's track in the element, or null. */
  const loadedPath = () => (output.onElement && output.loaded() ? pending.path : null)
  return {
    /** Has the queue's track only while `loadedPath` answers. */
    element: el,
    loadedPath,
    /** The current track's file was renamed: in the element it goes on from its new path at the same place. */
    renamed: (from: string, to: Partial<QueueItem> & { path: string }) => {
      const queue = getQueue()
      if (!queue || current(queue).path !== from) return
      const inElement = loadedPath() !== null
      const at = pending.at || el.currentTime
      setQueue({ ...queue, items: queue.items.map((entry) => (entry.path === from ? { ...entry, ...to } : entry)) })
      if (inElement) load(at, !el.paused)
    },
  }
}

export function createPlayer(deps: PlayerDeps) {
  const { element: el, session } = deps
  const remembered = (key: string) => deps.storage.getItem(key) === 'yes'
  let state: PlayerState = { queue: null, playing: false, shuffle: remembered(SHUFFLE_KEY), cover: null, autoMix: deps.mix && remembered(AUTO_MIX_KEY), upcoming: null, barHidden: false }
  const listeners = new Set<() => void>()
  let say: (message: string) => void = () => {}
  /** Library paths, or null while they aren't read. */
  let known: Set<string> | null = null

  const set = (patch: Partial<PlayerState>) => {
    state = { ...state, ...patch }
    state.upcoming = coming(output, state.queue, known)
    // Without an element that plays, the Mac can't tell by itself whether something does.
    if (session && deps.mix) session.playbackState = output.onElement ? 'none' : state.playing ? 'playing' : 'paused'
    listeners.forEach((listener) => listener())
  }
  const item = () => current(state.queue!)

  const show = () => {
    const track = item()
    set({ cover: null })
    showTrack(deps, track, () => !!state.queue && item() === track, (cover) => set({ cover }))
  }

  const load = (at = 0, autoplay = true) => {
    recovery.begin(item().path, at)
    output.load(item().path, item().length, autoplay)
    show()
  }

  function skipCurrent(reason: string) {
    say(`Skipped ${fileName(item().path)}: ${reason}.`)
    const after = skip(state.queue!)
    if (after) move(after)
    else stopPlaying()
  }

  function stopPlaying() {
    pause()
    set({ playing: false })
  }

  /** Plays what the queue points to, or skips it when the library doesn't have it any more. */
  function move(queue: Queue) {
    set({ queue })
    if (known && !known.has(item().path)) skipCurrent('not in the library any more')
    else load(item().startAt)
  }

  const advance = () => {
    const after = state.queue && next(state.queue)
    if (after) move(after)
    else stopPlaying()
  }

  const output = createOutput({
    element: el,
    url: deps.url,
    mix: deps.mix,
    mixing: () => !!state.autoMix,
    wantsToPlay: () => state.playing,
    playing: () => state.queue && item(),
    next: () => upcoming(state.queue, known),
    advanced: () => {
      set({ queue: played(next(state.queue!)!), playing: true })
      recovery.reset()
      show()
    },
    say: (message) => say(message),
    // Asked on every time update: the bar is drawn again only for something new.
    changed: () => JSON.stringify(coming(output, state.queue, known)) !== JSON.stringify(state.upcoming) && set({}),
    on: {
      play: () => set({ playing: true }),
      pause: () => set({ playing: false }),
      playing: () => state.queue && (state = { ...state, queue: played(state.queue) }),
      ended: advance,
    },
  })

  const recovery = recoverElement(deps, output, { track: () => state.queue && item(), skip: skipCurrent, say: (message) => say(message) })

  const play = () => {
    // The queue is what plays again, so its bar is back.
    set({ barHidden: false })
    if (!state.queue || recovery.retried()) return
    if (!output.loaded() || output.media.ended) load()
    else if (output.media.paused) void output.media.play().catch(() => undefined)
  }

  const pause = () => {
    output.end()
    if (output.loaded()) output.media.pause()
  }

  /** A queue was started. A blend of the old one must be over before the queue is replaced. */
  const begin = (queue: Queue) => {
    output.newQueue()
    move(queue)
  }

  const api = {
    getState: () => state,
    subscribe: (listener: () => void) => {
      listeners.add(listener)
      return () => void listeners.delete(listener)
    },
    media: output.events,
    /** Where messages go, and which tracks the library has; null while that isn't known. */
    configure: (options: { say?: (message: string) => void; known?: Set<string> | null }) => {
      if (options.say) say = options.say
      if (options.known === undefined) return
      known = options.known
      output.tick()
    },
    start: (items: QueueItem[], index: number) => {
      if (!items[index]) return
      output.end()
      // The remembered choice, not the last "Shuffle all".
      const shuffle = remembered(SHUFFLE_KEY)
      set({ shuffle, barHidden: false })
      begin(start(items, index, shuffle, deps.rng))
    },
    /** Shuffles this queue only; the remembered choice stays. */
    shuffleAll: (items: QueueItem[]) => {
      if (!items.length) return
      output.end()
      set({ shuffle: true, barHidden: false })
      begin(startShuffled(items, deps.rng))
    },
    play, pause,
    togglePlay: () => (output.loaded() && !output.media.paused ? api.pause() : play()),
    ...barControls(set, pause),
    next: () => {
      output.end()
      const after = state.queue && next(state.queue)
      if (after) move(after)
    },
    previous: () => {
      output.end()
      if (!state.queue) return
      const back = previous(state.queue, output.loaded() ? output.heard() : 0)
      if (back.restart) load()
      else move(back.queue)
    },
    seek: (fraction: number) => output.seek(fraction, load),
    toggleShuffle: () => {
      output.settle()
      const shuffle = !state.shuffle
      deps.storage.setItem(SHUFFLE_KEY, shuffle ? 'yes' : 'no')
      set({ shuffle, queue: state.queue && toggleShuffle(state.queue, deps.rng) })
      output.tick()
    },
    toggleAutoMix: () => {
      if (state.autoMix === undefined) return
      const autoMix = !state.autoMix
      deps.storage.setItem(AUTO_MIX_KEY, autoMix ? 'yes' : 'no')
      set({ autoMix })
      if (!autoMix) output.off()
      else if (state.queue) output.adopt(item().path, item().length)
    },
    /** The library was switched: nothing stays queued. */
    stop: () => {
      output.stop()
      recovery.forget()
      known = null
      set({ queue: null, playing: false, cover: null })
      if (session) session.metadata = null
    },
  }

  // A row's player elsewhere starts: only one thing plays at a time.
  deps.doc.addEventListener('play', (event) => event.target !== el && api.giveWay(), true)

  // While Sort's player sounds, the media keys control it instead of the queue.
  const holdKeys = keySession(session, () => output.media.duration, api)
  return { ...api, holdKeys, ...elementControls(el, output, recovery.pending, () => state.queue, (queue) => set({ queue }), load) }
}

/** The decks of auto mix. Two decoded tracks are too much for a phone, so only the Mac has them. */
function makeMix(): Mix {
  const context = new AudioContext()
  return { context, decks: [new Deck(context), new Deck(context)], beats: (path) => call<Grid | null>('track_beats', { path }) }
}

let shared: Player | undefined

/** For actions that rename a file: without a player there is nothing to follow. */
export const followRename = (from: string, to: Partial<QueueItem> & { path: string }) => shared?.renamed(from, to)

/** The one player of the app, made when first needed. */
export function getPlayer() {
  shared ??= createPlayer({
    // Not Sort's, on the phone either: Sort pauses the queue whenever its own element plays.
    element: new Audio(),
    url: fileUrl,
    // The phone's list can be stale, so a 404 on the track itself means it left the library.
    gone: async (path) => !onMac && (await fetch(fileUrl(path), { headers: { Range: 'bytes=0-0' } })).status === 404,
    // On the phone a path starts with the library's made-up folder; the Mac has no connection to lose.
    reachable: (path) => (onMac ? Promise.resolve() : call('check_library_root', { library: path.split('/')[1] ?? '', root: `/${path.split('/')[1] ?? ''}` })),
    cover: (path) => getCover(path),
    storage: localStorage,
    doc: document,
    session: 'mediaSession' in navigator ? navigator.mediaSession : undefined,
    metadata: (init) => new MediaMetadata(init),
    mix: onMac ? makeMix : undefined,
  })
  return shared
}
