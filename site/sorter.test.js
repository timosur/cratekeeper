import assert from 'node:assert/strict'
import { test } from 'node:test'
import { bands, createCrates, fileNext, GENRES, padOfKey, TRACKS } from './public/sorter.js'

const press = (key, change = {}) => padOfKey({ key, target: { tagName: 'BODY' }, ...change })

test('the keys 1 to 6 pick the pads, no other key does', () => {
  assert.deepEqual(['1', '6', '0', '7', ' ', 'ArrowDown'].map((key) => press(key)), [0, 5, null, null, null, null])
})

test('a key with a modifier, a held key and typing in a field are left to the browser', () => {
  for (const change of [{ metaKey: true }, { ctrlKey: true }, { altKey: true }, { shiftKey: true }, { repeat: true }])
    assert.equal(press('1', change), null)
  for (const target of [{ tagName: 'INPUT' }, { tagName: 'TEXTAREA' }, { tagName: 'SELECT' }, { tagName: 'DIV', isContentEditable: true }])
    assert.equal(press('1', { target }), null)
})

test('filing puts the loaded track into the crate, says so and loads the next one', () => {
  const crates = createCrates()
  const before = crates.filed[2]
  assert.equal(fileNext(crates, 2), 'Copper Sky filed under Deep House / 2024')
  assert.equal(crates.filed[2], before + 1)
  assert.equal(TRACKS[crates.loaded].title, 'Night Ferry (Dub)')
})

test('after the last track the first one is loaded again', () => {
  const crates = createCrates()
  for (const _ of TRACKS) fileNext(crates, 0)
  assert.equal(crates.loaded, 0)
  assert.equal(GENRES.length, 6)
})

test('a title always gives the same waveform, another title another one', () => {
  assert.deepEqual(bands('Copper Sky'), bands('Copper Sky'))
  assert.notDeepEqual(bands('Copper Sky'), bands('Glasshouse'))
  assert.ok(bands('Copper Sky').every(([low, mid, high]) => low <= 1 && low > 0 && mid > 0 && high > 0))
})
