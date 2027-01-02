import assert from 'node:assert/strict'
import { mock, test } from 'node:test'
import { installBackend } from '../shared/backend.ts'
import { tauriBackend } from '../shared/tauriBackend.ts'
import { barButtons, showsBar } from '../shell/nowPlayingButtons.ts'
import { phoneElement } from '../screens/sort/phoneElement.ts'
import { createPlayer, getPlayer } from './player.ts'
import type { Grid } from './autoMix.ts'
import { Deck } from './deck.ts'
import { fakeAudio } from './fakeAudio.ts'
import { current, type QueueItem } from './queue.ts'

installBackend(tauriBackend)

type Handler = (event: { target: unknown }) => void

/** Just enough of an audio element and a document to play a queue. */
class Fake {
  listeners = new Map<string, Handler[]>()
  attrs = new Map<string, string>()
  dataset: Record<string, string> = {}
  paused = true
  ended = false
  currentTime = 0
  duration = 100
  seeking = false
  error: { code: number } | null = null
  loads = 0
  addEventListener(type: string, handler: Handler) {
    this.listeners.set(type, [...(this.listeners.get(type) ?? []), handler])
  }
  emit(type: string, target: unknown = this) {
    this.listeners.get(type)?.forEach((handler) => handler({ target }))
  }
  getAttribute = (name: string) => this.attrs.get(name) ?? null
  setAttribute(name: string, value: string) {
    this.attrs.set(name, value)
    this.emit('loadstart')
  }
  removeAttribute = (name: string) => void this.attrs.delete(name)
  load() {
    this.loads++
  }
  play() {
    this.paused = false
    this.emit('play')
    return Promise.resolve()
  }
  pause() {
    this.paused = true
    this.emit('pause')
  }
}

const item = (name: string): QueueItem => ({ path: `/electronic/${name}.mp3`, label: name })
const settle = () => new Promise((resolve) => setTimeout(resolve, 0))

function setup(options: { gone?: (path: string) => Promise<boolean>; cover?: () => Promise<string | null>; noSession?: boolean } = {}) {
  const el = new Fake()
  const doc = new Fake()
  const handlers = new Map<string, (details: object) => void>()
  const session = { metadata: null as unknown, setActionHandler: (name: string, handler: never) => void handlers.set(name, handler) }
  const messages: string[] = []
  const stored = new Map<string, string>()
  const player = createPlayer({
    element: el as unknown as HTMLAudioElement,
    url: (path) => `http://mac${path}`,
    reachable: async () => {},
    gone: options.gone ?? (async () => false),
    cover: options.cover ?? (async () => null),
    storage: { getItem: (key) => stored.get(key) ?? null, setItem: (key, value) => void stored.set(key, value) },
    doc,
    session: options.noSession ? undefined : (session as unknown as MediaSession),
    metadata: (init) => init as unknown as MediaMetadata,
  })
  player.configure({ say: (message) => messages.push(message) })
  const playing = () => el.getAttribute('src')?.split('/').pop()
  return { el, doc, player, handlers, messages, session, playing, stored }
}

void test('the next track plays when one ends, and the last one ends the queue on itself', () => {
  const on = setup()
  on.player.start(['A', 'B'].map(item), 0)
  assert.equal(on.playing(), 'A.mp3')
  on.el.emit('ended')
  assert.equal(on.playing(), 'B.mp3')
  on.el.emit('ended')
  assert.equal(on.player.getState().playing, false)
  assert.equal(on.playing(), 'B.mp3')
  assert.equal(on.player.getState().queue?.pos, 1)
})

void test('a queued track that left the library is skipped with a message and the next one plays', () => {
  const on = setup()
  on.player.configure({ known: new Set(['/electronic/A.mp3', '/electronic/C.mp3']) })
  on.player.start(['A', 'B', 'C'].map(item), 0)
  on.el.emit('ended')
  assert.deepEqual(on.messages, ['Skipped B.mp3: not in the library any more.'])
  assert.equal(on.playing(), 'C.mp3')
})

void test('a track that cannot be decoded is skipped after one reload', async () => {
  const on = setup()
  on.player.start(['A', 'B'].map(item), 0)
  on.el.error = { code: 4 }
  on.el.emit('error')
  await settle()
  assert.equal(on.el.loads, 1)
  on.el.emit('error')
  await settle()
  assert.deepEqual(on.messages, ["Skipped A.mp3: can't be played."])
  assert.equal(on.playing(), 'B.mp3')
})

