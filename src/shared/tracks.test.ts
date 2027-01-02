import assert from 'node:assert/strict'
import { test } from 'node:test'
import { genrePage, inSets, yearOfSet, filterTracks, pickedIndex, sortHeading, formatDuration, indexWith, indexWithout, isIncoming, moveRequirements, restoreUnrated, statusSummary, duplicatesIntro, moveHints, openOtherFolder, PHONE_SCREENS, stillShown, statusAfterRescan, takeLatest, withoutCheckFailure, type DuplicateCopy, type TrackInfo } from './tracks.ts'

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
  const state = { page: 'library', label: 'Electronic', notOpen: false, isLoading: false, incomingName: '00 New', trackCount: 1, duplicateCount: null, duplicatesError: null, unratedCount: null } as const
  const library = [
    { track: { file_name: 'a.mp3' }, location: '00 NEW' },
    { track: { file_name: '[000001-A1] x.mp3' }, location: 'House/2020' },
    { track: { file_name: '[VINYL 000001-A2] y.mp3' }, location: 'House/2020' },
  ]
  assert.equal(statusSummary({ ...state, library }), 'Electronic: 3 MP3s, 2 sorted, 1 in 00 New')
  assert.equal(statusSummary({ ...state, library, page: 'vinyls' }), 'Electronic: 1 record, 2 vinyl tracks')
  assert.equal(statusSummary({ ...state, library, page: 'sort' }), 'Electronic: 1 track to sort in 00 New')
  assert.equal(statusSummary({ ...state, library, page: 'unrated' }), 'Electronic: checking ratings…')
  assert.equal(statusSummary({ ...state, library, page: 'duplicates' }), 'Electronic: checking for duplicates…')
  assert.equal(statusSummary({ ...state, library, page: 'duplicates', duplicateCount: 0 }), 'Electronic: no duplicates')
  assert.equal(statusSummary({ ...state, library, page: 'duplicates', duplicateCount: 2 }), 'Electronic: 2 duplicates to resolve')
  // A failed check keeps its reason, also when the MP3s couldn't be read either.
  for (const read of [library, null]) {
    assert.equal(statusSummary({ ...state, library: read, page: 'duplicates', duplicatesError: 'Permission denied' }), 'Duplicate check failed: Permission denied')
  }
  assert.equal(statusSummary({ ...state, library, duplicatesError: 'Permission denied' }), 'Electronic: 3 MP3s, 2 sorted, 1 in 00 New')
  assert.equal(statusSummary({ ...state, library: null }), 'Electronic: reading the library…')
  assert.equal(statusSummary({ ...state, library: null, notOpen: true }), 'Electronic is not open')
})

void test('the status bar of Get music names the library the playlist is compared with', () => {
  const state = { page: 'music' as const, label: 'Commercial', notOpen: false, isLoading: false, incomingName: '00 New', trackCount: 0, duplicateCount: 0, duplicatesError: null, unratedCount: 0, library: [] }
  assert.equal(statusSummary(state), 'Commercial: playlist tracks are checked against this library')
  assert.equal(statusSummary({ ...state, notOpen: true }), 'Commercial is not open')
  assert.equal(statusSummary({ ...state, library: null }), 'Commercial: reading the library…')
})

void test('the selected track stays selected when tracks are added, in every order and with a search', () => {
  const shownIn = (tracks: TrackInfo[], search: string, sortMode: 'name' | 'genre' | 'created' | 'modified') => filterTracks(tracks, search, sortMode)
  const old = [track('b.mp3', { genre: 'House', created_epoch: 2, modified_epoch: 2 }), track('d.mp3', { genre: 'Techno', created_epoch: 1, modified_epoch: 1 })]
  const added = [track('a.mp3', { genre: 'Ambient', created_epoch: 9, modified_epoch: 9 }), track('c.mp3', { genre: 'House', created_epoch: 8, modified_epoch: 8 })]
  for (const sortMode of ['name', 'genre', 'created', 'modified'] as const) {
    for (const search of ['', 'mp3', 'd']) {
      const shown = shownIn([...old], search, sortMode)
      shown.forEach((selected, index) => {
        const next = indexWith(shown, index, added, search, sortMode)
        assert.equal(shownIn([...old, ...added], search, sortMode)[next]?.path, selected.path, `${sortMode} "${search}" ${selected.file_name}`)
      })
    }
  }
})

void test('the then-last track is selected after the selected last track leaves', () => {
  const shown = [track('a.mp3'), track('b.mp3'), track('c.mp3')]
  // The selected last track leaves: the new last one is selected.
  assert.equal(indexWithout(shown, 2, '/m/00 New/c.mp3'), 1)
  // A track before it leaves: the same track stays selected, one index lower.
  assert.equal(indexWithout(shown, 2, '/m/00 New/a.mp3'), 1)
  // A track after it leaves: the same track stays selected.
  assert.equal(indexWithout(shown, 0, '/m/00 New/c.mp3'), 0)
  // The only track leaves: the empty list selects the first.
  assert.equal(indexWithout([track('a.mp3')], 0, '/m/00 New/a.mp3'), 0)
})

