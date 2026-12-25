import assert from 'node:assert/strict'
import { test } from 'node:test'
import { canJump, matchedTracks, parseTrackList, playingLine, playlistName, trackRows } from './trackList.ts'
import { libraryIndex } from '../music/match.ts'

const read = (text: string) => parseTrackList(text).map(({ time, artist, title }) => [time, artist, title])

void test('lines with times give artist, title and time, as m:ss and h:mm:ss', () => {
  assert.deepEqual(read('0:00 Bicep - Glue\n1:02:30 Marsh - Belle\n75:05 Yotto - Edge'), [
    [0, 'Bicep', 'Glue'],
    [3750, 'Marsh', 'Belle'],
    [4505, 'Yotto', 'Edge'],
  ])
})

void test('a numbered or bracketed line is read', () => {
  for (const line of ['3. [12:30] Bicep - Glue', '[12:30] Bicep - Glue', '(12:30) Bicep - Glue', '3) 12:30 Bicep - Glue']) {
    assert.deepEqual(read(line), [[750, 'Bicep', 'Glue']], line)
  }
  assert.equal(parseTrackList('3. [12:30] Bicep - Glue')[0]!.stamp, '12:30')
})

void test('an unknown track is shown as written, without an artist', () => {
  assert.deepEqual(read('25:00 ID'), [[1500, undefined, 'ID']])
})

void test('a line without a time is kept, and " - " inside a title stays in the title', () => {
  assert.deepEqual(read('Bicep - Glue - Live\n2 Bad Mice - Bombscare'), [
    [undefined, 'Bicep', 'Glue - Live'],
    [undefined, '2 Bad Mice', 'Bombscare'],
  ])
})

void test('no line is dropped because it cannot be read, blank lines and CRLF apart', () => {
  assert.deepEqual(read('Warm up:\r\n\r\n  \r\n12:30\r\n1:75 x\r\n'), [
    [undefined, undefined, 'Warm up:'],
    [750, undefined, ''],
    [undefined, undefined, '1:75 x'],
  ])
})

void test('the playing line is the last one whose time is not after the position', () => {
  const lines = parseTrackList('1:00 a\nno time\n2:00 b\n90:00 past the end')
  assert.deepEqual(
    [0, 60, 119, 120, 3600].map((at) => playingLine(lines, at)),
    [-1, 0, 0, 2, 2],
  )
})

void test('a line can be clicked only with a time that is not past the end', () => {
  const [untimed, start, end, past] = parseTrackList('x\n0:00 a\n60:00 b\n60:01 c')
  assert.deepEqual(
    [untimed, start, end, past].map((line) => canJump(line!, 3600)),
    [false, true, true, false],
  )
  // A set whose length could not be read.
  assert.equal(canJump(past!, undefined), true)
})

const find = libraryIndex([{ location: 'House/2017', track: { path: '/m/House/2017/g.mp3', file_name: 'g.mp3', artist: 'Bicep', title: 'Glue (Original Mix)' } }], [], '00 New')

void test('a line shows the folder of the library track, or "Not in library"; a line without an artist shows neither', () => {
  const rows = trackRows(parseTrackList('Bicep - Glue\nMarsh - Belle\nID'), find)
  assert.deepEqual(
    rows.map((row) => row.folder),
    ['House/2017', 'Not in library', undefined],
  )
})

void test('nothing is said to be missing while the library is not read', () => {
  assert.equal(trackRows(parseTrackList('Bicep - Glue'), null)[0]!.folder, undefined)
})

void test('the matched tracks come in the order played, and a track played twice counts once', () => {
  const both = libraryIndex(
    ['Glue', 'Aura'].map((title) => ({ location: 'House', track: { path: `/m/House/${title}.mp3`, file_name: `${title}.mp3`, artist: 'Bicep', title } })),
    [],
    '00 New',
  )
  const rows = trackRows(parseTrackList('Bicep - Glue\nBicep - Aura\nBicep - Glue\nID'), both)
  assert.deepEqual(matchedTracks(rows), { paths: ['/m/House/Glue.mp3', '/m/House/Aura.mp3'], of: 3 })
})

void test('without a match there is nothing to save', () => {
  assert.deepEqual(matchedTracks(trackRows(parseTrackList('Marsh - Belle'), find)).paths, [])
})

void test('the playlist is named after the set, as a playlist name allows', () => {
  assert.equal(playlistName('2024-11-22 einstein.mp3'), '2024-11-22 einstein')
  assert.equal(playlistName('a\\b.mp3'), 'a-b')
  assert.equal(playlistName(`${'x'.repeat(120)}.mp3`), 'x'.repeat(100))
})

void test('artist and title are also split at an en or em dash, at the first of them', () => {
  assert.deepEqual(read('12:30 Bicep – Glue\nBicep — Glue\nBicep – Glue - Live'), [
    [750, 'Bicep', 'Glue'],
    [undefined, 'Bicep', 'Glue'],
    [undefined, 'Bicep', 'Glue - Live'],
  ])
})

void test('a hyphen without spaces stays part of the name', () => {
  assert.deepEqual(read('Jean-Michel Jarre - Oxygene\nJay-Z\nA–B'), [
    [undefined, 'Jean-Michel Jarre', 'Oxygene'],
    [undefined, undefined, 'Jay-Z'],
    [undefined, undefined, 'A–B'],
  ])
})

void test('a match directly in the library folder says it is in no genre folder', () => {
  const root = libraryIndex([{ location: '', track: { path: '/m/g.mp3', file_name: 'g.mp3', artist: 'Bicep', title: 'Glue' } }], [], '00 New')
  assert.equal(trackRows(parseTrackList('Bicep - Glue'), root)[0]!.folder, 'no genre folder')
})