void test('a lost connection reloads and does not skip through the queue', async () => {
  const on = setup()
  on.player.start(['A', 'B', 'C'].map(item), 0)
  on.el.error = { code: 2 }
  on.el.emit('error')
  await settle()
  on.el.emit('error')
  await settle()
  assert.equal(on.playing(), 'A.mp3')
  assert.equal(on.player.getState().queue?.pos, 0)
  assert.deepEqual(on.messages, ['The audio stopped loading.'])
})

void test('another player starting pauses the queue and keeps it', () => {
  const on = setup()
  on.player.start(['A', 'B'].map(item), 0)
  assert.equal(on.player.getState().playing, true)
  on.doc.emit('play', {})
  assert.equal(on.el.paused, true)
  assert.equal(on.player.getState().playing, false)
  assert.notEqual(on.player.getState().queue, null)
})

void test('the bar hides when another player starts and is back when the queue plays again', () => {
  const on = setup()
  const shown = () => showsBar(on.player.getState())
  on.player.start(['A', 'B'].map(item), 0)
  on.doc.emit('play', {})
  assert.equal(shown(), false)
  on.player.togglePlay()
  assert.equal(shown(), true)
  on.player.giveWay()
  assert.equal(on.player.getState().playing, false)
  assert.equal(shown(), false)
  on.player.start(['C'].map(item), 0)
  assert.equal(shown(), true)
})

void test('hiding the bar keeps the queue playing, and it stays hidden for the next track', () => {
  const on = setup()
  on.player.start(['A', 'B'].map(item), 0)
  on.player.hideBar()
  on.el.emit('ended')
  assert.equal(on.playing(), 'B.mp3')
  assert.equal(on.player.getState().playing, true)
  assert.equal(showsBar(on.player.getState()), false)
  on.player.showBar()
  assert.equal(showsBar(on.player.getState()), true)
})

void test("on the phone the queue has an element of its own, so Sort's player can't pause it", () => {
  const made: Fake[] = []
  class Recorded extends Fake {
    constructor() {
      super()
      made.push(this)
    }
  }
  Object.assign(globalThis, { Audio: Recorded, document: new Fake(), localStorage: { getItem: () => null, setItem: () => {} } })
  installBackend({ ...tauriBackend, onMac: false, fileUrl: (path) => `http://mac${path}` })
  try {
    const sorts = phoneElement() as unknown as Fake
    getPlayer().start([item('A')], 0)
    assert.equal(sorts.getAttribute('src'), null)
    assert.deepEqual(made.filter((element) => element.getAttribute('src') !== null).length, 1)
    getPlayer().stop()
  } finally {
    installBackend(tauriBackend)
  }
})

void test('switching the library clears the queue and stops the audio', () => {
  const on = setup()
  on.player.start(['A', 'B'].map(item), 0)
  on.player.stop()
  assert.equal(on.player.getState().queue, null)
  assert.equal(on.el.getAttribute('src'), null)
  assert.equal(on.el.paused, true)
})

void test('the lock screen and media keys control the queue', () => {
  const on = setup()
  on.player.start(['A', 'B'].map(item), 0)
  assert.deepEqual(on.session.metadata, { title: 'A', artist: '', artwork: [] })
  on.handlers.get('nexttrack')!({})
  assert.equal(on.playing(), 'B.mp3')
  assert.equal((on.session.metadata as { title: string }).title, 'B')
  on.handlers.get('pause')!({})
  assert.equal(on.el.paused, true)
  on.handlers.get('play')!({})
  assert.equal(on.el.paused, false)
})

void test('the media keys control Sort\'s player while it sounds, and the queue again after it pauses', () => {
  const on = setup()
  on.player.start(['A', 'B'].map(item), 0)
  // Sort's player sounds: play and pause go to it, not the queue.
  let sortPlayed = 0
  let sortPaused = 0
  on.player.holdKeys({ play: () => sortPlayed++, pause: () => sortPaused++ })
  on.handlers.get('pause')!({})
  assert.equal(sortPaused, 1)
  assert.equal(on.el.paused, false)
  on.handlers.get('play')!({})
  assert.equal(sortPlayed, 1)
  // Sort pauses: the keys control the queue again.
  on.player.holdKeys(null)
  on.handlers.get('pause')!({})
  assert.equal(on.el.paused, true)
  on.handlers.get('play')!({})
  assert.equal(on.el.paused, false)
})

void test('shuffle all queues every track shuffled', () => {
  const on = setup()
  on.player.shuffleAll(['A', 'B', 'C', 'D'].map(item))
  assert.equal(on.player.getState().queue?.items.length, 4)
  assert.equal(on.player.getState().shuffle, true)
})

