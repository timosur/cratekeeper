import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { Upcoming } from '../library/player.ts'
import { blendMark, upcomingText } from './nowPlayingButtons.ts'

const track = { path: '/b.mp3', label: 'b', artist: 'Lux', title: 'Odyssee' }
const beats = (heard: number, own: number): Upcoming => ({ track, blend: { rate: 1, plan: { kind: 'beats', from: 172, entry: 0, rate: 1, seconds: 15, matched: { beats: 32, heard, own } } } })
const fade: Upcoming = { track, blend: { rate: 0.5, plan: { kind: 'fade', from: 172, entry: 0, rate: 1, seconds: 8 } } }
const text = (upcoming: Upcoming, at = 100) => {
  const { name, how } = upcomingText(upcoming, at)
  return name + how
}

void test('the line names the next track, how it blends and when', () => {
  assert.equal(text(beats(126.01, 128)), 'Next: Lux - Odyssee · on the beat, 32 beats · 128 BPM played at 126 · in 1:12')
  assert.equal(text(beats(126, 126.2)), 'Next: Lux - Odyssee · on the beat, 32 beats · 126 BPM · in 1:12')
  assert.equal(text(fade, 136), 'Next: Lux - Odyssee · crossfade, 8 s · in 1:12')
  assert.equal(text({ ...fade, track: { path: '/b.mp3', label: 'b' } }, 172), 'Next: b · crossfade, 8 s · in 0:01')
})

void test('the line says why there is no blend, and that one is running', () => {
  assert.equal(text({ track, blend: 'short' }), 'Next: Lux - Odyssee · no blend, a track is under a minute')
  assert.equal(text({ track, blend: 'long' }), 'Next: Lux - Odyssee · no blend, a track is over 15 minutes')
  assert.equal(text({ track, blend: 'late' }), 'Next: Lux - Odyssee · no blend, not enough of this track left')
  assert.equal(text({ track, blend: 'unloaded' }), "Next: Lux - Odyssee · no blend, the next track couldn't be loaded in time")
  assert.equal(text({ track: null, blend: 'now' }), 'Blending into this track')
})

void test('the mark covers the part of the playing track that is blended', () => {
  assert.deepEqual(blendMark(fade, 200), { kind: 'fade', left: '86%', width: '2%' })
  assert.equal(blendMark({ track, blend: 'late' }, 200), null)
  assert.equal(blendMark(null, 200), null)
  assert.equal(blendMark(fade, NaN), null)
})
