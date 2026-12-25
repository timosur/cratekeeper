import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { TrackInfo } from '../../shared/tracks.ts'
import { closedForm, earlierValues, emptyText, isComplete, playableSets, rowActions, setCards, toFileNote, type SetEntry } from './setViews.ts'

const set = (path: string, fields: Partial<TrackInfo> = {}, rest: Partial<SetEntry> = {}): SetEntry => {
  const file_name = path.split('/').pop()!
  return {
    track: { path: `/m/01 Sets/${path}`, file_name, extension: file_name.split('.').pop()!.toLowerCase(), modified_epoch: 0, rating: 0, ...fields } as TrackInfo,
    date: null,
    track_list: '',
    filed: /^\d{4}\//.test(path),
    ...rest,
  }
}

const old = set('2023/2023-08-20 Chill.mp3', { title: 'Chill', genre: 'Downtempo' }, { date: '2023-08-20' })
const spring = set('2024/2024-03-01 spring.mp3', { title: 'spring', album: 'Boulderroom' }, { date: '2024-03-01' })
const winter = set('2024/2024-11-22 einstein.mp3', { title: 'einstein', artist: 'Marsh' }, { date: '2024-11-22', track_list: '12:30 Bicep - Glue' })
const raw = set('ZOOM0004.MP3')
const all = [old, spring, winter, raw]

const names = (sets: SetEntry[]) => sets.map((entry) => entry.track.file_name)
const found = (query: string) => {
  const { toFile, years } = setCards(all, query)
  return names([...toFile, ...years.flatMap(([, sets]) => sets)])
}

void test('years and the sets within a year are listed newest first, and new files apart', () => {
  const { toFile, years } = setCards(all, '')
  assert.deepEqual(names(toFile), ['ZOOM0004.MP3'])
  assert.deepEqual(years.map(([year, sets]) => [year, names(sets)]), [
    ['2024', ['2024-11-22 einstein.mp3', '2024-03-01 spring.mp3']],
    ['2023', ['2023-08-20 Chill.mp3']],
  ])
})

void test('the filter finds name, event, style, who played, date and track list, whatever the case', () => {
  assert.deepEqual(found('ZOOM'), ['ZOOM0004.MP3'])
  assert.deepEqual(found('Spring'), ['2024-03-01 spring.mp3'])
  assert.deepEqual(found('boulder'), ['2024-03-01 spring.mp3'])
  assert.deepEqual(found('downtempo'), ['2023-08-20 Chill.mp3'])
  assert.deepEqual(found('marsh'), ['2024-11-22 einstein.mp3'])
  assert.deepEqual(found('2023-08'), ['2023-08-20 Chill.mp3'])
  assert.deepEqual(found(' glue '), ['2024-11-22 einstein.mp3'])
  assert.deepEqual(found('nothing'), [])
})

void test('the screen says why it lists no set', () => {
  assert.equal(emptyText('electronic', null, 0), 'Reading the sets…')
  assert.equal(emptyText('electronic', [], 0), 'No sets yet. Add recordings with "Add sets…" or put them into 01 Sets in Finder.')
  assert.equal(emptyText('electronic', all, 0), 'No set matches the filter.')
  assert.equal(emptyText('electronic', all, 2), '')
  assert.equal(emptyText('commercial', null, 0), 'Sets are kept in Electronic.')
  // The status bar says why; the screen must not claim to still be reading.
  assert.equal(emptyText('electronic', null, 0, 'Connect its disk.'), '')
})

void test('a WAV can only be played and deleted', () => {
  assert.deepEqual(rowActions(set('STE-001.wav'), true), { file: false, rate: false, delete: true })
  assert.deepEqual(rowActions(raw, true), { file: true, rate: true, delete: true })
})

void test('a phone can rate a set but neither file nor delete it', () => {
  assert.deepEqual(rowActions(raw, false), { file: false, rate: true, delete: false })
})

void test('the form offers earlier events, styles and players, and the genres as styles', () => {
  const again = set('2022/x.mp3', { album: 'Boulderroom', genre: 'House' })
  assert.deepEqual(earlierValues([...all, again], ['Techno', 'House']), {
    events: ['Boulderroom'],
    styles: ['Downtempo', 'House', 'Techno'],
    players: ['Marsh'],
  })
})

void test('a set can only be saved with a date and a name', () => {
  assert.equal(isComplete({ date: '2024-11-22', name: 'einstein' }), true)
  assert.equal(isComplete({ date: '', name: 'einstein' }), false)
  assert.equal(isComplete({ date: '2024-11-22', name: '  ' }), false)
})

void test('where there are no sets to read, the player does not wait for them', () => {
  assert.deepEqual(playableSets('commercial', null), [])
  assert.equal(playableSets('electronic', null), null)
  assert.equal(playableSets('electronic', all), all)
})

void test('a phone says to file on the Mac, and does not point to "Add sets…"', () => {
  assert.equal(toFileNote(false), 'File sets on the Mac.')
  assert.equal(toFileNote(true), '')
  assert.equal(emptyText('electronic', [], 0, null, false), 'No sets yet. Add recordings on the Mac.')
})

void test('a save closes the form of the saved set and no other', () => {
  assert.equal(closedForm(raw.track.path, raw.track.path), null)
  assert.equal(closedForm(old.track.path, raw.track.path), old.track.path)
  assert.equal(closedForm(null, raw.track.path), null)
})
