// The queue player: one audio element that plays a list track after track, whichever screen is shown.
// No React, so it can be tested with a fake element; `getPlayer()` makes the one the app uses.
import { call, fileUrl, onMac } from '../shared/backend.ts'
import { getCover } from '../shared/covers.ts'
import { phoneElement } from '../screens/sort/phoneElement.ts'
import { AUDIO_LOST, createAudioRecovery } from '../screens/sort/audioRecovery.ts'
import { current, next, played, previous, skip, start, startShuffled, toggleShuffle, type Queue, type QueueItem } from './queue.ts'

const SHUFFLE_KEY = 'player.shuffle'
// MediaError codes; the global isn't there in tests.
const MEDIA_ERR_NETWORK = 2

export type PlayerState = { queue: Queue | null; playing: boolean; shuffle: boolean; cover: string | null }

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

/** Lock screen and media keys. */
function bindSession(session: MediaSession, el: HTMLAudioElement, api: Pick<Player, 'play' | 'pause' | 'previous' | 'next' | 'seek'>) {
  session.setActionHandler('play', api.play)
  session.setActionHandler('pause', api.pause)
  session.setActionHandler('previoustrack', api.previous)
  session.setActionHandler('nexttrack', api.next)
  session.setActionHandler('seekto', (details) => el.duration && details.seekTime != null && api.seek(details.seekTime / el.duration))
}

export function createPlayer(deps: PlayerDeps) {
  const { element: el, session } = deps
  let state: PlayerState = { queue: null, playing: false, shuffle: deps.storage.getItem(SHUFFLE_KEY) === 'yes', cover: null }
  const listeners = new Set<() => void>()
  /** Whether the element is the queue's. The phone's one element is also Sort's. */
  let ownedSrc: string | null = null
  let lost = false
  let say: (message: string) => void = () => {}
  /** Library paths, or null while they aren't read. */
  let known: Set<string> | null = null

  const set = (patch: Partial<PlayerState>) => {
    state = { ...state, ...patch }
    listeners.forEach((listener) => listener())
  }
  const owns = () => ownedSrc !== null && el.getAttribute('src') === ownedSrc
  const release = () => {
    ownedSrc = null
    delete el.dataset.queue
    set({ playing: false })
  }
  const item = () => current(state.queue!)

  const recovery = createAudioRecovery({
    reachable: () => deps.reachable(item().path),
    load: () => el.load(),
    show: (problem) => {
      if (!state.queue) return
      lost = problem === 'lost'
      if (problem === 'unplayable') {
        const track = item()
        void deps.gone(track.path).catch(() => false).then((gone) => state.queue && item() === track && skipCurrent(gone ? 'not in the library any more' : "can't be played"))
      } else if (lost) say(AUDIO_LOST)
    },
  })

  const load = () => {
    const track = item()
    recovery.reset()
    ownedSrc = deps.url(track.path)
    el.dataset.queue = 'yes'
    el.setAttribute('src', ownedSrc)
    void el.play().catch(() => undefined)
    set({ cover: null })
    showTrack(deps, track, () => !!state.queue && item() === track, (cover) => set({ cover }))
  }

  function skipCurrent(reason: string) {
    say(`Skipped ${fileName(item().path)}: ${reason}.`)
    const after = skip(state.queue!)
    if (after) move(after)
    else stopPlaying()
  }

  function stopPlaying() {
    if (owns()) el.pause()
    set({ playing: false })
  }

  /** Plays what the queue points to, or skips it when the library doesn't have it any more. */
  function move(queue: Queue) {
    set({ queue })
    if (known && !known.has(item().path)) skipCurrent('not in the library any more')
    else load()
  }

  const advance = () => {
    const after = state.queue && next(state.queue)
    if (after) move(after)
    else stopPlaying()
  }

  const play = () => {
    if (!state.queue) return
    if (lost) recovery.retry()
    else if (!owns() || el.ended) load()
    else if (el.paused) void el.play().catch(() => undefined)
  }

  const api = {
    getState: () => state,
    subscribe: (listener: () => void) => {
      listeners.add(listener)
      return () => void listeners.delete(listener)
    },
    media: el,
    /** Where messages go, and which tracks the library has; null while that isn't known. */
    configure: (options: { say?: (message: string) => void; known?: Set<string> | null }) => {
      if (options.say) say = options.say
      if (options.known !== undefined) known = options.known
    },
    start: (items: QueueItem[], index: number) => {
      if (!items[index]) return
      // The remembered choice, not the last "Shuffle all".
      const shuffle = deps.storage.getItem(SHUFFLE_KEY) === 'yes'
      set({ shuffle })
      move(start(items, index, shuffle, deps.rng))
    },
    /** Shuffles this queue only; the remembered choice stays. */
    shuffleAll: (items: QueueItem[]) => {
      if (!items.length) return
      set({ shuffle: true })
      move(startShuffled(items, deps.rng))
    },
    play,
    togglePlay: () => (owns() && !el.paused ? el.pause() : play()),
    /** Pauses the queue, for another player that starts. */
    pause: () => owns() && el.pause(),
    next: () => {
      const after = state.queue && next(state.queue)
      if (after) move(after)
    },
    previous: () => {
      if (!state.queue) return
      const back = previous(state.queue, owns() ? el.currentTime : 0)
      if (back.restart) load()
      else move(back.queue)
    },
    seek: (fraction: number) => {
      if (!owns() || !el.duration) return
      el.currentTime = fraction * el.duration
      void el.play().catch(() => undefined)
    },
    toggleShuffle: () => {
      const shuffle = !state.shuffle
      deps.storage.setItem(SHUFFLE_KEY, shuffle ? 'yes' : 'no')
      set({ shuffle, queue: state.queue && toggleShuffle(state.queue, deps.rng) })
    },
    /** The library was switched: nothing stays queued. */
    stop: () => {
      if (owns()) {
        el.pause()
        el.removeAttribute('src')
        el.load()
      }
      release()
      lost = false
      known = null
      set({ queue: null, cover: null })
      if (session) session.metadata = null
    },
  }

  el.addEventListener('play', () => owns() && set({ playing: true }))
  el.addEventListener('pause', () => owns() && set({ playing: false }))
  el.addEventListener('playing', () => state.queue && owns() && (state = { ...state, queue: played(state.queue) }))
  // The phone's element is Sort's too: another source means the queue is no longer playing.
  const taken = () => ownedSrc !== null && !owns() && release()
  el.addEventListener('loadstart', taken)
  el.addEventListener('play', taken)
  el.addEventListener('ended', () => owns() && advance())
  el.addEventListener('error', () => {
    if (!owns() || !state.queue) return
    const network = el.error?.code === MEDIA_ERR_NETWORK
    void recovery.failed({ network, at: el.currentTime, playing: !el.paused })
  })
  el.addEventListener('loadedmetadata', () => {
    if (!owns()) return
    const from = recovery.loaded()
    if (!from) return
    el.currentTime = from.at
    if (from.playing) void el.play().catch(() => undefined)
  })
  el.addEventListener('timeupdate', () => owns() && !el.paused && !el.seeking && recovery.played(el.currentTime))
  // A row's player elsewhere starts: only one thing plays at a time.
  deps.doc.addEventListener('play', (event) => event.target !== el && api.pause(), true)

  if (session) bindSession(session, el, api)
  return api
}

let shared: Player | undefined

/** The one player of the app, made when first needed. */
export function getPlayer() {
  shared ??= createPlayer({
    element: onMac ? new Audio() : phoneElement(),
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
  })
  return shared
}
