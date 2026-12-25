import assert from 'node:assert/strict'
import { beforeEach, test } from 'node:test'
import { createPhoneBackend } from '../phone/backend.ts'
import { oneAtATime } from '../screens/sort/oneAtATime.ts'
import { searchInstead } from '../screens/sort/useMoveYear.ts'
import { installBackend } from '../shared/backend.ts'
import type { TrackInfo } from '../shared/tracks.ts'
import { currentConflict } from './conflict.ts'
import { ConflictDialog } from './ConflictDialog.ts'
import { addFiles, currentSending, downloadTrack, rateLibraryTrack, reread, showsLibrary, subscribeSending, trashFromSort, undoFromPhone } from './libraryActions.ts'
import type { LibraryContext } from './libraryContext.ts'
import { configurePhone } from './phone.ts'

const commands: { command: string; args: unknown }[] = []
let answers: Record<string, () => unknown> = {}

beforeEach(() => {
  commands.length = 0
  answers = {}
  installBackend({
    onMac: false,
    call: async <T>(command: string, args?: Record<string, unknown>) => {
      commands.push({ command, args })
      return (await answers[command]?.()) as T
    },
    fileUrl: (path) => path,
    openLink: async () => {},
    pickAudio: async () => null,
    pickFolder: async () => null,
    onEvent: async () => () => {},
  })
})

const track = (name: string): TrackInfo => ({ path: `/electronic/00 New/${name}`, file_name: name, extension: 'mp3', size_bytes: 1, created_epoch: 0, modified_epoch: 0, rating: 3, tags: [] })

/** An open library that shows these incoming tracks with one of them selected. */
function open(names: string[], selected: number) {
  const tracks = names.map(track)
  const seen = { selected, tracks, genres: [] as string[], canUndo: false, lists: [] as string[], status: '' }
  const list = (name: string) => async () => void seen.lists.push(name)
  const ctx = {
    libraryId: 'electronic',
    root: '/electronic',
    listViewRef: { current: { root: '/electronic', search: '', sortMode: 'name' } },
    shownTracksRef: { current: tracks },
    data: {
      selectedIndex: selected,
      setSelectedIndex: (index: number) => (seen.selected = index),
      setTracks: (next: TrackInfo[]) => (seen.tracks = next),
      setGenres: (next: string[]) => (seen.genres = next),
      setCanUndo: (next: boolean) => (seen.canUndo = next),
      loadLibrary: list('library'),
      loadUnrated: list('unrated'),
      loadDuplicates: list('duplicates'),
      loadSets: list('sets'),
      ratingBusyRef: { current: false },
    },
    showToast: () => {},
    setStatus: (message: string) => (seen.status = message),
  } as unknown as LibraryContext
  showsLibrary(ctx)
  return { ctx, seen }
}

const scan = (names: string[], can_undo = false) => () => ({ tracks: names.map(track), genres: ['Techno'], can_undo })

void test('returning to the page reads the lists again and keeps the shown track', async () => {
  const { seen } = open(['a.mp3', 'b.mp3', 'c.mp3'], 1)
  answers.scan_library = scan(['0.mp3', 'a.mp3', 'b.mp3'], true)

  await reread()

  assert.equal(seen.tracks[seen.selected]?.file_name, 'b.mp3')
  assert.deepEqual([seen.genres, seen.canUndo, seen.lists], [['Techno'], true, ['library', 'sets', 'unrated', 'duplicates']])
})

void test('after the shown track has left the next one is shown, and only the incoming list is read after a change', async () => {
  const { seen } = open(['a.mp3', 'b.mp3', 'c.mp3'], 1)
  answers.scan_library = scan(['a.mp3', 'c.mp3'])

  await reread(false)

  assert.equal(seen.tracks[seen.selected]?.file_name, 'c.mp3')
  assert.deepEqual(seen.lists, [])
})