void test('previous within 3 seconds goes back, later it starts the track again', () => {
  const on = setup()
  on.player.start(['A', 'B'].map(item), 1)
  on.el.currentTime = 10
  on.player.previous()
  assert.equal(on.playing(), 'B.mp3')
  assert.equal(on.player.getState().queue?.pos, 1)
  on.el.currentTime = 1
  on.player.previous()
  assert.equal(on.playing(), 'A.mp3')
})

void test('the bar is shown while a queue exists and keeps its state when the page changes', () => {
  const on = setup()
  assert.equal(showsBar(on.player.getState()), false)
  on.player.start(['A', 'B'].map(item), 0)
  // Nothing a screen does reaches the player, and the bar's decision takes no page.
  assert.equal(showsBar(on.player.getState()), true)
  assert.equal(on.player.getState().playing, true)
  assert.equal(on.playing(), 'A.mp3')
})

void test('the bar buttons are named and call the player', () => {
  const on = setup()
  on.player.start(['A', 'B', 'C'].map(item), 0)
  const names = () => barButtons(on.player, on.player.getState()).map((button) => button.name)
  assert.deepEqual(names(), ['Previous', 'Pause', 'Next', 'Shuffle'])
  const press = (name: string) => barButtons(on.player, on.player.getState()).find((button) => button.name === name)!.click()
  press('Next')
  assert.equal(on.playing(), 'B.mp3')
  press('Pause')
  assert.deepEqual(names(), ['Previous', 'Play', 'Next', 'Shuffle'])
  press('Shuffle')
  assert.equal(barButtons(on.player, on.player.getState())[3]!.pressed, true)
})

void test('the bar gets the cover without a media session', async () => {
  const on = setup({ noSession: true, cover: async () => 'data:image/png;base64,AA==' })
  on.player.start(['A'].map(item), 0)
  await settle()
  assert.equal(on.player.getState().cover, 'data:image/png;base64,AA==')
})

void test('a track whose own file is gone is skipped as not in the library even when the list is stale', async () => {
  const on = setup({ gone: async (path) => path.endsWith('A.mp3') })
  on.player.configure({ known: new Set(['/electronic/A.mp3', '/electronic/B.mp3']) })
  on.player.start(['A', 'B'].map(item), 0)
  on.el.error = { code: 4 }
  on.el.emit('error')
  await settle()
  on.el.emit('error')
  await settle()
  assert.deepEqual(on.messages, ['Skipped A.mp3: not in the library any more.'])
  assert.equal(on.playing(), 'B.mp3')
})

void test('Shuffle all leaves the remembered shuffle choice as it was', () => {
  const on = setup()
  on.player.shuffleAll(['A', 'B', 'C'].map(item))
  assert.equal(on.stored.get('player.shuffle'), undefined)
  on.player.start(['A', 'B', 'C'].map(item), 0)
  assert.equal(on.player.getState().shuffle, false)
  assert.equal(on.player.getState().queue?.shuffle, false)
})

void test('the media session play only plays and pause only pauses', () => {
  const on = setup()
  on.player.start(['A', 'B'].map(item), 0)
  on.handlers.get('play')!({})
  assert.equal(on.el.paused, false)
  on.handlers.get('pause')!({})
  on.handlers.get('pause')!({})
  assert.equal(on.el.paused, true)
})

mock.timers.enable({ apis: ['setInterval'] })

type MixOptions = {
  stored?: Map<string, string>
  beats?: (path: string) => Promise<Grid | null>
  /** Seconds of the decoded track by file name, 200 without one; `bad` can't be decoded, `slow` waits for `arrive`. */
  tracks?: Record<string, number | 'bad' | 'slow'>
  rng?: () => number
}

const tracks = (...names: string[]): QueueItem[] => names.map((name) => ({ ...item(name), length: 200 }))

