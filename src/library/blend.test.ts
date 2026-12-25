import assert from 'node:assert/strict'
import { mock, test } from 'node:test'
import type { Beat } from './autoMix.ts'
import { createBlend, type BlendTrack } from './blend.ts'
import { Deck } from './deck.ts'
import { fakeAudio } from './fakeAudio.ts'

mock.timers.enable({ apis: ['setInterval'] })

const settle = () => new Promise((resolve) => setImmediate(resolve))

/** 200 seconds at `bpm`, a bar every four beats. */
const grid = (bpm: number): Beat[] => Array.from({ length: Math.floor((199.5 * bpm) / 60) + 1 }, (_, i) => ({ seconds: 0.5 + (i * 60) / bpm, bar: i % 4 === 0 }))

type Options = { beats?: Record<string, Beat[] | null>; unreadable?: boolean; bytes?: (url: string) => Promise<ArrayBuffer> }

/** A queue of tracks of 200 seconds, `A` playing on the current deck. */
async function setup(options: Options = {}) {
  const audio = fakeAudio()
  const loads: string[] = []
  const bytes = options.bytes ?? (async () => new ArrayBuffer(200))
  const fetched = (url: string) => {
    loads.push(url)
    return bytes(url)
  }
  const decks: [Deck, Deck] = [new Deck(audio.context, fetched), new Deck(audio.context, fetched)]
  let queue: BlendTrack[] = ['A', 'B', 'C'].map((path) => ({ path, length: 200 }))
  const advanced: number[] = []
  const messages: string[] = []
  const asked: string[] = []
  const blend = createBlend({
    context: audio.context,
    decks,
    url: (path) => `file:${path}`,
    beats: async (path) => {
      asked.push(path)
      if (options.unreadable) throw new Error('unreadable')
      const beats = options.beats?.[path]
      return beats ? { beats } : null
    },
    playing: () => queue[0] ?? null,
    next: () => queue[1] ?? null,
    advance: (entry) => {
      queue = queue.slice(1)
      advanced.push(entry)
    },
    say: (message) => messages.push(message),
    changed: () => {},
  })
  void blend.load('file:A')
  void blend.current.play()
  await settle()
  /** Plays on for `seconds`, the timer coming every `step`. */
  const play = async (seconds: number, step = 0.25) => {
    for (let done = 0; done < seconds; done += step) {
      audio.run(step)
      blend.tick()
      await settle()
    }
  }
  const change = (paths: string[]) => (queue = paths.map((path) => ({ path, length: 200 })))
  const [first, second] = decks
  return { ...audio, blend, first, second, loads, advanced, messages, asked, play, change }
}

const matched = { A: grid(126), B: grid(128), C: grid(126) }
/** The last bar of A with 32 beats after it. */
const from = grid(126).filter((beat, i, all) => beat.bar && i + 32 < all.length).at(-1)!.seconds

void test('the next track is decoded 30 seconds before the blend and not earlier', async () => {
  const on = await setup()
  await on.play(161)
  assert.deepEqual(on.loads, ['file:A'])
  await on.play(2)
  assert.deepEqual(on.loads, ['file:A', 'file:B'])
  assert.deepEqual(on.asked, ['A', 'B'])
})

void test('a beatmatched blend starts the next track on the first beat of its bar at the playing tempo, with both curves', async () => {
  const on = await setup({ beats: matched })
  await on.play(from - 4)
  const [a, b] = on.sources
  assert.ok(Math.abs(b!.started!.when - from) < 1e-9)
  assert.equal(b!.started!.offset, 0.5)
  assert.ok(Math.abs(b!.playbackRate.value - 126 / 128) < 1e-9)
  const seconds = (32 * 60) / 126
  for (const source of [a!, b!]) {
    const [curve] = source.output!.curves
    assert.ok(Math.abs(curve!.when - from) < 1e-9)
    assert.ok(Math.abs(curve!.seconds - seconds) < 1e-9)
  }
  assert.deepEqual([a!.output!.curves[0]!.curve[0], b!.output!.curves[0]!.curve[0]], [1, 0])
  assert.deepEqual(on.advanced, [])
})

void test('when the blend begins the queue advances, and when it is over the outgoing deck is let go of', async () => {
  const on = await setup({ beats: matched })
  await on.play(from + 1)
  assert.deepEqual(on.advanced, [0.5])
  assert.equal(on.blend.current, on.second)
  assert.equal(on.first.ready, true)
  await on.play(16)
  assert.equal(on.first.ready, false)
  assert.equal(on.first.src, null)
  assert.equal(on.second.paused, false)
  assert.deepEqual(on.sources[1]!.output!.curves, [])
})

void test('a fade starts the next track from its beginning at its own tempo over the last 8 seconds', async () => {
  const on = await setup()
  await on.play(188)
  const [a, b] = on.sources
  assert.deepEqual(b!.started, { when: 192, offset: 0 })
  assert.equal(b!.playbackRate.value, 1)
  assert.deepEqual([a!.output!.curves[0]!.when, a!.output!.curves[0]!.seconds, b!.output!.curves[0]!.seconds], [192, 8, 8])
})

void test('a timer that comes once a second schedules the same blend', async () => {
  const often = await setup({ beats: matched })
  const seldom = await setup({ beats: matched })
  await often.play(from - 2)
  await seldom.play(from - 2, 1)
  for (const [i, source] of seldom.sources.entries()) {
    const other = often.sources[i]!
    assert.ok(Math.abs(source.started!.when - other.started!.when) < 1e-9)
    assert.equal(source.started!.offset, other.started!.offset)
    assert.equal(source.playbackRate.value, other.playbackRate.value)
    assert.deepEqual(source.output!.curves.map((curve) => curve.curve), other.output!.curves.map((curve) => curve.curve))
  }
})

