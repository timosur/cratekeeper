import assert from 'node:assert/strict'
import { test } from 'node:test'
import { gains, plan as planned, type Beat, type Plan, type Side } from './autoMix.ts'

/** A grid over `length` seconds, a bar every four beats. */
const grid = (bpm: number, length: number, first = 0.5): Beat[] =>
  Array.from({ length: Math.floor(((length - first) * bpm) / 60) + 1 }, (_, i) => ({ seconds: first + (i * 60) / bpm, bar: i % 4 === 0 }))

/** Three minutes are too short for more than 16 beats without phrases. */
const side = (bpm: number, length = 180, first?: number): Side => ({ grid: { beats: grid(bpm, length, first) }, length })
const phrased = (from: Side, intro_end: number | null, outro: [number, number] | null): Side => ({ ...from, grid: { beats: from.grid!.beats, intro_end, outro } })
const plan = (...sides: Parameters<typeof planned>) => {
  const blend = planned(...sides)
  assert.ok(typeof blend !== 'string', `no blend: ${blend as string}`)
  return blend
}
const lasts = (blend: Plan) => blend.matched?.beats
const heard = (from: Side, rate = 1, at = 0) => ({ ...from, rate, at })
const near = (actual: number, expected: number) => assert.ok(Math.abs(actual - expected) < 1e-6, `${actual} is not ${expected}`)

/** The grid with every beat from the `from`th on a little late. */
const bent = (from: Side, after: number): Side => ({ ...from, grid: { beats: from.grid!.beats.map((beat, i) => (i > after ? { ...beat, seconds: beat.seconds + 0.1 * (i - after) } : beat)) } })

void test('tracks close in tempo blend over 16 beats from the last bar that leaves room, into the first bar at the playing tempo', () => {
  const playing = side(126)
  const blend = plan(heard(playing), side(128, 180, 0.7))
  const bars = playing.grid!.beats.filter((beat, i, all) => beat.bar && i + 16 < all.length)
  assert.equal(blend.kind, 'beats')
  assert.equal(blend.from, bars.at(-1)!.seconds)
  assert.equal(blend.entry, 0.7)
  near(blend.rate, 126 / 128)
  near(blend.seconds, (16 * 60) / 126)
})

void test('the next rate is measured against the tempo the playing track is heard at', () => {
  const blend = plan(heard(side(128), 126 / 128), side(130))
  near(blend.rate, 126 / 130)
  near(blend.seconds, (16 * 60) / 126)
})

void test('tempos too far apart give an 8 second fade at the next track\'s own tempo', () => {
  assert.deepEqual(plan(heard(side(126)), side(140)), { kind: 'fade', from: 172, entry: 0, rate: 1, seconds: 8 })
})

void test('a next grid steady for only 8 beats gives a blend of 8 beats', () => {
  const blend = plan(heard(side(126)), bent(side(126), 8))
  assert.equal(blend.kind, 'beats')
  near(blend.seconds, (8 * 60) / 126)
})

void test('too little left for 16 beats gives a blend of 8', () => {
  const playing = side(126)
  const long = plan(heard(playing), side(126))
  const blend = plan(heard(playing, 1, long.from + 0.1), side(126))
  assert.equal(blend.kind, 'beats')
  assert.ok(blend.from > long.from)
  near(blend.seconds, (8 * 60) / 126)
})

void test('without a grid, or with one unsteady within 8 beats, the tracks fade', () => {
  const none: Side = { grid: null, length: 180 }
  for (const [playing, next] of [
    [side(126), none],
    [none, side(126)],
    [side(126), bent(side(126), 5)],
  ] as const) {
    const blend = plan(heard(playing), next)
    assert.equal(blend.kind, 'fade')
    assert.equal(blend.seconds, 8)
  }
})

void test('a fade starts 8 heard seconds before the end', () => {
  near(plan(heard(side(140), 0.95), side(100)).from, 180 - 8 * 0.95)
})

void test('with neither 8 beats nor 8 seconds left there is no blend', () => {
  assert.equal(planned(heard(side(126), 1, 178), side(126)), 'late')
  assert.equal(planned(heard({ grid: null, length: 180 }, 1.05, 172), side(126)), 'late')
})