/** A player that offers auto mix, on a fake element and a fake AudioContext. */
function mixing(options: MixOptions = {}) {
  const audio = fakeAudio()
  const el = new Fake()
  const doc = new Fake()
  const session = { metadata: null as { title: string } | null, playbackState: 'none', setActionHandler: () => undefined }
  const messages: string[] = []
  const stored = options.stored ?? new Map<string, string>()
  const waiting: (() => void)[] = []
  let made = 0
  const bytes = (url: string) => {
    const track = options.tracks?.[url.split('/').pop()!.replace('.mp3', '')] ?? 200
    if (track === 'bad') return Promise.reject(new Error('bad'))
    if (track === 'slow') return new Promise<ArrayBuffer>((resolve) => waiting.push(() => resolve(new ArrayBuffer(200))))
    return Promise.resolve(new ArrayBuffer(track))
  }
  const player = createPlayer({
    element: el as unknown as HTMLAudioElement,
    url: (path) => `http://mac${path}`,
    reachable: async () => {},
    gone: async () => false,
    cover: async () => null,
    storage: { getItem: (key) => stored.get(key) ?? null, setItem: (key, value) => void stored.set(key, value) },
    doc,
    session: session as unknown as MediaSession,
    metadata: (init) => init as unknown as MediaMetadata,
    rng: options.rng,
    mix: () => {
      made++
      return { context: audio.context, decks: [new Deck(audio.context, bytes), new Deck(audio.context, bytes)], beats: options.beats ?? (async () => null) }
    },
  })
  player.configure({ say: (message) => messages.push(message) })
  /** Plays on for `seconds` with a time update every quarter second. */
  const play = async (seconds: number) => {
    for (let done = 0; done < seconds; done += 0.25) {
      audio.run(0.25)
      mock.timers.tick(250)
      await new Promise((resolve) => setImmediate(resolve))
    }
  }
  /** The sources that sound or are scheduled to. */
  const heard = () => audio.sources.filter((source) => source.started && !source.stopped && source.output)
  const now = () => player.getState().queue && current(player.getState().queue!).label
  return { ...audio, el, doc, player, messages, stored, session, play, heard, now, arrive: () => waiting.shift()!(), made: () => made }
}

/** A player with auto mix on from the start, playing `names`. */
async function mixed(names: string[], options: MixOptions = {}) {
  const on = mixing({ ...options, stored: new Map([['player.autoMix', 'yes']]) })
  on.player.start(tracks(...names), 0)
  await settle()
  return on
}

const grid = (bpm: number): Grid => ({ beats: Array.from({ length: Math.floor((199.5 * bpm) / 60) + 1 }, (_, i) => ({ seconds: 0.5 + (i * 60) / bpm, bar: i % 4 === 0 })) })
const analysed = async (path: string) => grid(path.endsWith('B.mp3') ? 128 : 126)

void test('with auto mix off the next track starts on the element after the end and no audio context is made', () => {
  const on = mixing()
  on.player.start(tracks('A', 'B'), 0)
  assert.equal(on.player.getState().autoMix, false)
  assert.equal(on.el.getAttribute('src'), 'http://mac/electronic/A.mp3')
  on.el.emit('ended')
  assert.equal(on.el.getAttribute('src'), 'http://mac/electronic/B.mp3')
  assert.equal(on.made(), 0)
})

void test('auto mix turned on while a track plays goes on at the same place and blends at its end', async () => {
  const on = mixing()
  on.player.start(tracks('A', 'B'), 0)
  on.el.currentTime = 100
  on.player.toggleAutoMix()
  assert.equal(barButtons(on.player, on.player.getState())[4]!.pressed, true)
  await settle()
  assert.equal(on.el.getAttribute('src'), null)
  assert.deepEqual(on.sources[0]!.started, { when: 0, offset: 100 })
  assert.equal(on.player.getState().playing, true)
  assert.equal(on.session.playbackState, 'playing')
  await on.play(93)
  assert.equal(on.now(), 'B')
  assert.equal(on.heard().length, 2)
})

void test('auto mix is remembered by a new player', async () => {
  const first = mixing()
  first.player.toggleAutoMix()
  const on = mixing({ stored: first.stored })
  assert.equal(on.player.getState().autoMix, true)
  on.player.start(tracks('A'), 0)
  await settle()
  assert.equal(on.heard().length, 1)
})

void test('a shuffled queue keeps its order with auto mix, whatever fits better', async () => {
  // Shuffled to A, C, B: C is too fast to be matched, B would fit.
  const beats = async (path: string) => grid(path.endsWith('C.mp3') ? 140 : 126)
  const on = mixing({ rng: () => 0, beats, stored: new Map([['player.autoMix', 'yes'], ['player.shuffle', 'yes']]) })
  on.player.start(tracks('A', 'B', 'C'), 0)
  await settle()
  await on.play(195)
  assert.equal(on.now(), 'C')
})

void test('the last track is not faded and playback stops at its end', async () => {
  const on = await mixed(['A'])
  await on.play(199)
  assert.equal(on.sources.length, 1)
  assert.deepEqual(on.sources[0]!.output!.curves, [])
  await on.play(2)
  assert.equal(on.player.getState().playing, false)
  assert.equal(on.session.playbackState, 'paused')
})

void test('a next track of 40 seconds is not blended in', async () => {
  const on = await mixed([], { tracks: { B: 40 } })
  on.player.start([tracks('A')[0]!, { ...item('B'), length: 40 }], 0)
  await settle()
  await on.play(199)
  assert.equal(on.sources.length, 1)
  await on.play(2)
  assert.equal(on.now(), 'B')
  assert.equal(on.sources[1]!.started!.offset, 0)
})

