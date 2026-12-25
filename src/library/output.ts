// What the queue player plays on: its audio element, or with auto mix one of two decks. Controls act on
// `media`; `events` follows it, so a listener stays with the current track.
// A track longer than MAX_LENGTH isn't decoded: it plays on the element, without a blend.
import { MAX_LENGTH, type Grid } from './autoMix.ts'
import { createBlend, type BlendTrack, type Preview } from './blend.ts'
import type { Deck } from './deck.ts'

const EVENTS = ['play', 'pause', 'playing', 'ended', 'timeupdate'] as const

export type Mix = { context: Pick<AudioContext, 'currentTime'>; decks: [Deck, Deck]; beats: (path: string) => Promise<Grid | null> }

export type OutputDeps = {
  element: HTMLAudioElement
  url: (path: string) => string
  /** Makes the decks, when first needed. */
  mix?: () => Mix
  /** Whether auto mix is on. */
  mixing: () => boolean
  /** Whether the bar says the queue plays. */
  wantsToPlay: () => boolean
  playing: () => BlendTrack | null
  next: () => BlendTrack | null
  /** A blend began: the queue moves on to the track that is now on `media`. */
  advanced: () => void
  say: (message: string) => void
  /** `preview` may answer something else. */
  changed: () => void
  /** Events of the current track. */
  on: Record<Exclude<(typeof EVENTS)[number], 'timeupdate'>, () => void>
}

const quietly = (played: Promise<void>) => void played.catch(() => undefined)

export function createOutput(deps: OutputDeps) {
  const el = deps.element
  let media: HTMLAudioElement | Deck = el
  let blend: ReturnType<typeof createBlend> | undefined
  /** Counts what was asked for, so a track decoded too late is dropped. */
  let ticket = 0
  /** Where in the current track its blend started. */
  let entry = 0
  const events = new (class extends EventTarget {
    get currentTime() {
      return media.currentTime
    }
    get duration() {
      return media.duration
    }
  })()

  const loaded = () => (media === el ? el.getAttribute('src') !== null : (media as Deck).src !== null)
  const tick = () => {
    if (deps.mixing() && media !== el) blend!.tick()
    deps.changed()
  }

  const listen = (source: HTMLAudioElement | Deck) => {
    for (const type of EVENTS) {
      source.addEventListener(type, () => {
        // A blend can begin and the outgoing track end between two time updates.
        if (type === 'ended') blend?.settle()
        if (source !== media || !loaded()) return
        if (type === 'timeupdate') tick()
        else deps.on[type]()
        events.dispatchEvent(new Event(type))
      })
    }
  }
  listen(el)

  const mixer = () => {
    if (blend) return blend
    const { context, decks, beats } = deps.mix!()
    decks.forEach(listen)
    blend = createBlend({
      context,
      decks,
      beats,
      url: deps.url,
      playing: deps.playing,
      next: deps.next,
      say: deps.say,
      changed: deps.changed,
      advance: (at) => {
        media = blend!.current
        entry = at
        deps.advanced()
      },
    })
    return blend
  }

  const dropElement = () => {
    if (el.getAttribute('src') === null) return
    el.pause()
    el.removeAttribute('src')
    el.load()
  }

  const toElement = (path: string, play: boolean) => {
    blend?.stop()
    media = el
    el.setAttribute('src', deps.url(path))
    if (play) quietly(el.play())
  }

  return {
    events,
    get media() {
      return media
    },
    get onElement() {
      return media === el
    },
    loaded,
    tick,
    /** How the current track will pass into the next; null with auto mix off. */
    preview: (): Preview | null => {
      if (!deps.mixing()) return null
      if (media !== el) return blend!.preview()
      return deps.next() && (deps.playing()?.length ?? el.duration) > MAX_LENGTH ? 'long' : null
    },
    /** Starts a track: decoded while auto mix is on, on the element if it can't be. */
    load: (path: string, length = 0, play = true) => {
      const request = ++ticket
      entry = 0
      if (!deps.mixing() || length > MAX_LENGTH) return toElement(path, play)
      const decoded = mixer().load(deps.url(path))
      const deck = blend!.current
      media = deck
      if (play) void deck.play()
      dropElement()
      void decoded.then((ok) => {
        if (request === ticket && !(ok && deck.duration <= MAX_LENGTH)) toElement(path, deps.wantsToPlay())
      })
    },
    /** Auto mix was turned on: the element's track moves to a deck at the same place once it is decoded. */
    adopt: (path: string, length = 0) => {
      if (media !== el || !loaded() || el.ended || el.error || length > MAX_LENGTH) return
      const request = ++ticket
      const decoded = mixer().load(deps.url(path))
      const deck = blend!.current
      void decoded.then((ok) => {
        if (request !== ticket || el.ended) return
        if (!ok || deck.duration > MAX_LENGTH) return blend!.stop()
        const play = !el.paused
        media = deck
        deck.currentTime = el.currentTime
        if (play) void deck.play()
        // Silent, so no event says that the queue is now paused on a deck.
        else deps.on.pause()
        dropElement()
      })
    },
    /** Auto mix was turned off: a track on a deck stays there until it ends. */
    off: () => {
      if (media !== el) return blend!.off()
      ticket++
      blend?.stop()
    },
    end: () => blend?.end(),
    settle: () => blend?.settle(),
    newQueue: () => blend?.newQueue(),
    /** How long the current track has been heard, for "Previous". */
    heard: () => (media === el ? el.currentTime : (media.currentTime - entry) / (media as Deck).rate),
    /** Plays from `fraction` of the track; `reload` loads it again where a deck has let go of it. */
    seek: (fraction: number, reload: () => void) => {
      blend?.end()
      if (!loaded() || !media.duration) return
      const at = fraction * media.duration
      if (media !== el && media.ended) reload()
      entry = 0
      media.currentTime = at
      quietly(media.play())
    },
    stop: () => {
      ticket++
      blend?.stop()
      media = el
      dropElement()
    },
  }
}