void test('the answer of an older read is dropped', async () => {
  const { seen } = open(['a.mp3'], 0)
  let first = () => {}
  answers.scan_library = () => new Promise((resolve) => (first = () => resolve(scan(['old.mp3'])())))
  const older = reread(false)
  answers.scan_library = scan(['new.mp3'])
  await reread(false)
  first()
  await older

  assert.deepEqual(seen.tracks.map((entry) => entry.file_name), ['new.mp3'])
})

void test('a read overtaken by another one still has the lists read and the wanted track shown', async () => {
  const { seen } = open(['b.mp3'], 0)
  let first = () => {}
  answers.scan_library = () => new Promise((resolve) => (first = () => resolve(scan(['a.mp3', 'b.mp3'])())))
  const older = reread(true, '/electronic/00 New/a.mp3')
  answers.scan_library = scan(['a.mp3', 'b.mp3'])
  await reread(false)
  first()
  await older

  assert.equal(seen.tracks[seen.selected]?.file_name, 'a.mp3')
  assert.deepEqual(seen.lists, ['library', 'sets', 'unrated', 'duplicates'])
})

void test('undo on the phone asks the Mac and shows the track that came back', async () => {
  const { ctx, seen } = open(['b.mp3'], 0)
  answers.undo = () => ({ path: '/electronic/00 New/a.mp3' })
  answers.scan_library = scan(['a.mp3', 'b.mp3'])

  await undoFromPhone(ctx)

  assert.deepEqual(commands[0], { command: 'undo', args: { library: 'electronic' } })
  assert.equal(seen.tracks[seen.selected]?.file_name, 'a.mp3')
  assert.equal(seen.status, 'Undo: a.mp3 restored')
})

void test('a failed undo on the phone says why, and undo can be tried again', async () => {
  const { ctx, seen } = open(['b.mp3'], 0)
  answers.undo = () => {
    throw 'Original path already exists. Undo aborted.'
  }
  await undoFromPhone(ctx)
  await undoFromPhone(ctx)

  assert.equal(seen.status, 'Original path already exists. Undo aborted.')
  assert.equal(commands.length, 2)
  assert.equal(currentConflict(), null)
})

void test('a phone never turns phone access on or off', async () => {
  await configurePhone()
  assert.deepEqual(commands, [])
})

void test('the name conflict dialog offers no Overwrite on the phone', () => {
  const dialog = ConflictDialog({ fileName: 'a.mp3', onAnswer: () => {} }) as unknown as { props: { children: { props: { children: unknown } }[] } }
  const buttons = (dialog.props.children.at(-1)!.props.children as { props?: { children: string } }[]).flatMap((button) => (button.props ? [button.props.children] : []))
  assert.deepEqual(buttons, ['Keep both', 'Cancel'])
})

void test('a failed Trash on Sort pauses the track and leaves its player loaded', async () => {
  const { ctx, seen } = open(['a.mp3'], 0)
  answers.trash_track = () => {
    throw 'Connect its disk.'
  }
  const done: string[] = []
  const player = { hold: () => done.push('hold'), unload: () => done.push('unload') }

  await trashFromSort(ctx, track('a.mp3'), player)

  assert.deepEqual(done, ['hold'])
  assert.equal(seen.status, 'Trash failed: Connect its disk.')
})

void test('while an action on Sort runs, the buttons are locked and a second one does nothing', async () => {
  const shown: boolean[] = []
  const run = oneAtATime((busy) => shown.push(busy))
  let finish = () => {}
  const first = run(() => new Promise<void>((resolve) => (finish = resolve)))
  let second = false
  assert.equal(await run(async () => void (second = true)), false)
  assert.deepEqual([shown, second], [[true], false])
  finish()
  assert.equal(await first, true)
  await assert.rejects(run(() => Promise.reject(new Error('no'))))
  assert.deepEqual(shown, [true, false, true, false])
})

