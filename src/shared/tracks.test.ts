import assert from 'node:assert/strict'
import { test } from 'node:test'
import { filterTracks, formatDuration, isIncoming, moveRequirements, restoreUnrated, statusSummary, trashPathFor, type DuplicateCopy, type TrackInfo } from './tracks.ts'

const track = (file_name: string, fields: Partial<TrackInfo> = {}): TrackInfo => ({
  path: `/m/00 New/${file_name}`,
  file_name,
  extension: 'mp3',
  size_bytes: 1,
  created_epoch: 0,
  modified_epoch: 0,
  rating: 0,
  tags: [],
  ...fields,
})
const copy = (file_name: string): DuplicateCopy => ({ genre: 'House', year: '2020', track: track(file_name) })
const names = (list: TrackInfo[]) => list.map((entry) => entry.file_name)

void test('trashed files get a unique name in the trash and keep their extension', () => {
  assert.equal(trashPathFor('/m', '/m/House/2020/a.b.mp3', 5), '/m/_BACKUP_ORGANIZE/_TRASH/a.b (5).mp3')
  assert.equal(trashPathFor('/m', '/m/House/noext', 5), '/m/_BACKUP_ORGANIZE/_TRASH/noext (5)')
  assert.equal(trashPathFor('/m', '/m/House/.hidden', 5), '/m/_BACKUP_ORGANIZE/_TRASH/.hidden (5)')
})

void test('incoming tracks are searched by file name and tags, ignoring case', () => {
  const tracks = [track('b.mp3', { artist: 'Zed' }), track('a.mp3', { title: 'Zedd' }), track('c.mp3')]
  assert.deepEqual(names(filterTracks(tracks, ' ZED ', 'name')), ['a.mp3', 'b.mp3'])
  assert.deepEqual(names(filterTracks(tracks, 'c.mp', 'name')), ['c.mp3'])
})

void test('incoming tracks sort newest first by date and by file name within a tie', () => {
  const tracks = [track('b.mp3', { created_epoch: 1 }), track('a.mp3', { created_epoch: 1 }), track('c.mp3', { created_epoch: 2 })]
  assert.deepEqual(names(filterTracks(tracks, '', 'created')), ['c.mp3', 'a.mp3', 'b.mp3'])
  assert.deepEqual(names(tracks), ['b.mp3', 'a.mp3', 'c.mp3'])
})

void test('a move needs a four-digit year in Electronic only, and a typed year wins over the tag', () => {
  assert.equal(moveRequirements(track('a.mp3', { year: '2020' }), '1999', true).moveYear, '1999')
  assert.equal(moveRequirements(track('a.mp3', { year: '2020' }), '19', true).moveYear, '2020')
  assert.equal(moveRequirements(track('a.mp3', { year: '2020-01-01' }), undefined, true).needsYear, true)
  assert.equal(moveRequirements(track('a.mp3'), undefined, false).needsYear, false)
})

void test('only MP3s must be rated before a move', () => {
  assert.equal(moveRequirements(track('a.mp3'), undefined, true).needsRating, true)
  assert.equal(moveRequirements(track('a.mp3', { rating: 3 }), undefined, true).needsRating, false)
  assert.equal(moveRequirements(track('a.flac', { extension: 'flac' }), undefined, true).needsRating, false)
})

void test('undoing a rating puts the track back in its place without listing it twice', () => {
  const [a, b, c] = [copy('a.mp3'), copy('b.mp3'), copy('c.mp3')]
  assert.deepEqual(restoreUnrated([a, c], b, 1), [a, b, c])
  assert.deepEqual(restoreUnrated([a, b, c], b, 1), [a, b, c])
})

void test('durations are shown as minutes and seconds', () => {
  assert.equal(formatDuration(185.4), '3:05')
  assert.equal(formatDuration(59.6), '1:00')
  assert.equal(formatDuration(undefined), '-')
})

void test('only the incoming folder and its subfolders count as incoming', () => {
  assert.equal(isIncoming('00 NEW', '00 New'), true)
  assert.equal(isIncoming('00 New/promo', '00 New'), true)
  assert.equal(isIncoming('House/2020', '00 New'), false)
  assert.equal(isIncoming('00 New Wave/1983', '00 New'), false)
  assert.equal(isIncoming('', '00 New'), false)
})

void test('the status bar sums up the library', () => {
  const state = { page: 'library', label: 'Electronic', notOpen: false, isLoading: false, incomingName: '00 New', trackCount: 1, duplicateCount: 0, unratedCount: null } as const
  const library = [
    { track: { file_name: 'a.mp3' }, location: '00 NEW' },
    { track: { file_name: '[VINYL 000001-A1] x.mp3' }, location: 'House/2020' },
    { track: { file_name: '[VINYL 000001-A2] y.mp3' }, location: 'House/2020' },
  ]
  assert.equal(statusSummary({ ...state, library }), 'Electronic: 3 MP3s, 2 sorted, 1 in 00 New')
  assert.equal(statusSummary({ ...state, library, page: 'vinyls' }), 'Electronic: 1 record, 2 vinyl tracks')
  assert.equal(statusSummary({ ...state, library, page: 'sort' }), 'Electronic: 1 track to sort in 00 New')
  assert.equal(statusSummary({ ...state, library, page: 'unrated' }), 'Electronic: checking ratings…')
  assert.equal(statusSummary({ ...state, library: null }), 'Electronic: reading the library…')
  assert.equal(statusSummary({ ...state, library: null, notOpen: true }), 'Electronic is not open')
})
