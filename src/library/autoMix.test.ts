import assert from 'node:assert/strict'
import { test } from 'node:test'
import { gains, plan, type Beat, type Side } from './autoMix.ts'

/** A grid over `length` seconds, a bar every four beats. */
const grid = (bpm: number, length: number, first = 0.5): Beat[] =>
  Array.from({ length: Math.floor(((length - first) * bpm) / 60) + 1 }, (_, i) => ({ seconds: first + (i * 60) / bpm, bar: i % 4 === 0 }))

const side = (bpm: number, length = 200, first?: number): Side => ({ beats: grid(bpm, length, first), length })
const heard = (from: Side, rate = 1, at = 0) => ({ ...from, rate, at })
const near = (actual: number, expected: number) => assert.ok(Math.abs(actual - expected) < 1e-6, `${actual} is not ${expected}`)

/** The grid with every beat from the `from`th on a little late. */
const bent = (from: Side, after: number): Side => ({ ...from, beats: from.beats!.map((beat, i) => (i > after ? { ...beat, seconds: beat.seconds + 0.1 * (i - after) } : beat)) })

void test('tracks close in tempo blend over 16 beats from the last bar that leaves room, into the first bar at the playing tempo', () => {
  const playing = side(126)
  const blend = plan(heard(playing), side(128, 200, 0.7))!
  const bars = playing.beats!.filter((beat, i) => beat.bar && i + 16 < playing.beats!.length)
  assert.equal(blend.kind, 'beats')
  assert.equal(blend.from, bars.at(-1)!.seconds)
  assert.equal(blend.entry, 0.7)
  near(blend.rate, 126 / 128)
  near(blend.seconds, (16 * 60) / 126)
})

void test('the next rate is measured against the tempo the playing track is heard at', () => {
  const blend = plan(heard(side(128), 126 / 128), side(130))!
  near(blend.rate, 126 / 130)
  near(blend.seconds, (16 * 60) / 126)
})

void test('tempos too far apart give an 8 second fade at the next track\'s own tempo', () => {
  assert.deepEqual(plan(heard(side(126)), side(140)), { kind: 'fade', from: 192, entry: 0, rate: 1, seconds: 8 })
})

void test('a next grid steady for only 8 beats gives a blend of 8 beats', () => {
  const blend = plan(heard(side(126)), bent(side(126), 8))!
  assert.equal(blend.kind, 'beats')
  near(blend.seconds, (8 * 60) / 126)
})

void test('too little left for 16 beats gives a blend of 8', () => {
  const playing = side(126)
  const long = plan(heard(playing), side(126))!
  const blend = plan(heard(playing, 1, long.from + 0.1), side(126))!
  assert.equal(blend.kind, 'beats')
  assert.ok(blend.from > long.from)
  near(blend.seconds, (8 * 60) / 126)
})

void test('without a grid, or with one unsteady within 8 beats, the tracks fade', () => {
  const none: Side = { beats: null, length: 200 }
  for (const [playing, next] of [
    [side(126), none],
    [none, side(126)],
    [side(126), bent(side(126), 5)],
  ] as const) {
    const blend = plan(heard(playing), next)!
    assert.equal(blend.kind, 'fade')
    assert.equal(blend.seconds, 8)
  }
})

void test('a fade starts 8 heard seconds before the end', () => {
  near(plan(heard(side(140), 0.95), side(100))!.from, 200 - 8 * 0.95)
})

void test('with neither 8 beats nor 8 seconds left there is no blend', () => {
  assert.equal(plan(heard(side(126), 1, 198), side(126)), null)
  assert.equal(plan(heard({ beats: null, length: 200 }, 1.05, 192), side(126)), null)
})

void test('a track under a minute or over 15 minutes is neither blended out nor in', () => {
  for (const length of [40, 70 * 60]) {
    assert.equal(plan(heard(side(126)), side(126, length)), null)
    assert.equal(plan(heard(side(126, length)), side(126)), null)
  }
})

void test('a tempo change of 6 % is allowed and just above it is not', () => {
  assert.equal(plan(heard(side(106)), side(100))!.kind, 'beats')
  assert.equal(plan(heard(side(94)), side(100))!.kind, 'beats')
  assert.equal(plan(heard(side(106.1)), side(100))!.kind, 'fade')
  assert.equal(plan(heard(side(93.9)), side(100))!.kind, 'fade')
})

void test('both kinds of blend keep the power equal from one track to the other', () => {
  near(gains(0).out, 1)
  near(gains(0).in, 0)
  near(gains(1).out, 0)
  near(gains(1).in, 1)
  near(gains(0.3).out ** 2 + gains(0.3).in ** 2, 1)
})