void test('a 70-minute recording plays on the element after the track before it has ended', async () => {
  const on = await mixed([])
  on.player.start([tracks('A')[0]!, { ...item('B'), length: 4200 }], 0)
  await settle()
  await on.play(199)
  assert.equal(on.sources.length, 1)
  await on.play(2)
  assert.equal(on.el.getAttribute('src'), 'http://mac/electronic/B.mp3')
  assert.equal(on.el.paused, false)
})

void test('a queued track of unknown length plays, on the element once it turns out to be too long', async () => {
  const on = await mixed([], { tracks: { B: 901 } })
  on.player.start([item('A'), item('B')], 0)
  await settle()
  assert.equal(on.heard().length, 1)
  on.player.next()
  await settle()
  assert.equal(on.heard().length, 0)
  assert.equal(on.el.getAttribute('src'), 'http://mac/electronic/B.mp3')
  assert.equal(on.el.paused, false)
})

/** A blend from A to B at 126 BPM, two seconds in. */
async function blending() {
  const on = await mixed(['A', 'B', 'C'], { beats: analysed })
  while (on.now() === 'A') await on.play(0.25)
  await on.play(2)
  assert.equal(on.heard().length, 2)
  return on
}

void test('from the start of a blend the incoming track is the current one, also for the progress', async () => {
  const on = await mixed(['A', 'B', 'C'], { beats: analysed })
  let progress = 0
  on.player.media.addEventListener('timeupdate', () => (progress = on.player.media.currentTime))
  await on.play(180)
  assert.ok(progress > 179)
  while (on.now() === 'A') await on.play(0.25)
  await on.play(1)
  assert.ok(progress < 3)
  assert.equal(on.session.metadata!.title, 'B')
  assert.equal(current(on.player.getState().queue!).path, '/electronic/B.mp3')
})

void test('pause during a blend silences both tracks and play goes on with the incoming one at full volume', async () => {
  const on = await blending()
  on.player.togglePlay()
  assert.equal(on.heard().length, 0)
  assert.equal(on.player.getState().playing, false)
  on.player.togglePlay()
  assert.equal(on.heard().length, 1)
  assert.deepEqual(on.heard()[0]!.output!.curves, [])
  assert.equal(on.now(), 'B')
})

void test('next during a blend stops both tracks and starts the third at its own tempo', async () => {
  const on = await blending()
  on.player.next()
  await settle()
  assert.equal(on.now(), 'C')
  assert.equal(on.heard().length, 1)
  assert.deepEqual([on.heard()[0]!.started!.offset, on.heard()[0]!.playbackRate.value], [0, 1])
})

void test('previous right after a blend starts goes back, later it starts the incoming track again', async () => {
  const early = await blending()
  early.player.previous()
  await settle()
  assert.equal(early.now(), 'A')
  assert.equal(early.heard().length, 1)
  assert.equal(early.heard()[0]!.started!.offset, 0)

  const late = await blending()
  await late.play(2)
  late.player.previous()
  await settle()
  assert.equal(late.now(), 'B')
  assert.equal(late.heard().length, 1)
  assert.deepEqual([late.heard()[0]!.started!.offset, late.heard()[0]!.playbackRate.value], [0, 1])
})

void test('seek, turning auto mix off and another player end the outgoing track of a blend', async () => {
  const seek = await blending()
  seek.player.seek(0.5)
  assert.equal(seek.heard().length, 1)
  assert.equal(seek.heard()[0]!.started!.offset, 100)
  assert.deepEqual(seek.heard()[0]!.output!.curves, [])

  const off = await blending()
  off.player.toggleAutoMix()
  assert.equal(off.heard().length, 1)
  assert.deepEqual(off.heard()[0]!.output!.curves, [])
  assert.equal(off.player.getState().playing, true)
  await off.play(205)
  assert.equal(off.el.getAttribute('src'), 'http://mac/electronic/C.mp3')
  assert.equal(off.heard().length, 0)

  const other = await blending()
  other.doc.emit('play', {})
  assert.equal(other.heard().length, 0)
})

void test('switching the library during a blend stops both tracks', async () => {
  const on = await blending()
  on.player.stop()
  assert.equal(on.heard().length, 0)
  assert.equal(on.player.getState().queue, null)
  assert.equal(on.session.playbackState, 'none')
})

