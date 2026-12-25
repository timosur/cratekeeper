import assert from 'node:assert/strict'
import { test } from 'node:test'
import { addTrack, createPlaylist, createPlaylistWith, deletePlaylist, deleteQuestion, entriesOf, MISSING, moveTrack, NO_PLAYLISTS, playableEntries, readPlaylists, relativePath, removeTrack, renamePlaylist, savePlaylists, type Playlist } from './playlists.ts'

const car: Playlist[] = [{ name: 'Car', tracks: ['Techno/2024/a.mp3'] }]

void test('adding a track puts it last and says so', () => {
  const { playlists, message } = addTrack(car, 'Car', 'Techno/2024/b.mp3')
  assert.deepEqual(playlists[0]!.tracks, ['Techno/2024/a.mp3', 'Techno/2024/b.mp3'])
  assert.equal(message, 'Added to Car.')
})

void test('a track the playlist holds already is not added again', () => {
  const { playlists, message } = addTrack(car, 'Car', 'Techno/2024/a.mp3')
  assert.equal(playlists, car)
  assert.equal(message, 'Already in Car.')
})

void test('a name that exists, case ignored, is refused with the existing name', () => {
  assert.equal(createPlaylist(car, 'car').error, 'A playlist named Car already exists.')
  assert.equal(renamePlaylist([...car, { name: 'Home', tracks: [] }], 'Home', ' CAR ').error, 'A playlist named Car already exists.')
})

void test('names are 1 to 100 characters without a slash', () => {
  for (const bad of ['', '  ', 'a/b', 'a\\b', 'x'.repeat(101)]) assert.ok(createPlaylist([], bad).error, bad)
  assert.deepEqual(createPlaylist([], ' Car ').playlists, [{ name: 'Car', tracks: [] }])
})

void test('a playlist can be renamed to the case of its own name', () => {
  assert.equal(renamePlaylist(car, 'Car', 'CAR').playlists[0]!.name, 'CAR')
})

void test('deleting a playlist asks first and keeps the others', () => {
  assert.equal(deleteQuestion('Car'), 'Delete playlist Car? The tracks stay in the library.')
  assert.deepEqual(deletePlaylist([...car, { name: 'Home', tracks: [] }], 'Car'), [{ name: 'Home', tracks: [] }])
})

void test('tracks move up and down and stop at the ends', () => {
  const list = [{ name: 'Car', tracks: ['a', 'b', 'c'] }]
  assert.deepEqual(moveTrack(list, 'Car', 2, -1)[0]!.tracks, ['a', 'c', 'b'])
  assert.deepEqual(moveTrack(list, 'Car', 0, -1)[0]!.tracks, ['a', 'b', 'c'])
  assert.deepEqual(moveTrack(list, 'Car', 2, 1)[0]!.tracks, ['a', 'b', 'c'])
  assert.deepEqual(removeTrack(list, 'Car', 1)[0]!.tracks, ['a', 'c'])
})

void test('a path below the root is the same on the Mac and on the phone', () => {
  assert.equal(relativePath('/Users/dj/Electronic', '/Users/dj/Electronic/Techno/2024/a.mp3'), 'Techno/2024/a.mp3')
  assert.equal(relativePath('/electronic', '/electronic/Techno/2024/a.mp3'), 'Techno/2024/a.mp3')
})

void test('an entry whose file is gone is missing, and shows normally once it is back', () => {
  const root = '/m'
  const there = new Set(['/m/Techno/2024/a.mp3'])
  assert.deepEqual(entriesOf(car[0]!, root, there).map((entry) => entry.missing), [false])
  assert.deepEqual(entriesOf(car[0]!, root, new Set()).map((entry) => entry.missing), [true])
  assert.deepEqual(entriesOf(car[0]!, root, there).map((entry) => entry.missing), [false])
  assert.equal(MISSING, 'Not in the library any more')
})

void test('no playlists reads as the empty list and writes nothing', async () => {
  const calls: string[] = []
  const call = (async (command: string) => (calls.push(command), { revision: 0, playlists: [] })) as never
  assert.deepEqual(await readPlaylists(call, '/m'), { revision: 0, playlists: [] })
  assert.deepEqual(calls, ['playlists_load'])
  assert.equal(NO_PLAYLISTS, 'No playlists yet.')
})

void test('each library is read from its own root', async () => {
  const stored: Record<string, Playlist[]> = { '/electronic': car, '/commercial': [] }
  const call = (async (_command: string, args: { root: string }) => ({ revision: 1, playlists: stored[args.root] })) as never
  assert.equal((await readPlaylists(call, '/electronic')).playlists.length, 1)
  assert.equal((await readPlaylists(call, '/commercial')).playlists.length, 0)
})

void test('a save refused as stale reads again and gives the message', async () => {
  const fresh = { revision: 5, playlists: [{ name: 'Car', tracks: ['x', 'y'] }] }
  const message = 'Playlists were changed on another device. They have been read again; try once more.'
  const call = (async (command: string) => {
    if (command === 'playlists_save') throw message
    return fresh
  }) as never
  const result = await savePlaylists(call, '/m', { revision: 4, playlists: car }, [{ name: 'Home', tracks: [] }])
  assert.deepEqual(result, { state: fresh, error: message })
})

void test('another failed save keeps what was read and reads nothing again', async () => {
  const calls: string[] = []
  const read = { revision: 4, playlists: car }
  const call = (async (command: string) => {
    calls.push(command)
    throw 'A playlist names a file outside the library.'
  }) as never
  const result = await savePlaylists(call, '/m', read, car)
  assert.deepEqual(result, { state: read, error: 'A playlist names a file outside the library.' })
  assert.deepEqual(calls, ['playlists_save'])
})

void test('a missing entry is left out of the queue', () => {
  const entries = entriesOf(car[0]!, '/m', new Set(['/m/Techno/2024/a.mp3']))
  assert.deepEqual(playableEntries(entries, new Map([['/m/Techno/2024/a.mp3', 'A']])), ['A'])
  assert.deepEqual(playableEntries(entries, new Map()), [])
})

void test('a playlist is made with tracks in their order, each kept once, and says how many were saved', () => {
  assert.deepEqual(createPlaylistWith([], '2024-11-22 einstein', ['b', 'a', 'b'], 3), {
    playlists: [{ name: '2024-11-22 einstein', tracks: ['b', 'a'] }],
    message: 'Saved 2 of 3 tracks as playlist 2024-11-22 einstein.',
  })
})

void test('a playlist of that name is not changed', () => {
  const list = [{ name: '2024-11-22 Einstein', tracks: ['x'] }]
  const made = createPlaylistWith(list, '2024-11-22 einstein', ['a'], 1)
  assert.equal(made.playlists, list)
  assert.equal(made.error, 'A playlist named 2024-11-22 Einstein already exists.')
})