void test('a next track not decoded by the start of the blend leaves the playing one at full volume to its end', async () => {
  let arrive = () => {}
  const on = await setup({ bytes: (url) => (url === 'file:A' ? Promise.resolve(new ArrayBuffer(200)) : new Promise((resolve) => (arrive = () => resolve(new ArrayBuffer(200))))) })
  await on.play(193)
  arrive()
  await on.play(7)
  assert.equal(on.sources.length, 1)
  assert.deepEqual(on.sources[0]!.output?.curves ?? [], [])
  assert.equal(on.first.ended, true)
  assert.deepEqual(on.advanced, [])
  // Started by the player after the end, it is the deck that was already loading.
  assert.equal(await on.blend.load('file:B'), true)
  assert.equal(on.blend.current, on.second)
  assert.deepEqual(on.loads, ['file:A', 'file:B'])
})

void test('a next track that can\'t be decoded leaves the playing one at full volume to its end', async () => {
  const on = await setup({ bytes: async (url) => (url === 'file:A' ? new ArrayBuffer(200) : Promise.reject(new Error('bad'))) })
  await on.play(200)
  assert.equal(on.sources.length, 1)
  assert.equal(on.first.ended, true)
  assert.deepEqual(on.advanced, [])
  assert.deepEqual(on.loads, ['file:A', 'file:B'])
  assert.deepEqual(on.messages, [])
})

void test('the last track is not faded', async () => {
  const on = await setup()
  on.change(['A'])
  await on.play(200)
  assert.equal(on.sources.length, 1)
  assert.equal(on.first.ended, true)
})

void test('pause before the blend cancels it, and playing on plans it again', async () => {
  const on = await setup()
  await on.play(190)
  on.blend.end()
  on.blend.current.pause()
  assert.equal(on.sources[1]!.stopped, true)
  await on.play(10)
  assert.deepEqual(on.advanced, [])
  void on.blend.current.play()
  await on.play(1)
  assert.equal(on.sources.at(-1)!.started!.offset, 0)
  assert.equal(on.sources.at(-1)!.started!.when, 202)
})

void test('pause during a blend silences both, and the incoming track goes on alone at full volume', async () => {
  const on = await setup()
  await on.play(194)
  on.blend.end()
  on.blend.current.pause()
  assert.equal(on.sources[0]!.stopped, true)
  assert.equal(on.sources[1]!.stopped, true)
  void on.blend.current.play()
  assert.equal(on.blend.current, on.second)
  assert.deepEqual(on.sources[2]!.output!.curves, [])
  assert.equal(on.sources[2]!.started!.offset, 2)
})

void test('a blend that sounds but was not yet noticed is handed over before it is ended', async () => {
  const on = await setup()
  await on.play(190)
  on.run(3)
  on.blend.end()
  assert.deepEqual(on.advanced, [0])
  assert.equal(on.blend.current, on.second)
  assert.equal(on.first.src, null)
})

void test('a seek cancels what was scheduled and past the start of a blend there is none', async () => {
  const on = await setup()
  await on.play(190)
  on.blend.end()
  on.blend.current.currentTime = 197
  assert.equal(on.sources[1]!.stopped, true)
  assert.deepEqual(on.sources[2]!.output!.curves, [])
  await on.play(3)
  assert.equal(on.sources.length, 3)
  assert.deepEqual(on.advanced, [])
})

void test('a changed queue cancels what was scheduled and blends into the new next track', async () => {
  const on = await setup()
  await on.play(188)
  on.change(['A', 'C'])
  await on.play(1)
  assert.equal(on.sources[1]!.stopped, true)
  assert.deepEqual(on.loads, ['file:A', 'file:B', 'file:C'])
  assert.equal(on.second.src, 'file:C')
  assert.equal(on.sources[2]!.started!.when, 192)
  assert.equal(on.sources[2]!.stopped, false)
})

void test('a next track the library no longer has is let go of and nothing stays scheduled', async () => {
  const on = await setup()
  await on.play(188)
  on.change(['A'])
  await on.play(1)
  assert.equal(on.sources[1]!.stopped, true)
  assert.equal(on.second.src, null)
  assert.deepEqual(on.sources[0]!.output!.curves, [])
})

void test('stopping lets go of both tracks', async () => {
  const on = await setup()
  await on.play(194)
  on.blend.stop()
  assert.deepEqual([on.first.src, on.second.src], [null, null])
  assert.deepEqual(on.sources.map((source) => source.stopped), [true, true])
})

void test('an unreadable rekordbox library is said once per queue, and the tracks fade', async () => {
  const on = await setup({ unreadable: true })
  await on.play(188)
  assert.equal(on.sources[1]!.started!.when, 192)
  assert.deepEqual(on.messages, ['Error: unreadable'])
  on.blend.newQueue()
  void on.blend.load('file:A')
  void on.blend.current.play()
  await on.play(1)
  assert.equal(on.messages.length, 2)
})

void test('a track blended in at a changed tempo passes that tempo on to the next, on the beat', async () => {
  const on = await setup({ beats: { A: grid(126), B: grid(128), C: grid(130) } })
  const rate = 126 / 128
  const last = grid(128).filter((beat, i, all) => beat.bar && i + 32 < all.length).at(-1)!.seconds
  // B starts at its first beat on `from` and reaches its own last bar later than at its own tempo.
  const when = from + (last - 0.5) / rate
  await on.play(when - 2)
  const c = on.sources[2]!
  assert.ok(Math.abs(c.playbackRate.value - 126 / 130) < 1e-9)
  assert.ok(Math.abs(c.started!.when - when) < 1e-6)
})