void test('a track that starts playing after a blend still tells the listeners, so Sort pauses', async () => {
  const on = await blending()
  let plays = 0
  const count = () => plays++
  on.player.media.addEventListener('play', count)
  on.player.pause()
  on.player.play()
  assert.equal(plays, 1)
  on.player.media.removeEventListener('play', count)
  on.player.pause()
  on.player.play()
  assert.equal(plays, 1)
})

void test("auto mix turned on leaves a track that can't be decoded playing on the element", async () => {
  const on = mixing({ tracks: { A: 'bad' } })
  on.player.start(tracks('A'), 0)
  on.player.toggleAutoMix()
  await settle()
  assert.equal(on.el.getAttribute('src'), 'http://mac/electronic/A.mp3')
  assert.equal(on.el.paused, false)
})

void test('a seek after the queue has ended on a deck loads the track again and plays from there', async () => {
  const on = await mixed(['A'])
  await on.play(201)
  on.player.seek(0.5)
  await settle()
  assert.equal(on.heard().at(-1)!.started!.offset, 100)
  assert.equal(on.player.getState().playing, true)
})

void test('auto mix turned on while paused tells the system the queue is paused', async () => {
  const on = mixing()
  on.player.start(tracks('A'), 0)
  on.player.pause()
  on.player.toggleAutoMix()
  await settle()
  assert.equal(on.el.getAttribute('src'), null)
  assert.equal(on.session.playbackState, 'paused')
  assert.equal(on.heard().length, 0)
})

void test('quick next and next starts only the last track', async () => {
  const on = await mixed(['A', 'B', 'C'], { tracks: { B: 'slow' } })
  on.player.next()
  on.player.next()
  await settle()
  on.arrive()
  await settle()
  assert.equal(on.now(), 'C')
  assert.equal(on.heard().length, 1)
  assert.equal(on.el.getAttribute('src'), null)
})

void test('pause while a track is decoded keeps it silent, and it shows as playing before that', async () => {
  const on = await mixed(['A'], { tracks: { A: 'slow' } })
  assert.equal(on.player.getState().playing, true)
  on.player.pause()
  on.arrive()
  await settle()
  assert.equal(on.sources.length, 0)
  assert.equal(on.player.getState().playing, false)
})

void test('a library switch while a track is decoded starts nothing', async () => {
  const on = await mixed(['A'], { tracks: { A: 'slow' } })
  on.player.stop()
  on.arrive()
  await settle()
  assert.equal(on.sources.length, 0)
  assert.equal(on.el.getAttribute('src'), null)
})

void test('auto mix turned off and on while the playing track is decoded moves it to a deck once', async () => {
  const on = mixing({ tracks: { A: 'slow' } })
  on.player.start(tracks('A'), 0)
  on.player.toggleAutoMix()
  on.player.toggleAutoMix()
  assert.equal(on.el.getAttribute('src'), 'http://mac/electronic/A.mp3')
  on.player.toggleAutoMix()
  on.arrive()
  await settle()
  assert.equal(on.sources.length, 0)
  on.arrive()
  await settle()
  assert.equal(on.heard().length, 1)
  assert.equal(on.el.getAttribute('src'), null)
})

void test('a next track trashed while queued lets the playing one end, is skipped and the third plays', async () => {
  const on = await mixed(['A', 'B', 'C'])
  await on.play(188)
  assert.equal(on.heard().length, 2)
  on.player.configure({ known: new Set(['/electronic/A.mp3', '/electronic/C.mp3']) })
  assert.equal(on.heard().length, 1)
  await on.play(11)
  assert.deepEqual(on.heard()[0]!.output!.curves, [])
  await on.play(2)
  assert.deepEqual(on.messages, ['Skipped B.mp3: not in the library any more.'])
  assert.equal(on.now(), 'C')
})

void test('shuffle after the next track was decoded blends into the new next one', async () => {
  const on = await mixed(['A', 'B', 'C'], { rng: () => 0 })
  await on.play(188)
  on.player.toggleShuffle()
  await on.play(6)
  assert.equal(on.now(), 'C')
  assert.equal(on.heard().length, 2)
})

void test('a next track not loaded in time starts once it has loaded, after the playing one was heard to its end', async () => {
  const on = await mixed(['A', 'B'], { tracks: { B: 'slow' } })
  await on.play(201)
  assert.equal(on.now(), 'B')
  assert.deepEqual(on.sources[0]!.output?.curves ?? [], [])
  assert.equal(on.heard().length, 0)
  on.arrive()
  await settle()
  assert.equal(on.heard().length, 1)
  assert.equal(on.heard()[0]!.started!.offset, 0)
})

