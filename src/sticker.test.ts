import assert from 'node:assert/strict'
import { test } from 'node:test'
import { stickersFor, toSheets, trackLine, type Sticker, type StickerTrack } from './sticker.ts'

const track = (fields: Partial<StickerTrack>): StickerTrack => ({
  path: '', position: 'A1', stars: 0, key: '', bpm: '', genre: '', artist: 'Definition', title: 'Raven', ...fields,
})
const record = (tracks: number) => ({
  id: '000016', label: 'Definition:Music', release: 'Lux EP', tracks: Array.from({ length: tracks }, (_, i) => track({ position: `A${i + 1}` })),
})

void test('missing fields are left out with their separator', () => {
  assert.equal(
    trackLine(track({ stars: 3, key: '2A', bpm: '122', genre: 'Melodic Techno' })),
    'A1 - 3✳ - 2A - 122 - Melodic Techno - Definition - Raven',
  )
  assert.equal(trackLine(track({})), 'A1 - Definition - Raven')
  assert.equal(stickersFor({ ...record(1), label: '' }, () => true)[0]?.header, '000016 - Lux EP')
})

void test('text shrinks first, then continues on the next sticker', () => {
  const fits = ({ lines, pt }: Sticker) => lines.length * pt <= 36
  assert.deepEqual(stickersFor(record(4), fits).map((s) => [s.header, s.pt]), [['000016 - Definition:Music - Lux EP', 9]])
  assert.deepEqual(stickersFor(record(5), fits).map((s) => s.pt), [7])
  const split = stickersFor(record(8), fits)
  assert.deepEqual(split.map((s) => [s.header, s.lines.length, s.pt]), [
    ['000016 - Definition:Music - Lux EP (1/2)', 6, 6],
    ['000016 - Definition:Music - Lux EP (2/2)', 2, 6],
  ])
  // Never fits: one track per sticker instead of an endless loop.
  assert.equal(stickersFor(record(3), () => false).length, 3)
})

void test('sheets start at the first free position and carry over', () => {
  const stickers = Array.from({ length: 9 }, (_, i): Sticker => ({ header: String(i), lines: [], pt: 9 }))
  const sheets = toSheets(stickers, 5)
  assert.deepEqual(sheets.map((sheet) => sheet.map((s) => s?.header ?? '-').join('')), ['----01234567', '8'])
  assert.deepEqual(toSheets([], 1), [])
})