void test('an index past the end stands for the last track, and an empty list selects the first', () => {
  const shown = [track('b.mp3'), track('c.mp3')]
  assert.equal(indexWith(shown, 7, [track('a.mp3')], '', 'name'), 2)
  assert.equal(indexWith([], 0, [track('a.mp3')], '', 'name'), 0)
  assert.equal(indexWith(shown, 0, [track('b.mp3'), track('a.mp3')], '', 'name'), 1)
})

void test('Duplicates says there are none only once a check has found nothing', () => {
  assert.equal(duplicatesIntro('running', 0, 'Electronic'), 'Checking for duplicates…')
  assert.equal(duplicatesIntro('failed', 0, 'Electronic'), 'The duplicate check failed. Rescan to try again.')
  assert.equal(duplicatesIntro('done', 0, 'Electronic'), 'No duplicates in Electronic.')
  assert.equal(duplicatesIntro('done', 0, 'Commercial'), 'No duplicates in Commercial.')
})

void test('Duplicates counts the tracks and warns about rekordbox cues', () => {
  const advice =
    'Listen and keep the right one; the other copies go to _BACKUP_ORGANIZE/_TRASH (⌘Z restores). Cues in rekordbox belong to one copy. If you keep a copy with another file name, they are lost at the next export.'
  assert.equal(duplicatesIntro('done', 1, 'Electronic'), `1 track is in the library more than once. ${advice}`)
  assert.equal(duplicatesIntro('done', 2, 'Electronic'), `2 tracks are in the library more than once. ${advice}`)
})

void test('an older check that answers last does not replace a newer answer', async () => {
  const count = { current: 0 }
  const taken: (string | null)[] = []
  const take = (found: string | null) => taken.push(found)
  let answer: (found: string) => void = () => {}
  let fail: (error: Error) => void = () => {}
  const slow = takeLatest(count, new Promise<string>((resolve) => (answer = resolve)), take)
  const failing = takeLatest(count, new Promise<string>((_, reject) => (fail = reject)), take)
  assert.equal(await takeLatest(count, Promise.resolve('new'), take), 'new')

  answer('old')
  fail(new Error('unreadable'))
  // Each caller still gets its own answer.
  assert.equal(await slow, 'old')
  await assert.rejects(failing, /unreadable/)
  assert.deepEqual(taken, ['new'])

  await assert.rejects(takeLatest(count, Promise.reject<string>(new Error('gone')), take), /gone/)
  assert.deepEqual(taken, ['new', null])
})

void test('a check of the folder opened before no longer counts once another folder is opened', async () => {
  const checks = { root: '', current: 0 }
  const taken: (string | null)[] = []
  const take = (found: string | null) => taken.push(found)
  assert.equal(openOtherFolder(checks, '/old'), true)
  let answer: (found: string) => void = () => {}
  const slow = takeLatest(checks, new Promise<string>((resolve) => (answer = resolve)), take)

  assert.equal(openOtherFolder(checks, '/new'), true)
  answer('old list')
  await slow
  assert.deepEqual(taken, [])
})

void test('opening the same folder again keeps its running check', async () => {
  const checks = { root: '/m', current: 0 }
  const taken: (string | null)[] = []
  let answer: (found: string) => void = () => {}
  const running = takeLatest(checks, new Promise<string>((resolve) => (answer = resolve)), (found) => taken.push(found))

  assert.equal(openOtherFolder(checks, '/m'), false)
  answer('list')
  await running
  assert.deepEqual(taken, ['list'])
})

void test('a failed duplicate check stays in the status bar when the rescan ends, with or without a scan error', () => {
  const failed = 'Duplicate check failed: Permission denied'
  assert.equal(statusAfterRescan(failed, ''), failed)
  assert.equal(statusAfterRescan(failed, 'No such file or directory'), failed)
})

void test('a rescan without a failed duplicate check clears its progress or shows the scan error', () => {
  assert.equal(statusAfterRescan('Rescanning…', ''), '')
  assert.equal(statusAfterRescan('Rescanning…', 'No such file or directory'), 'No such file or directory')
})

void test('only the message of a failed duplicate check is cleared once it is outdated', () => {
  assert.equal(withoutCheckFailure('Duplicate check failed: Permission denied'), '')
  for (const other of ['', 'Rescanning…', 'Resolved: X kept in House/2019, 1 copy moved to trash']) assert.equal(withoutCheckFailure(other), other)
})

void test('a missing year or rating blocks the genres on the phone and says which', () => {
  const bare = track('a.mp3', { year: undefined, rating: 0 })
  assert.deepEqual(moveHints(bare, undefined, true), ['Enter a four-digit year first.', 'Rate the track first.'])
  assert.deepEqual(moveHints(bare, '2021', true), ['Rate the track first.'])
  assert.deepEqual(moveHints(bare, undefined, false), ['Rate the track first.'])
  assert.deepEqual(moveHints(track('a.mp3', { year: '20', rating: 3 }), undefined, true), ['Enter a four-digit year first.'])
  assert.deepEqual(moveHints(track('a.flac', { extension: 'flac' }), '2021', true), [])
})

