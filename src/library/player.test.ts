import assert from 'node:assert/strict'
import { test } from 'node:test'
import { installBackend } from '../shared/backend.ts'
import { tauriBackend } from '../shared/tauriBackend.ts'
import { barButtons, showsBar } from '../shell/nowPlayingButtons.ts'
import { createPlayer } from './player.ts'
import type { QueueItem } from './queue.ts'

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

void test('the shared element taken over by another source leaves the queue paused', () => {
  const on = setup()
  on.player.start(['A', 'B'].map(item), 0)
  on.el.setAttribute('src', 'http://mac/electronic/Sort.mp3')
  assert.equal(on.player.getState().playing, false)
  assert.equal(on.el.dataset.queue, undefined)
  on.player.togglePlay()
  assert.equal(on.playing(), 'A.mp3')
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