void test("a next track that can't be decoded plays on the element without a message", async () => {
  const on = await mixed(['A', 'B'], { tracks: { B: 'bad' } })
  await on.play(201)
  assert.equal(on.el.getAttribute('src'), 'http://mac/electronic/B.mp3')
  assert.equal(on.el.paused, false)
  assert.deepEqual(on.messages, [])
  on.el.error = { code: 4 }
  on.el.emit('error')
  await settle()
  on.el.emit('error')
  await settle()
  assert.deepEqual(on.messages, ["Skipped B.mp3: can't be played."])
})

void test("unreadable beat grids are said once per queue, and a track without a grid isn't mentioned", async () => {
  const silent = await mixed(['A', 'B'])
  await silent.play(195)
  assert.equal(silent.now(), 'B')
  assert.deepEqual(silent.messages, [])

  const message = "Auto mix can't read rekordbox's beat grids, so tracks are only crossfaded."
  const on = await mixed(['A', 'B', 'C'], { beats: () => Promise.reject(message) })
  await on.play(390)
  assert.equal(on.now(), 'C')
  assert.deepEqual(on.messages, [message])
  on.player.start(tracks('A', 'B'), 0)
  await on.play(1)
  assert.deepEqual(on.messages, [message, message])
})

void test('the bar has the button "Auto mix" on the Mac, pressed while it is on', () => {
  const on = mixing()
  on.player.start(tracks('A'), 0)
  const button = () => barButtons(on.player, on.player.getState())[4]!
  assert.deepEqual([button().name, button().pressed], ['Auto mix', false])
  button().click()
  assert.deepEqual([button().name, button().pressed], ['Auto mix', true])
  assert.equal(on.stored.get('player.autoMix'), 'yes')
})

void test('the bar on the phone has no auto mix button', () => {
  // The player made for the phone by the test above.
  const names = barButtons(getPlayer(), getPlayer().getState()).map((button) => button.name)
  assert.deepEqual(names, ['Previous', 'Play', 'Next', 'Shuffle'])
})

/** What the bar is told about the end of the playing track. */
const told = (on: ReturnType<typeof mixing>) => {
  const { upcoming } = on.player.getState()
  if (!upcoming) return null
  const { track, blend } = upcoming
  return [track?.label, typeof blend === 'string' ? blend : (blend.plan.matched?.beats ?? 'fade')]
}

void test('the coming blend is known from the start of a track, and the bar hears of it once', async () => {
  const on = await mixed(['A', 'B', 'C'], { beats: analysed })
  await on.play(1)
  assert.deepEqual(told(on), ['B', 32])
  let calls = 0
  on.player.subscribe(() => calls++)
  await on.play(20)
  assert.equal(calls, 0)
})

void test('tracks without a grid are announced as a crossfade', async () => {
  const on = await mixed(['A', 'B'])
  await on.play(1)
  assert.deepEqual(told(on), ['B', 'fade'])
})

void test('while a blend runs the bar says so, then what comes after it', async () => {
  const on = await blending()
  assert.deepEqual(told(on), ['C', 'now'])
  await on.play(16)
  assert.deepEqual(told(on), ['C', 32])
})

void test('pause during a blend announces the next one', async () => {
  const on = await blending()
  on.player.togglePlay()
  await settle()
  assert.deepEqual(told(on), ['C', 32])
})

void test('shuffle announces the new next track, also while paused', async () => {
  const on = await mixed(['A', 'B', 'C'], { beats: analysed, rng: () => 0 })
  await on.play(1)
  on.player.togglePlay()
  on.player.toggleShuffle()
  await settle()
  assert.deepEqual(told(on), ['C', 32])
})

void test('why there is no blend is told', async () => {
  for (const [lengths, why] of [
    [[200, 40], 'short'],
    [[200, 4200], 'long'],
    [[4200, 200], 'long'],
  ] as const) {
    const on = await mixed([])
    on.player.start([{ ...item('A'), length: lengths[0] }, { ...item('B'), length: lengths[1] }], 0)
    await settle()
    await on.play(1)
    assert.deepEqual(told(on), ['B', why])
  }
  const late = await mixed(['A', 'B'])
  late.player.seek(0.99)
  await late.play(0.5)
  assert.deepEqual(told(late), ['B', 'late'])
  const unloaded = await mixed(['A', 'B'], { tracks: { B: 'slow' } })
  await unloaded.play(193)
  assert.deepEqual(told(unloaded), ['B', 'unloaded'])
})