void test('the shown track stays at a new read, and else the next one of the old list is shown', () => {
  const [a, b, c] = [track('a.mp3'), track('b.mp3'), track('c.mp3')]
  assert.equal(stillShown([a, b, c], b.path, [track('0.mp3'), a, b]), b.path)
  assert.equal(stillShown([a, b, c], b.path, [a, c]), c.path)
  assert.equal(stillShown([a, b, c], c.path, [a, b]), b.path)
  assert.equal(stillShown([], null, [a]), a.path)
  assert.equal(stillShown([a], a.path, []), null)
})

void test('the phone offers Sort, Library, Unrated, Duplicates, Add vinyl, Get music and Sets, and nothing that only the Mac has', () => {
  assert.deepEqual(PHONE_SCREENS, { bar: ['sort', 'library', 'unrated'], more: ['duplicates', 'vinyl', 'music', 'sets'] })
})

void test('the duplicates text names Undo on the phone, which has no ⌘Z and no Rescan', () => {
  assert.match(duplicatesIntro('done', 1, 'Electronic', false), /\(Undo restores\)/)
  assert.match(duplicatesIntro('done', 1, 'Electronic'), /\(⌘Z restores\)/)
  assert.equal(duplicatesIntro('failed', 0, 'Electronic', false), 'The duplicate check failed. Reload the page to try again.')
})

void test('an empty incoming folder says "Nothing to sort." on the phone, once it has been read', () => {
  assert.equal(sortHeading(undefined, false, true), 'Nothing to sort.')
  assert.equal(sortHeading(undefined, false, false), 'Reading the library…')
  assert.equal(sortHeading(undefined, true, true), 'No track loaded')
  assert.equal(sortHeading(track('a.mp3'), false, true), 'a.mp3')
})

void test('a track picked from a searched list is the one shown in the whole list', () => {
  const all = [track('c.mp3'), track('a.mp3'), track('b zed.mp3')]
  const [found] = filterTracks(all, 'zed', 'name')
  assert.equal(filterTracks(all, '', 'name')[pickedIndex(all, 'name', found!.path)], found)
  assert.equal(pickedIndex(all, 'name', undefined), 0)
})

void test('the status bar of Sets counts the sets, and says so in Commercial', () => {
  const state = { page: 'sets' as const, label: 'Electronic', notOpen: false, isLoading: false, incomingName: '00 New', trackCount: 0, duplicateCount: null, duplicatesError: null, unratedCount: null, library: null }
  assert.equal(statusSummary({ ...state, sets: [{ filed: true }, { filed: false }] }), 'Electronic: 2 sets, 1 to file')
  assert.equal(statusSummary({ ...state, sets: [{ filed: true }] }), 'Electronic: 1 set, 0 to file')
  assert.equal(statusSummary({ ...state, sets: null }), 'Electronic: reading the sets…')
  assert.equal(statusSummary({ ...state, sets: null, setsError: 'Reading the sets failed: x' }), 'Reading the sets failed: x')
  assert.equal(statusSummary({ ...state, label: 'Commercial', sets: null }), 'Sets are kept in Electronic')
})

void test('a set is one below 01 Sets, and its year is the folder it is in', () => {
  assert.equal(inSets('/m', '/m/01 Sets/new.mp3'), true)
  assert.equal(inSets('/m', '/m/House/01 Sets/a.mp3'), false)
  assert.equal(yearOfSet('/m/01 Sets/2024/a.mp3'), '2024')
})

const genreList = (length: number) => Array.from({ length }, (_, index) => `G${index + 1}`)

void test('twelve genres are two pages, and the second starts with the tenth genre', () => {
  const genres = genreList(12)
  assert.deepEqual(genrePage(genres, 0), { slots: genres.slice(0, 9), page: 0, pages: 2 })
  const second = genrePage(genres, 1)
  assert.deepEqual(second, { slots: ['G10', 'G11', 'G12'], page: 1, pages: 2 })
  assert.equal(second.slots[3], undefined)
})

void test('the genre pages wrap around at both ends', () => {
  assert.equal(genrePage(genreList(12), 2).page, 0)
  assert.equal(genrePage(genreList(12), -1).page, 1)
})

void test('nine genres are one page whatever page is asked for', () => {
  const genres = genreList(9)
  for (const page of [-1, 0, 1, 5]) assert.deepEqual(genrePage(genres, page), { slots: genres, page: 0, pages: 1 })
})

void test('a genre page that no longer exists shows existing genres', () => {
  assert.deepEqual(genrePage(genreList(12), 2).slots, genreList(9))
})

void test('no genres are one empty page', () => {
  assert.deepEqual(genrePage([], 1), { slots: [], page: 0, pages: 1 })
})
