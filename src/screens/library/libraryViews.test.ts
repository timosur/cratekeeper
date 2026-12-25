import assert from 'node:assert/strict'
import { test } from 'node:test'
import { start, current, next } from '../../library/queue.ts'
import { emptyText, genreCards, groupByGenre, queueFrom, recentlyAdded, shownEntries, toQueueItem, withFolders, type LibraryTrack } from './libraryViews.ts'

const track = (name: string, location: string, created = 0, artist = ''): LibraryTrack => ({ location, track: { path: `/m/${location}/${name}.mp3`, file_name: `${name}.mp3`, artist, rating: 0, created_epoch: created } })
const entries = (...list: LibraryTrack[]) => list.map((entry) => withFolders(entry, true))

void test('playing B in a filtered card queues B then D', () => {
  const all = entries(track('A acid', 'Techno/2024'), track('B acid', 'Techno/2024'), track('C', 'Techno/2024'), track('D acid', 'Techno/2024'))
  const shown = groupByGenre(all, '', '', 'acid').get('Techno')!
  const { items, index } = queueFrom(shown, '/m/Techno/2024/B acid.mp3')
  let queue = start(items, index, false)
  assert.equal(current(queue).path, '/m/Techno/2024/B acid.mp3')
  queue = next(queue)!
  assert.equal(current(queue).path, '/m/Techno/2024/D acid.mp3')
  assert.equal(next(queue), null)
})

void test('the queue keeps its list when the filter changes later', () => {
  const all = entries(track('A', 'Techno/2024'), track('B', 'Techno/2024'), track('C', 'Techno/2024'))
  const { items, index } = queueFrom(all, all[0]!.track.path)
  const queue = start(items, index, false)
  groupByGenre(all, '', '', 'zzz')
  assert.equal(current(next(queue)!).path, all[1]!.track.path)
})

void test('recently added lists the newest first and stops at 100', () => {
  const many = Array.from({ length: 120 }, (_, i) => track(`t${i}`, 'House/2023', i))
  const shown = recentlyAdded(entries(...many), '')
  assert.equal(shown.length, 100)
  assert.equal(shown[0]!.track.file_name, 't119.mp3')
  assert.equal(shown[99]!.track.file_name, 't20.mp3')
})

void test('recently added applies the text filter to the newest 100', () => {
  const list = [track('old', 'House/2023', 1, 'Ann'), track('new', 'Techno/2024', 2, 'Bob'), track('newer', 'Techno/2024', 3, 'Ann')]
  assert.deepEqual(recentlyAdded(entries(...list), 'ann').map((entry) => entry.track.file_name), ['newer.mp3', 'old.mp3'])
})

void test('a track just sorted is among the first of recently added with its genre', () => {
  const shown = recentlyAdded(entries(track('x', 'House/2023', 1), track('fresh', 'Techno/2024', 9)), '')
  assert.equal(shown[0]!.track.file_name, 'fresh.mp3')
  assert.equal(shown[0]!.genre, 'Techno')
})

void test('an empty library says so and a filter with no match says that', () => {
  assert.equal(emptyText(0), 'No sorted MP3s in the library yet.')
  assert.equal(emptyText(5), 'No track matches the filter.')
})

void test('shuffle all queues every shown track', () => {
  const all = entries(track('A', 'Techno/2024'), track('B', 'House/2023'), track('C', 'Techno/2023'))
  const shown = groupByGenre(all, 'Techno', '', '')
  assert.deepEqual(queueFrom(shownEntries(shown), shownEntries(shown)[0]!.track.path).items.map((item) => item.path).sort(), [all[0]!.track.path, all[2]!.track.path].sort())
})

void test('the playlists view shows no genre cards', () => {
  const byGenre = groupByGenre(entries(track('A', 'Techno/2024')), '', '', '')
  assert.equal(genreCards('genre', byGenre).length, 1)
  assert.equal(genreCards('playlists', byGenre).length, 0)
  assert.equal(genreCards('recent', byGenre).length, 0)
})

void test("a queued track carries its length, which auto mix needs to know before it is decoded", () => {
  const entry = track('A', 'Techno/2024')
  assert.equal(toQueueItem({ ...entry, track: { ...entry.track, duration_seconds: 312 } }).length, 312)
})
