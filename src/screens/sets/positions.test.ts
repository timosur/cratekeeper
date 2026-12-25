import assert from 'node:assert/strict'
import { test } from 'node:test'
import { createPlayer } from '../../library/player.ts'
import { continuesText, followPlayback, keepPositions, markedLine, playFrom, playSet } from './positions.ts'
import { knownPaths, POSITIONS_KEY, readPositions } from '../../library/sets.ts'
import { parseTrackList } from './trackList.ts'
import type { SetEntry } from './setViews.ts'
import type { TrackInfo } from '../../shared/tracks.ts'

type Handler = (event: { target: unknown }) => void

/** Just enough of an audio element to play a set; `setAttribute` is at 0:00 without a length, like a real load. */
class Fake {
  listeners = new Map<string, Handler[]>()
  attrs = new Map<string, string>()
  dataset: Record<string, string> = {}
  paused = true
  ended = false
  currentTime = 0
  duration = NaN
  seeking = false
  error = null
  addEventListener(type: string, handler: Handler) {
    this.listeners.set(type, [...(this.listeners.get(type) ?? []), handler])
  }
  removeEventListener(type: string, handler: Handler) {
    this.listeners.set(type, (this.listeners.get(type) ?? []).filter((other) => other !== handler))
  }
  emit(type: string) {
    this.listeners.get(type)?.forEach((handler) => handler({ target: this }))
  }
  getAttribute = (name: string) => this.attrs.get(name) ?? null
  setAttribute(name: string, value: string) {
    this.attrs.set(name, value)
    this.currentTime = 0
    this.duration = NaN
    this.emit('loadstart')
  }
  removeAttribute = (name: string) => void this.attrs.delete(name)
  load() {}
  play() {
    this.paused = false
    this.emit('play')
    return Promise.resolve()
  }
  pause() {
    this.paused = true
    this.emit('pause')
  }
  /** The file's length is read. */
  ready(seconds = 3600) {
    this.duration = seconds
    this.emit('loadedmetadata')
  }
  at(seconds: number) {
    this.currentTime = seconds
    this.emit('timeupdate')
  }
}

const set = (rel: string): SetEntry => ({
  track: { path: `/m/${rel}`, file_name: rel.split('/').pop()!, extension: 'mp3', title: 'einstein', artist: 'Marsh' } as TrackInfo,
  date: null,
  track_list: '',
  filed: true,
})
const rel = '01 Sets/2024/2024-11-22 einstein.mp3'
const einstein = set(rel)

function memory(stored = new Map<string, string>()) {
  return { stored, getItem: (key: string) => stored.get(key) ?? null, setItem: (key: string, value: string) => void stored.set(key, value) }
}

/** A player with its positions kept in `storage`; a new one with the same storage is a restart. */
function open(storage = memory()) {
  const el = new Fake()
  const player = createPlayer({
    element: el as unknown as HTMLAudioElement,
    url: (path) => `http://mac${path}`,
    reachable: async () => {},
    gone: async () => false,
    cover: async () => null,
    storage,
    doc: { addEventListener: () => {} },
    metadata: (init) => init as unknown as MediaMetadata,
  })
  const stop = keepPositions(player, '/m', storage)
  return { el, player, storage, stop, saved: () => readPositions(storage) }
}

void test('a set position is written every 5 seconds while it plays, and on pause', () => {
  const on = open()
  playSet(on.player, einstein, '/m', on.storage)
  on.el.ready()
  on.el.at(100)
  assert.deepEqual(on.saved(), { [rel]: 100 })
  on.el.at(102)
  assert.deepEqual(on.saved(), { [rel]: 100 })
  on.el.at(105)
  assert.deepEqual(on.saved(), { [rel]: 105 })
  on.el.currentTime = 107
  on.player.pause()
  assert.deepEqual(on.saved(), { [rel]: 107 })
})

void test('a track outside 01 Sets has no position', () => {
  const on = open()
  on.player.start([{ path: '/m/House/a.mp3', label: 'a' }], 0)
  on.el.ready()
  on.el.at(100)
  on.player.pause()
  assert.equal(on.storage.stored.get(POSITIONS_KEY), undefined)
})

void test('the position is removed within the last 30 seconds and at the end', () => {
  const on = open()
  playSet(on.player, einstein, '/m', on.storage)
  on.el.ready()
  on.el.at(100)
  on.el.at(3571)
  assert.deepEqual(on.saved(), {})
  on.el.at(100)
  on.el.currentTime = 3600
  on.el.ended = true
  on.el.paused = true
  on.el.emit('pause')
  on.el.emit('ended')
  assert.deepEqual(on.saved(), {})
})

void test('a new player continues the set at the remembered position, and "Previous" starts it over', () => {
  const first = open()
  playSet(first.player, einstein, '/m', first.storage)
  first.el.ready()
  first.el.at(2530)
  first.player.pause()

  const next = open(first.storage)
  playSet(next.player, einstein, '/m', next.storage)
  // Until the length is read the element is at 0:00, which must not be remembered.
  next.el.emit('timeupdate')
  assert.deepEqual(next.saved(), { [rel]: 2530 })
  next.el.ready()
  assert.equal(next.el.currentTime, 2530)
  next.player.previous()
  next.el.ready()
  assert.equal(next.el.currentTime, 0)
})

