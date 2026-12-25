import assert from 'node:assert/strict'
import { test } from 'node:test'
import { checkCard, fits, genreOptions, loadChoices, notEnoughText, offersCardSync, resultText, saveChoices, setChoices, summaryText, syncCard, toggleGenre, toggleYear, yearPicked } from './cardPlan.ts'

const MB = 1024 * 1024
const plan = (copy: number, copyMb: number, remove: number, freeMb: number | null) => ({ copy: Array(copy).fill('a.mp3') as string[], copy_bytes: copyMb * MB, remove: Array(remove).fill('b.mp3') as string[], free_bytes: freeMb === null ? null : freeMb * MB })
const memory = () => {
  const data = new Map<string, string>()
  return { getItem: (key: string) => data.get(key) ?? null, setItem: (key: string, value: string) => void data.set(key, value) }
}
const entries = [
  { genre: 'Techno', year: '2023' },
  { genre: 'Techno', year: '2024' },
  { genre: 'House', year: '2021' },
]

void test('Electronic offers each genre with its years', () => {
  assert.deepEqual(genreOptions(entries, true), [
    { genre: 'House', years: ['2021'] },
    { genre: 'Techno', years: ['2024', '2023'] },
  ])
})

void test('Commercial offers genres without years', () => {
  assert.deepEqual(genreOptions(entries, false).map((option) => option.years), [[], []])
})

void test('a year can be picked without the whole genre, and a whole genre covers its years', () => {
  const years = ['2024', '2023']
  const some = toggleYear([], 'Techno', '2024', years)
  assert.deepEqual(some, ['Techno/2024'])
  assert.equal(yearPicked(some, 'Techno', '2023'), false)
  const whole = toggleGenre(some, 'Techno')
  assert.deepEqual(whole, [])
  assert.deepEqual(toggleGenre(whole, 'Techno'), ['Techno'])
  assert.deepEqual(toggleYear(['Techno'], 'Techno', '2024', years), ['Techno/2023'])
})

void test('choices come back per library after a restart', () => {
  const store = memory()
  saveChoices(store, 'electronic', { card: '/Volumes/MP3', genres: ['Techno/2024'], playlists: ['Car'] })
  assert.deepEqual(loadChoices(store, 'electronic'), { card: '/Volumes/MP3', genres: ['Techno/2024'], playlists: ['Car'] })
  assert.deepEqual(loadChoices(store, 'commercial'), { card: '', genres: [], playlists: [] })
})

void test('unreadable saved choices count as none', () => {
  const store = memory()
  store.setItem('cardSync.electronic', '{nope')
  assert.deepEqual(loadChoices(store, 'electronic'), { card: '', genres: [], playlists: [] })
})

void test('the summary names tracks to copy, to remove and the free space', () => {
  assert.equal(summaryText(plan(12, 96, 3, 1840)), 'Copies 12 tracks (96 MB), removes 3 from the card. 1,840 MB free.')
  assert.equal(summaryText(plan(0, 0, 0, 10)), 'Copies 0 tracks (0 MB), removes 0 from the card. 10 MB free.')
})

void test('unknown free space is said and does not block the sync', () => {
  assert.match(summaryText(plan(1, 5, 0, null)), /Free space unknown\.$/)
  assert.equal(fits(plan(1, 5, 0, null)), true)
})

void test('a sync that does not fit is blocked with the needed and free megabytes', () => {
  const full = plan(5, 200, 0, 150)
  assert.equal(fits(full), false)
  assert.equal(notEnoughText(full), 'Not enough space on the card: 200 MB needed, 150 MB free.')
  assert.equal(fits(plan(5, 150, 0, 150)), true)
})

void test('the result counts synced tracks and names the failed files', () => {
  assert.equal(resultText({ copied: 2, removed: 0, failed: [] }, 2), 'Synced 2 of 2 tracks.')
  assert.equal(resultText({ copied: 1, removed: 0, failed: ['a.mp3: Permission denied'] }, 2), 'Synced 1 of 2 tracks. 1 failed: a.mp3: Permission denied')
})

void test('a card that is not connected is shown and only card_plan is called', async () => {
  const calls: string[] = []
  const call = (command: string) => {
    calls.push(command)
    return Promise.reject('/Volumes/MP3 is not connected. Insert the SD card and try again.')
  }
  const request = { library: 'electronic' as const, root: '/m', card: '/Volumes/MP3', genres: [], playlists: [] }
  assert.deepEqual(await checkCard(call as never, request), { error: '/Volumes/MP3 is not connected. Insert the SD card and try again.' })
  assert.deepEqual(calls, ['card_plan'])
})

void test('a card pulled out during a sync shows the backend message', async () => {
  const call = () => Promise.reject('The SD card is no longer connected. Synced 1 of 3 tracks.')
  const request = { library: 'electronic' as const, root: '/m', card: '/Volumes/MP3', genres: [], playlists: [] }
  assert.equal(await syncCard(call as never, request, 3), 'The SD card is no longer connected. Synced 1 of 3 tracks.')
})

void test('the card dialog is offered on the Mac and not on the phone', () => {
  assert.equal(offersCardSync(true), true)
  assert.equal(offersCardSync(false), false)
})

void test('"01 Sets" is offered with the years of the filed MP3 sets', () => {
  const set = (path: string, filed: boolean, extension = 'mp3') => ({ filed, track: { path: `/m/01 Sets/${path}`, extension } })
  const sets = [set('2023/a.mp3', true), set('2024/b.MP3', true, 'MP3'), set('new.mp3', false), set('2022/c.wav', true, 'wav')]
  assert.deepEqual(genreOptions([...entries, ...setChoices(sets)], true)[0], { genre: '01 Sets', years: ['2024', '2023'] })
})

void test('sets still to file are reason enough to offer "01 Sets", and no sets are not', () => {
  assert.deepEqual(setChoices([{ filed: false, track: { path: '/m/01 Sets/new.mp3', extension: 'mp3' } }]), [{ genre: '01 Sets', year: '' }])
  assert.deepEqual(setChoices(null), [])
})