void test('nothing is announced for the last track, with auto mix off and after the queue is gone', async () => {
  const last = await mixed(['A'])
  await last.play(1)
  assert.equal(told(last), null)
  const on = await mixed(['A', 'B'])
  await on.play(1)
  on.player.toggleAutoMix()
  assert.equal(told(on), null)
  on.player.toggleAutoMix()
  await on.play(1)
  assert.deepEqual(told(on), ['B', 'fade'])
  on.player.stop()
  assert.equal(told(on), null)
})

/** A real element is at 0:00 again once it loads. */
const loadMetadata = (el: Fake) => {
  el.currentTime = 0
  el.emit('loadedmetadata')
}

void test('a queued item with a start time starts there, and "Previous" starts it at 0:00', () => {
  const on = setup()
  on.player.start([{ ...item('A'), startAt: 42 }], 0)
  loadMetadata(on.el)
  assert.equal(on.el.currentTime, 42)
  on.player.previous()
  loadMetadata(on.el)
  assert.equal(on.el.currentTime, 0)
})

void test('the start time is applied once, and lost audio comes back where it was', async () => {
  const on = setup()
  on.player.start([{ ...item('A'), startAt: 42 }], 0)
  loadMetadata(on.el)
  on.el.currentTime = 70
  on.el.error = { code: 2 }
  on.el.emit('error')
  await settle()
  loadMetadata(on.el)
  assert.equal(on.el.currentTime, 70)
})

void test('audio lost before the start time was reached still starts there', async () => {
  const on = setup()
  on.player.start([{ ...item('A'), startAt: 42 }], 0)
  on.el.error = { code: 2 }
  on.el.emit('error')
  await settle()
  loadMetadata(on.el)
  assert.equal(on.el.currentTime, 42)
})

void test('a queue without start times plays from 0:00 as before', () => {
  const on = setup()
  on.player.start(['A', 'B'].map(item), 0)
  loadMetadata(on.el)
  assert.equal(on.el.currentTime, 0)
  on.el.emit('ended')
  loadMetadata(on.el)
  assert.equal(on.el.currentTime, 0)
})

void test('a renamed track that is playing goes on from its new path at the same place', () => {
  const on = setup()
  on.player.configure({ known: new Set(['/electronic/A.mp3']) })
  on.player.start([item('A')], 0)
  on.el.currentTime = 30
  on.player.renamed('/electronic/A.mp3', { path: '/electronic/B.mp3', title: 'New name' })
  loadMetadata(on.el)
  assert.equal(on.playing(), 'B.mp3')
  assert.equal(on.el.currentTime, 30)
  assert.equal(on.player.getState().playing, true)
  assert.equal((on.session.metadata as { title: string }).title, 'New name')
  assert.deepEqual(on.messages, [])
})

void test('a renamed track that is paused stays paused at its place', () => {
  const on = setup()
  on.player.start([item('A')], 0)
  on.el.currentTime = 30
  on.player.pause()
  on.player.renamed('/electronic/A.mp3', { path: '/electronic/B.mp3' })
  loadMetadata(on.el)
  assert.equal(on.playing(), 'B.mp3')
  assert.equal(on.el.currentTime, 30)
  assert.equal(on.el.paused, true)
  on.player.togglePlay()
  assert.equal(on.playing(), 'B.mp3')
  assert.equal(on.el.paused, false)
})

void test('renaming a track that is not the current one changes nothing', () => {
  const on = setup()
  on.player.start([item('A')], 0)
  on.player.renamed('/electronic/C.mp3', { path: '/electronic/D.mp3' })
  assert.equal(on.playing(), 'A.mp3')
})

void test('with auto mix on, an item of no fixed length plays on the element from its start time and follows a rename', async () => {
  const on = mixing({ stored: new Map([['player.autoMix', 'yes']]) })
  on.player.start([{ ...item('A'), startAt: 42, length: Infinity }], 0)
  loadMetadata(on.el)
  assert.equal(on.el.currentTime, 42)
  on.player.renamed('/electronic/A.mp3', { path: '/electronic/B.mp3' })
  loadMetadata(on.el)
  on.player.toggleAutoMix()
  on.player.toggleAutoMix()
  await on.play(1)
  assert.equal(on.player.loadedPath(), '/electronic/B.mp3')
  assert.equal(on.el.currentTime, 42)
  assert.equal(on.made(), 0)
  assert.equal(on.player.getState().upcoming, null)
})

void test('a track on a deck is not in the element, also after an item that was', async () => {
  const on = mixing({ stored: new Map([['player.autoMix', 'yes']]) })
  on.player.start([{ ...item('A'), startAt: 42, length: Infinity }], 0)
  on.player.start(tracks('B'), 0)
  await on.play(1)
  assert.equal(on.now(), 'B')
  assert.equal(on.player.loadedPath(), null)
})
