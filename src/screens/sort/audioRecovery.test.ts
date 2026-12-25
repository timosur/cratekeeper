import assert from 'node:assert/strict'
import { test } from 'node:test'
import { createAudioRecovery, UNPLAYABLE, type AudioFailure, type AudioProblem } from './audioRecovery.ts'

function player() {
  const seen = { loads: 0, problem: null as AudioProblem }
  let mac: () => Promise<unknown> = async () => {}
  const recovery = createAudioRecovery({
    reachable: () => mac(),
    load: () => {
      seen.loads++
    },
    show: (problem) => (seen.problem = problem),
  })
  const fail = (how: Partial<AudioFailure> = {}) => recovery.failed({ network: false, at: 0, playing: false, ...how })
  return { seen, recovery, fail, answer: (next: typeof mac) => (mac = next) }
}

void test('audio that stopped is loaded again once, at the same place and playing as before', async () => {
  for (const playing of [true, false]) {
    const on = player()
    await on.fail({ network: true, at: 42, playing })
    assert.deepEqual([on.seen.loads, on.seen.problem], [1, null])
    assert.deepEqual(on.recovery.loaded(), { at: 42, playing })
    assert.equal(on.recovery.loaded(), null)
  }
})

void test('a reload that fails too offers to reload, from the place of the first stop', async () => {
  const on = player()
  await on.fail({ network: true, at: 42, playing: true })
  // A load that fails before its metadata reports the format, the start and no playing.
  await on.fail()
  assert.deepEqual([on.seen.loads, on.seen.problem], [1, 'lost'])

  on.recovery.retry()
  assert.deepEqual([on.seen.loads, on.seen.problem], [2, null])
  await on.fail()
  assert.equal(on.seen.problem, 'lost')
  on.recovery.retry()
  assert.deepEqual(on.recovery.loaded(), { at: 42, playing: true })
  assert.equal(on.seen.problem, null)
})

void test('a track that had loaded is never called unplayable', async () => {
  const on = player()
  on.recovery.loaded()
  await on.fail({ at: 42 })
  await on.fail()
  assert.equal(on.seen.problem, 'lost')
})

void test('a file the phone cannot play says so once it failed twice', async () => {
  assert.equal(UNPLAYABLE, "This file can't be played on the phone.")
  const on = player()
  // A connection that was down for a moment gives the same error at the first load.
  await on.fail()
  assert.equal(on.seen.problem, null)
  await on.fail()
  assert.equal(on.seen.problem, 'unplayable')
  on.recovery.reset()
  assert.equal(on.seen.problem, null)
  assert.equal(on.recovery.loaded(), null)
})

void test('audio goes on once the Mac can be reached again, and not before', async () => {
  const on = player()
  let back = () => {}
  on.answer(() => new Promise<void>((resolve) => (back = resolve)))
  const failed = on.fail({ network: true, at: 42, playing: true })
  assert.equal(on.seen.loads, 0)
  back()
  await failed
  assert.equal(on.seen.loads, 1)
  assert.deepEqual(on.recovery.loaded(), { at: 42, playing: true })
})

void test('a refused request for the audio is not called an unsupported format', async () => {
  const on = player()
  await on.fail()
  on.answer(async () => {
    throw 'The Electronic folder was not found.'
  })
  await on.fail()
  assert.deepEqual([on.seen.loads, on.seen.problem], [1, null])
})

void test('a failure of the track before is forgotten', async () => {
  const on = player()
  const failed = on.fail({ network: true, at: 42 })
  on.recovery.reset()
  await failed
  assert.equal(on.seen.loads, 0)
})

void test('a stop after a successful reload goes on from its own place, by itself only after playing on', async () => {
  for (const [played, problem] of [[[10, 20], null], [[43], 'lost']] as const) {
    const on = player()
    await on.fail({ network: true, at: 42, playing: true })
    on.recovery.loaded()
    played.forEach(on.recovery.played)
    await on.fail({ network: true, at: 20, playing: true })
    assert.equal(on.seen.problem, problem)
    assert.equal(on.seen.loads, problem ? 1 : 2)
    if (problem) on.recovery.retry()
    assert.deepEqual(on.recovery.loaded(), { at: 20, playing: true })
  }
})

void test('what is played before the reload has loaded does not allow another one', async () => {
  const on = player()
  await on.fail({ network: true, at: 42, playing: true })
  on.recovery.played(0)
  await on.fail()
  assert.deepEqual([on.seen.loads, on.seen.problem], [1, 'lost'])
})