void test('a track under a minute or over 15 minutes is neither blended out nor in', () => {
  for (const [length, why] of [[40, 'short'], [70 * 60, 'long']] as const) {
    assert.equal(planned(heard(side(126)), side(126, length)), why)
    assert.equal(planned(heard(side(126, length)), side(126)), why)
  }
})

void test('a tempo change of 6 % is allowed and just above it is not', () => {
  assert.equal(plan(heard(side(106)), side(100)).kind, 'beats')
  assert.equal(plan(heard(side(94)), side(100)).kind, 'beats')
  assert.equal(plan(heard(side(106.1)), side(100)).kind, 'fade')
  assert.equal(plan(heard(side(93.9)), side(100)).kind, 'fade')
})

void test('the blend is as long as the shorter of outro and intro, and starts with the outro', () => {
  const long = side(126, 360)
  const blend = plan(heard(phrased(long, 0, [600, 664])), phrased(long, 32, null))
  assert.equal(lasts(blend), 32)
  assert.equal(blend.from, long.grid!.beats[600]!.seconds)
})

void test('a long outro and intro give 64 beats from the start of the outro, or after a seek from a multiple of 16 beats into it', () => {
  const long = side(126, 360)
  const { beats } = long.grid!
  for (const [at, from] of [[0, 600], [beats[600]!.seconds + 0.1, 616]] as const) {
    const blend = plan(heard(phrased(long, 0, [600, 700]), 1, at), phrased(long, 128, null))
    assert.equal(lasts(blend), 64)
    assert.equal(blend.from, beats[from]!.seconds)
  }
})

void test('a fade starts with the outro, or 8 seconds before the end when the outro is shorter or already playing', () => {
  const long = side(126, 360)
  const { beats } = long.grid!
  const from = (outro: number, at = 0) => plan(heard(phrased(long, 0, [outro, beats.length]), 1, at), side(140)).from
  assert.equal(from(600), beats[600]!.seconds)
  assert.equal(from(600, beats[600]!.seconds + 0.1), 352)
  assert.equal(from(beats.length - 9), 352)
})

void test('a track known to have no outro, or no intro, blends over 16 beats however long it is', () => {
  const long = side(126, 600)
  const end = long.grid!.beats.length
  assert.equal(lasts(plan(heard(phrased(long, 0, [end, end])), phrased(long, 128, null))), 16)
  assert.equal(lasts(plan(heard(phrased(long, 0, [end - 67, end - 3])), phrased(long, 0, null))), 16)
})

void test('without phrases for both, 32 beats are the most, and only up to 8 % of the shorter track', () => {
  // 32 beats at 128 BPM are 15 seconds, 8 % of 187.5.
  assert.equal(lasts(plan(heard(side(128, 187)), side(128, 600))), 16)
  assert.equal(lasts(plan(heard(side(128, 600)), side(128, 188))), 32)
  assert.equal(lasts(plan(heard(side(128, 600)), side(128, 600))), 32)
  assert.equal(lasts(plan(heard(phrased(side(128, 600), 0, [1000, 1128])), side(128, 600))), 32)
})

void test('a known short outro or intro limits the guess', () => {
  const long = side(126, 360)
  assert.equal(lasts(plan(heard(phrased(long, 0, [600, 616])), long)), 16)
  assert.equal(lasts(plan(heard(long), phrased(long, 16, null))), 16)
})

void test('a seek past the start of a long blend gives the next shorter one', () => {
  const long = side(126, 360)
  const playing = phrased(long, 0, [600, 664])
  const next = phrased(long, 64, null)
  const at = (beat: number) => long.grid!.beats[beat]!.seconds + 0.1
  assert.equal(lasts(plan(heard(playing), next)), 64)
  assert.deepEqual([600, 632, 648].map((beat) => lasts(plan(heard(playing, 1, at(beat)), next))), [32, 16, 8])
})

void test('both kinds of blend keep the power equal from one track to the other', () => {
  near(gains(0).out, 1)
  near(gains(0).in, 0)
  near(gains(1).out, 0)
  near(gains(1).in, 1)
  near(gains(0.3).out ** 2 + gains(0.3).in ** 2, 1)
})
