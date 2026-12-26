import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import { bands, createCrates, fileNext, GENRES, onScreen, padOfKey, TRACKS } from './public/sorter.js'

const press = (key, change = {}) => padOfKey({ key, target: { tagName: 'BODY' }, ...change })

test('the keys 1 to 6 pick the pads, no other key does', () => {
  assert.deepEqual(['1', '6', '0', '7', ' ', 'ArrowDown'].map((key) => press(key)), [0, 5, null, null, null, null])
})

test('a key with a modifier, a held key and typing in a field are left to the browser', () => {
  for (const change of [{ metaKey: true }, { ctrlKey: true }, { altKey: true }, { repeat: true }])
    assert.equal(press('1', change), null)
  for (const target of [{ tagName: 'INPUT' }, { tagName: 'TEXTAREA' }, { tagName: 'SELECT' }, { tagName: 'DIV', isContentEditable: true }])
    assert.equal(press('1', { target }), null)
})

test('a digit typed with Shift, as on a French keyboard, picks its pad', () => {
  assert.equal(press('1', { shiftKey: true }), 0)
})

test('a number still picks its pad after a track was chosen in the list below, which has no text field', () => {
  assert.equal(press('3', { target: { tagName: 'INPUT', type: 'radio' } }), 2)
})

test('the sorter is on screen while any of it is inside the window', () => {
  assert.equal(onScreen({ top: 100, bottom: 700 }, 800), true)
  assert.equal(onScreen({ top: -500, bottom: 100 }, 800), true)
  assert.equal(onScreen({ top: -700, bottom: 0 }, 800), false)
  assert.equal(onScreen({ top: 800, bottom: 1500 }, 800), false)
})

test('filing puts the loaded track into the crate, tells which it was and loads the next one', () => {
  const crates = createCrates()
  const before = crates.filed[2]
  assert.deepEqual(fileNext(crates, 2), { title: 'Copper Sky', genre: 'Deep House', year: 2024 })
  assert.equal(crates.filed[2], before + 1)
  assert.equal(TRACKS[crates.loaded].title, '[VINYL 000014-A1] Low Water')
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

const read = (file) => readFileSync(new URL(`public/${file}`, import.meta.url), 'utf8')
const all = (text, pattern) => [...text.matchAll(pattern)].map((match) => match[1])

for (const language of ['de', 'en'])
  test(`the page in ${language} shows without scripts what the sorter starts with`, () => {
    const html = read(`${language}/index.html`)
    const first = TRACKS[0]
    for (const [field, value] of Object.entries(first)) assert.match(html, new RegExp(`data-field="${field}">${value}<`))
    assert.deepEqual(all(html, /<button class="pad"[^>]*><b>\d<\/b> <span>([^<]+)</g), GENRES)
    assert.deepEqual(all(html, /<p class="divider">([^<]+?) </g), GENRES)
    const { filed } = createCrates()
    assert.deepEqual(all(html, /class="count">(\d+)</g).map(Number), filed)
    assert.deepEqual(all(html, /class="spines" aria-hidden="true">((?:<i><\/i>)*)</g).map((spines) => spines.length / '<i></i>'.length), filed)
  })

test('the waveform picture is the one of the first track', () => {
  const columns = bands(TRACKS[0].title)
  const paths = [0, 1, 2].map((band) => columns.map((levels, x) => `M${x} ${(50 - levels[band] * 50).toFixed(1)}h1v${(levels[band] * 100).toFixed(1)}h-1z`).join(''))
  assert.deepEqual(all(read('wave.svg'), / d="([^"]+)"/g), paths)
})