void test('"Play" on the set that is loaded pauses and goes on', () => {
  const on = open()
  playSet(on.player, einstein, '/m', on.storage)
  on.el.ready()
  on.el.currentTime = 50
  playSet(on.player, einstein, '/m', on.storage)
  assert.equal(on.el.paused, true)
  playSet(on.player, einstein, '/m', on.storage)
  assert.equal(on.el.paused, false)
  assert.equal(on.el.currentTime, 50)
})

void test('a set paused because Sort started playing goes on at its place from "Play" on the row and in the bar', () => {
  const on = open()
  playSet(on.player, einstein, '/m', on.storage)
  on.el.ready()
  on.el.currentTime = 100
  let loads = 0
  on.el.addEventListener('loadstart', () => loads++)
  for (const play of [() => playSet(on.player, einstein, '/m', on.storage), () => on.player.togglePlay()]) {
    // What Sort does when its own player starts.
    on.player.pause()
    play()
    assert.deepEqual([on.el.paused, on.el.currentTime, loads], [false, 100, 0])
  }
})

void test('a set is a queue of one: nothing follows it, also with shuffle on', () => {
  const storage = memory(new Map([['player.shuffle', 'yes']]))
  const on = open(storage)
  on.player.configure({ known: knownPaths([], [einstein, set('01 Sets/2023/x.mp3')]) })
  playSet(on.player, einstein, '/m', storage)
  assert.equal(on.player.getState().queue?.items.length, 1)
  on.el.ready()
  on.el.paused = true
  on.el.emit('ended')
  on.player.next()
  assert.equal(on.el.getAttribute('src'), `http://mac/m/${rel}`)
  assert.equal(on.player.getState().playing, false)
})

void test('a set is not skipped as gone when the player knows library and sets', () => {
  const on = open()
  const messages: string[] = []
  on.player.configure({ say: (message) => messages.push(message), known: knownPaths([], [einstein]) })
  playSet(on.player, einstein, '/m', on.storage)
  assert.deepEqual(messages, [])
  assert.equal(on.el.getAttribute('src'), `http://mac/m/${rel}`)
})

void test('damaged storage is written over', () => {
  const on = open(memory(new Map([[POSITIONS_KEY, '{']])))
  playSet(on.player, einstein, '/m', on.storage)
  on.el.ready()
  on.el.at(100)
  assert.deepEqual(on.saved(), { [rel]: 100 })
})

void test('no position is written once the listener is gone', () => {
  const on = open()
  playSet(on.player, einstein, '/m', on.storage)
  on.el.ready()
  on.stop()
  on.el.at(100)
  assert.deepEqual(on.saved(), {})
})

void test('a click on a line starts a set that is not loaded at that time, as a queue of one', () => {
  const on = open()
  playFrom(on.player, einstein, 750)
  on.el.ready()
  assert.equal(on.el.currentTime, 750)
  assert.equal(on.el.paused, false)
  assert.equal(on.player.getState().queue?.items.length, 1)
})

void test('a click on a line seeks in the set that is loaded, also when it is paused', () => {
  const on = open()
  playSet(on.player, einstein, '/m', on.storage)
  on.el.ready()
  on.player.pause()
  const source = on.el.getAttribute('src')
  let loads = 0
  on.el.addEventListener('loadstart', () => loads++)
  playFrom(on.player, einstein, 750)
  assert.equal(on.el.currentTime, 750)
  assert.equal(on.el.paused, false)
  assert.deepEqual([on.el.getAttribute('src'), loads], [source, 0])
})

void test('a click while the set is still loading starts it at the clicked time', () => {
  const on = open()
  playSet(on.player, einstein, '/m', on.storage)
  playFrom(on.player, einstein, 750)
  on.el.ready()
  assert.equal(on.el.currentTime, 750)
})

void test('a row says where a set continues', () => {
  assert.equal(continuesText(2530), 'Continues at 42:10')
  assert.equal(continuesText(undefined), '')
})

void test('the line that is playing is marked, and the next one once playback passes its time', () => {
  const on = open()
  const lines = parseTrackList('0:00 a\n12:30 b\n20:00 c')
  const marked: number[] = []
  const stop = followPlayback(on.player, () => marked.push(markedLine(on.player, einstein.track.path, lines)))
  assert.equal(markedLine(on.player, einstein.track.path, lines), -1)
  playFrom(on.player, einstein, 750)
  on.el.ready()
  assert.equal(marked.at(-1), 1)
  on.el.at(1201)
  assert.equal(marked.at(-1), 2)
  assert.equal(markedLine(on.player, '/m/01 Sets/2023/x.mp3', lines), -1)
  stop()
  const told = marked.length
  on.el.at(1300)
  assert.equal(marked.length, told)
})

void test('a set is never blended, however short: it has no end for auto mix', () => {
  const { player } = open()
  playFrom(player, einstein, 0)
  assert.equal(player.getState().queue?.items[0]?.length, Infinity)
})

void test('a click on a track list line of the loaded set brings a hidden bar back', () => {
  const { el, player } = open()
  playFrom(player, einstein, 0)
  el.ready()
  player.hideBar()
  playFrom(player, einstein, 60)
  assert.equal(player.getState().barHidden, false)
})
