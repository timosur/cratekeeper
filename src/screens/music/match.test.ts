import assert from 'node:assert/strict'
import { test } from 'node:test'
import { libraryFolders, libraryIndex, missingNote, sameTrack } from './match.ts'

const entry = (location: string, artist: string, title: string, file_name = `${title}.mp3`) => ({ location, track: { file_name, artist, title } })
const spotify = (title: string, ...artists: string[]) => ({ title, artists: artists.join(',\u00a0') })
/** The folder shown for a playlist track when the library has these sorted MP3s. */
const folderIn = (library: ReturnType<typeof entry>[], track: ReturnType<typeof spotify>) => libraryFolders(library, [], '00 New')(track)
const has = (artist: string, title: string, track: ReturnType<typeof spotify>) => folderIn([entry('House/2020', artist, title)], track) !== undefined

void test('a sorted track is marked with its folder although the artists are ordered and the remix written differently', () => {
  const library = [entry('Techno/2024', 'Space 92, Oxia', 'Domino (Space 92 Remix)')]
  assert.equal(folderIn(library, spotify('Domino - Space 92 Remix', 'Oxia', 'Space 92')), 'Techno/2024')
})

void test('the store version of the same track is marked', () => {
  for (const title of ['Shanghai (Original Mix)', 'Shanghai (Extended Mix)', 'Shanghai [Radio Edit]', 'Shanghai - Extended Mix', 'Shanghai (feat. X)', 'SHANGHAI (Feat X) (Original Mix)']) {
    assert.equal(has('Y', title, spotify('Shanghai', 'Y')), true, title)
  }
  assert.equal(has('Y', 'Shanghai', spotify('Shanghai - Radio Edit', 'Y')), true)
})

void test('accents, case and punctuation do not matter', () => {
  assert.equal(has('Beyonce', 'Deja Vu', spotify('Déjà-Vu!', 'BEYONCÉ')), true)
})

void test('another remix or another artist is not marked', () => {
  assert.equal(has('Y', 'Shanghai (Y Remix)', spotify('Shanghai', 'Y')), false)
  assert.equal(has('Z', 'Shanghai', spotify('Shanghai', 'Y')), false)
  assert.equal(has('Yotto', 'Shanghai', spotify('Shanghai', 'Y')), false)
  assert.equal(has('Y', 'Shanghai Nights', spotify('Shanghai', 'Y')), false)
  assert.equal(has('Y', 'The Original Mix', spotify('The', 'Y')), false)
})

void test('titles in other scripts match only themselves', () => {
  assert.equal(has('Кино', 'Группа крови', spotify('Группа крови', 'Кино')), true)
  assert.equal(has('A', 'がらす', spotify('からす', 'A')), false)
  assert.equal(has('A', '東京', spotify('大阪', 'A')), false)
})

void test('an artist with a comma in the name stays whole', () => {
  assert.equal(has('Tyler, The Creator', 'Earfquake', spotify('Earfquake', 'Tyler, The Creator')), true)
  assert.equal(has('Tyler', 'Earfquake', spotify('Earfquake', 'Tyler, The Creator')), false)
})

void test('an empty title or artist never matches', () => {
  assert.equal(has('Y', '', spotify('', 'Y')), false)
  assert.equal(has('Y', '?!', spotify('...', 'Y')), false)
  assert.equal(has('', 'Shanghai', spotify('Shanghai', '!!!')), false)
  assert.equal(folderIn([{ location: 'House', track: { file_name: 'a.mp3' } } as ReturnType<typeof entry>], spotify('', '')), undefined)
})

void test('a vinyl snippet is not marked', () => {
  for (const prefix of ['[000123-A1]', '[VINYL 000123-A1]']) {
    const name = `${prefix} Y - Shanghai.mp3`
    assert.equal(folderIn([entry('House/2020', 'Y', `${prefix} Shanghai`, name)], spotify('Shanghai', 'Y')), undefined)
    assert.equal(folderIn([entry('House/2020', 'Y', 'Shanghai', name)], spotify('Shanghai', 'Y')), undefined)
  }
})

void test('incoming files of any format are marked with the incoming folder, a sorted copy wins', () => {
  const incoming = [{ file_name: 'a.flac', artist: 'Y', title: 'Shanghai' }]
  const track = spotify('Shanghai', 'Y')
  assert.equal(libraryFolders([], incoming, '00 New')(track), '00 New')
  assert.equal(libraryFolders([entry('00 New', 'Y', 'Shanghai'), entry('House/2020', 'Y', 'Shanghai')], incoming, '00 New')(track), 'House/2020')
})

void test('an incoming MP3 that has since left the incoming folder is not marked', () => {
  assert.equal(folderIn([entry('00 new', 'Y', 'Shanghai')], spotify('Shanghai', 'Y')), undefined)
})

void test('a playlist that may be longer than the list says so', () => {
  assert.equal(missingNote(true, 200), "Showing the first 100 of 200 tracks. Spotify's public page has no more; put the rest in a second playlist.")
  assert.equal(missingNote(true, null), 'Showing the first 100 tracks. If the playlist is longer, put the rest in a second playlist.')
  assert.equal(missingNote(true, 100), null)
  assert.equal(missingNote(false, null), null)
})

void test('an MP3 directly in the library folder is marked as having no genre folder', () => {
  assert.equal(folderIn([entry('', 'Y', 'Shanghai')], spotify('Shanghai', 'Y')), 'no genre folder')
})

void test('a copy in a genre or the incoming folder is shown rather than one without a genre folder', () => {
  const track = spotify('Shanghai', 'Y')
  const loose = entry('', 'Y', 'Shanghai')
  const sorted = entry('House/2020', 'Y', 'Shanghai')
  assert.equal(folderIn([loose, sorted], track), 'House/2020')
  assert.equal(folderIn([sorted, loose], track), 'House/2020')
  assert.equal(libraryFolders([loose], [{ file_name: 'a.mp3', artist: 'Y', title: 'Shanghai' }], '00 New')(track), '00 New')
})

void test('the extended version of a remix is the same track, for the library and for a shop', () => {
  const track = spotify('Domino - Space 92 Remix', 'Oxia')
  const title = 'Domino (Space 92 Extended Remix)'
  assert.equal(has('Oxia', title, track), true)
  assert.equal(sameTrack(track, { artist: 'Oxia', title }), true)
})

void test('a remix is neither the original nor another remix', () => {
  const title = 'Domino (Space 92 Remix)'
  for (const other of ['Domino', 'Domino (Y Remix)', 'Domino (Y Extended Remix)']) {
    assert.equal(has('Oxia', title, spotify(other, 'Oxia')), false, other)
    assert.equal(sameTrack(spotify(other, 'Oxia'), { artist: 'Oxia', title }), false, other)
  }
})

void test('a set line gives folder and path of a sorted track, and an incoming track does not count', () => {
  const sorted = { location: 'House/2017', track: { path: '/m/House/2017/g.mp3', file_name: 'g.mp3', artist: 'Bicep', title: 'Glue' } }
  const incoming = { location: '00 New', track: { path: '/m/00 New/b.mp3', file_name: 'b.mp3', artist: 'Marsh', title: 'Belle' } }
  const find = libraryIndex([sorted, incoming], [], '00 New')
  assert.deepEqual(find({ title: 'Glue', artists: 'Bicep' }), { folder: 'House/2017', path: '/m/House/2017/g.mp3', artist: 'Bicep' })
  assert.equal(find({ title: 'Belle', artists: 'Marsh' }), undefined)
})