void test('a phone is offered the Google search to tap, the Mac opens it', async () => {
  const done: string[] = []
  const say = (message: string) => done.push(message)
  await searchInstead('https://google.test', 'Nothing found.', (url) => done.push(url), say)
  assert.deepEqual(done, ['https://google.test', 'Nothing found. Tap Search Google.'])

  done.length = 0
  installBackend({ onMac: true, openLink: async (url: string) => void done.push(`opened ${url}`) } as never)
  await searchInstead('https://google.test', 'Nothing found.', () => done.push('offered'), say)
  assert.deepEqual(done, ['opened https://google.test', 'Nothing found. Opened Google search.'])
})

void test('rating a track that is gone on the phone says so and asks for the list to be read again', async () => {
  const { ctx } = open([], 0)
  const phone = createPhoneBackend(async () => new Response('Source file no longer exists.', { status: 422 }))
  installBackend(phone.backend)
  let rereads = 0
  await phone.backend.onEvent('phone-reread', () => rereads++)
  const toasts: string[] = []
  ctx.showToast = (message) => toasts.push(message)
  ctx.data.library = [{ location: 'Techno/2021', track: { ...track('a.mp3'), path: '/electronic/Techno/2021/a.mp3' } }]

  await rateLibraryTrack(ctx, '/electronic/Techno/2021/a.mp3', 5)

  assert.deepEqual([toasts, rereads], [['Source file no longer exists.'], 1])
})

/** An open library whose list, toasts and Sort selection can be read back. */
function openForAdding() {
  const { ctx, seen } = open(['b.mp3'], 0)
  const toasts: string[] = []
  ctx.showToast = (message) => toasts.push(message)
  ctx.mountedRef = { current: true }
  ctx.data.setTracks = (update) => {
    seen.tracks = typeof update === 'function' ? update(seen.tracks) : update
  }
  ctx.data.setSelectedIndex = () => {}
  return { ctx, seen, toasts }
}

void test('files go to the Mac one after the other with their progress, and one that fails is named', async () => {
  const { ctx, seen, toasts } = openForAdding()
  const files = ['a.mp3', 'x.zip', 'c.mp3'].map((name) => ({ name, size: 1 }) as File)
  const log: string[] = []
  const stop = subscribeSending(() => {
    const now = currentSending()
    log.push(now ? `${now.number} of ${now.total} ${now.name} ${now.part}` : 'done')
  })
  installBackend({
    onMac: false,
    call: async () => assert.fail('a phone has no paths to add'),
    pickAudio: async () => files,
    upload: async (root: string, file: File, progress: (part: number) => void) => {
      log.push(`send ${root} ${file.name}`)
      progress(1)
      if (file.name === 'x.zip') throw 'not an audio file'
      return track(file.name)
    },
  } as never)

  await addFiles(ctx, '00 New')
  stop()

  assert.deepEqual(log, [
    '1 of 3 a.mp3 0', 'send /electronic a.mp3', '1 of 3 a.mp3 1',
    '2 of 3 x.zip 0', 'send /electronic x.zip', '2 of 3 x.zip 1',
    '3 of 3 c.mp3 0', 'send /electronic c.mp3', '3 of 3 c.mp3 1',
    'done',
  ])
  assert.deepEqual(seen.tracks.map((entry) => entry.file_name), ['b.mp3', 'a.mp3', 'c.mp3'])
  assert.deepEqual(toasts, ['Added 2 files to 00 New, 1 failed: x.zip: not an audio file'])
})

void test('an undo on the phone that worked but whose reading failed says both, so it is not tapped again', async () => {
  const { ctx, seen } = open(['b.mp3'], 0)
  answers.undo = () => ({ path: '/electronic/00 New/a.mp3' })
  answers.scan_library = () => {
    throw 'The connection was lost. Check the list before you try again.'
  }

  await undoFromPhone(ctx)

  assert.equal(seen.status, 'Undo: a.mp3 restored, but reading the lists failed: The connection was lost. Check the list before you try again.')
})
