import assert from 'node:assert/strict'
import { mock, test } from 'node:test'
import { Deck } from './deck.ts'
import { fakeAudio } from './fakeAudio.ts'

mock.timers.enable({ apis: ['setInterval'] })

const settle = () => new Promise((resolve) => setTimeout(resolve, 0))

/** A deck whose tracks are as long as their address says, e.g. `200`. */
function setup() {
  const audio = fakeAudio()
  const deck = new Deck(audio.context, async (url) => new ArrayBuffer(Number(url)))
  const events: string[] = []
  for (const type of ['play', 'pause', 'playing', 'ended']) deck.addEventListener(type, () => events.push(type))
  return { ...audio, deck, events }
}

async function playing() {
  const on = setup()
  await on.deck.load('200')
  void on.deck.play()
  return on
}

void test('the place in the track follows the clock and the rate', async () => {
  const on = setup()
  await on.deck.load('200')
  on.deck.start(2, 10, 1.05)
  on.run(1)
  assert.equal(on.deck.currentTime, 10)
  on.run(5)
  assert.equal(on.deck.currentTime, 10 + 4 * 1.05)
  assert.equal(on.sources[0]!.playbackRate.value, 1.05)
  assert.deepEqual(on.sources[0]!.started, { when: 2, offset: 10 })
})

void test('pause and play go on at the same place and rate', async () => {
  const on = setup()
  await on.deck.load('200')
  on.deck.start(0, 0, 1.05)
  on.run(10)
  on.deck.pause()
  on.run(10)
  assert.equal(on.deck.currentTime, 10.5)
  void on.deck.play()
  assert.deepEqual(on.sources[1]!.started, { when: 20, offset: 10.5 })
  assert.equal(on.sources[1]!.playbackRate.value, 1.05)
  on.run(2)
  assert.equal(on.deck.currentTime, 10.5 + 2 * 1.05)
})

void test('a seek plays on from the new place, or waits there while paused', async () => {
  const on = await playing()
  on.run(5)
  on.deck.currentTime = 100
  assert.equal(on.sources[0]!.stopped, true)
  assert.deepEqual(on.sources[1]!.started, { when: 5, offset: 100 })
  on.run(1)
  assert.equal(on.deck.currentTime, 101)
  on.deck.pause()
  on.deck.currentTime = 50
  assert.equal(on.deck.paused, true)
  assert.equal(on.sources.length, 2)
  assert.equal(on.deck.currentTime, 50)
})

void test('it ends when the track has run out, and not after a pause or a seek', async () => {
  const on = await playing()
  on.run(50)
  on.deck.pause()
  void on.deck.play()
  on.deck.currentTime = 190
  assert.ok(!on.events.includes('ended'))
  assert.equal(on.sources[0]!.onended, null)
  on.run(10)
  assert.deepEqual(on.events.slice(-2), ['pause', 'ended'])
  assert.equal(on.deck.ended, true)
  assert.equal(on.deck.paused, true)
  assert.equal(on.deck.currentTime, 200)
})

void test('time updates come while it plays', async () => {
  const on = await playing()
  let updates = 0
  on.deck.addEventListener('timeupdate', () => updates++)
  mock.timers.tick(1000)
  assert.equal(updates, 4)
  on.deck.pause()
  mock.timers.tick(1000)
  assert.equal(updates, 4)
})

void test('a track asked to play while it loads starts once it is decoded, unless paused meanwhile', async () => {
  const on = setup()
  const loaded = on.deck.load('200')
  void on.deck.play()
  assert.equal(on.deck.paused, false)
  assert.equal(on.sources.length, 0)
  await loaded
  assert.deepEqual(on.events, ['play', 'playing'])
  const second = on.deck.load('100')
  void on.deck.play()
  on.deck.pause()
  await second
  assert.equal(on.sources.length, 1)
  assert.equal(on.deck.ready, true)
})

void test('a decode that finishes after the track was replaced is dropped', async () => {
  const on = setup()
  const late: ((data: ArrayBuffer) => void)[] = []
  const deck = new Deck(on.context, () => new Promise((resolve) => late.push(resolve)))
  const first = deck.load('a')
  const second = deck.load('b')
  void deck.play()
  late[1]!(new ArrayBuffer(100))
  late[0]!(new ArrayBuffer(200))
  assert.deepEqual([await first, await second], [false, true])
  await settle()
  assert.equal(deck.duration, 100)
  assert.equal(on.sources.length, 1)
})

void test('a track that can\'t be fetched or decoded is not held', async () => {
  const on = setup()
  const deck = new Deck(on.context, async () => {
    throw new Error('404')
  })
  const loaded = deck.load('a')
  void deck.play()
  assert.equal(await loaded, false)
  assert.equal(deck.ready, false)
  assert.equal(deck.paused, true)
})

void test('the audio is let go of when the track is over, replaced or released', async () => {
  const on = await playing()
  on.run(200)
  assert.equal(on.deck.ready, false)
  assert.equal(on.deck.duration, 200)
  await on.deck.load('100')
  const replaced = on.deck.load('150')
  assert.equal(on.deck.ready, false)
  await replaced
  void on.deck.play()
  on.deck.release()
  assert.equal(on.deck.ready, false)
  assert.equal(on.deck.src, null)
  assert.equal(on.sources.at(-1)!.stopped, true)
})

void test('a fade is scheduled as a curve, and full volume drops it', async () => {
  const on = await playing()
  on.deck.fade(3, 8, 'out')
  const [{ curve, when, seconds }] = on.sources[0]!.output!.curves as [{ curve: number[]; when: number; seconds: number }]
  assert.deepEqual([when, seconds], [3, 8])
  assert.equal(curve[0], 1)
  assert.ok(Math.abs(curve.at(-1)!) < 1e-6)
  on.deck.full()
  assert.deepEqual(on.sources[0]!.output!.curves, [])
})

void test('a track replaced or released while it is fetched is not decoded', async () => {
  const on = setup()
  const decoded: number[] = []
  const decode = on.context.decodeAudioData
  on.context.decodeAudioData = (data) => {
    decoded.push(data.byteLength)
    return decode(data)
  }
  void on.deck.load('100')
  await on.deck.load('200')
  const released = on.deck.load('150')
  on.deck.release()
  assert.equal(await released, false)
  assert.deepEqual(decoded, [200])
})
