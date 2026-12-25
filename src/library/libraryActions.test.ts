import assert from 'node:assert/strict'
import { test } from 'node:test'
import { filterTracks, type DuplicateCopy, type TrackInfo, type UndoEntry } from '../shared/tracks.ts'
import { invoke } from '@tauri-apps/api/core'
import { libraryFolders } from '../screens/music/match.ts'
import { createGenre, readWithPhoneChanges, addFiles, currentDownload, downloadTrack, showsLibrary, showPhoneChange, showPhoneDrafts, subscribeDownload, deleteIncomingTrack, deleteLibraryTrack, moveIncomingTrack, moveToOtherLibrary, rateIncomingTrack, rateUnrated, undoLast, exportDb, exportXml, isExporting, subscribeExport, keepDuplicate, moveBackToSorting, rateLibraryTrack, addSets, currentSetAdd, subscribeSetAdd, saveSet, currentSetSave, subscribeSetSave } from './libraryActions.ts'
import type { LibraryContext, UndoStack } from './libraryContext.ts'
import { currentConflict, subscribeConflict } from './conflict.ts'
import { getPlayer } from './player.ts'
import { POSITIONS_KEY, readPositions } from './sets.ts'
import { ConflictDialog } from './ConflictDialog.ts'
import type { ReactElement } from 'react'
import type { LibraryTrack } from '../screens/LibraryPage'
import { installBackend } from '../shared/backend.ts'
import { tauriBackend } from '../shared/tauriBackend.ts'

installBackend(tauriBackend)

/** Answers `invoke` in place of the Tauri backend. */
function mockInvoke(handler: (command: string, args: { request: unknown }) => unknown) {
  Object.assign(globalThis, {
    window: { __TAURI_INTERNALS__: { invoke: async (command: string, args: { request: unknown }) => handler(command, args), convertFileSrc: (path: string) => `asset:${path}` } },
  })
}

function context(stack: UndoEntry[]) {
  const status: string[] = []
  const ctx = {
    libraryId: 'electronic',
    root: '/m',
    undoStack: stack,
    pushUndo: (step: UndoEntry) => ctx.setUndoStack((current) => [step, ...current]),
    setUndoStack: (update: (current: UndoEntry[]) => UndoEntry[]) => {
      ctx.undoStack = update(ctx.undoStack)
    },
    data: { refresh: async () => {}, ratingBusyRef: { current: false }, recheckLibrary: () => {} },
    appendAction: () => {},
    showToast: () => {},
    setStatus: (message: string) => status.push(message),
    mountedRef: { current: true },
  }
  return { ctx: ctx as unknown as LibraryContext & UndoStack, status }
}

const entry = (name: string): UndoEntry => ({ from_path: `/m/Pop/${name}`, to_path: `/m/00 New/${name}` })

void test('a step whose file is gone is dropped, so the next undo reaches the one below', async () => {
  const [gone, below] = [entry('gone.mp3'), entry('below.mp3')]
  const { ctx, status } = context([gone, below])
  const asked: unknown[] = []
  mockInvoke((_, { request }) => {
    asked.push(request)
    return request !== gone
  })

  await undoLast(ctx)
  assert.deepEqual(ctx.undoStack, [below])
  assert.match(status.at(-1) ?? '', /gone\.mp3 is no longer where it was moved to/)

  await undoLast(ctx)
  assert.deepEqual(asked, [gone, below])
  assert.deepEqual(ctx.undoStack, [])
})

void test('a step that fails is kept', async () => {
  const step = entry('a.mp3')
  const { ctx, status } = context([step])
  mockInvoke(() => {
    throw 'Connect its disk.'
  })

  await undoLast(ctx)
  assert.deepEqual(ctx.undoStack, [step])
  assert.equal(status.at(-1), 'Connect its disk.')
})

void test('undo pressed again while a step is still moving does not move it twice', async () => {
  const { ctx } = context([entry('a.mp3'), entry('b.mp3')])
  let calls = 0
  mockInvoke(() => {
    calls += 1
    return true
  })

  await Promise.all([undoLast(ctx), undoLast(ctx)])
  assert.equal(calls, 1)
})

/** An Electronic library with two incoming tracks; Commercial's folder was chosen by the user. */
function sortContext() {
  Object.defineProperty(globalThis, 'localStorage', {
    configurable: true,
    value: { getItem: (key: string) => (key === 'libraryRoot.commercial' ? '/c' : null) },
  })
  const track = (name: string) => ({ path: `/m/00 New/${name}`, file_name: name }) as TrackInfo
  const { ctx, status } = context([])
  const toasts: string[] = []
  let tracks = [track('x.mp3'), track('y.mp3')]
  const log: string[] = []
  const appToasts: string[] = []
  ctx.mountedRef = { current: true }
  ctx.onToast = (message) => appToasts.push(message)
  ctx.data.genres = ['Pop']
  ctx.data.setSelectedIndex = () => {}
  ctx.shownTracksRef = { current: [track('x.mp3'), track('y.mp3')] }
  ctx.data.setLibrary = () => {}
  ctx.data.loadLibrary = ctx.data.loadUnrated = async () => {}
  ctx.data.loadDuplicates = async () => []
  ctx.data.setTracks = (update) => {
    tracks = typeof update === 'function' ? update(tracks) : update
  }
  ctx.showToast = (message) => toasts.push(message)
  ctx.appendAction = ({ label }) => log.push(label)
  return { ctx, status, toasts, appToasts, log, track: track('x.mp3'), other: track('y.mp3'), listed: () => tracks.map((listedTrack) => listedTrack.file_name) }
}

void test('a track moved to the other library leaves the list, is named as it arrived and can be undone', async () => {
  const { ctx, status, toasts, log, track, listed } = sortContext()
  const asked: unknown[] = []
  mockInvoke((command, args) => {
    asked.push([command, args])
    return { status: 'moved', moved_to: '/c/00 New/x (1).mp3' }
  })

  await moveToOtherLibrary(ctx, track)

  assert.deepEqual(asked, [['move_to_other_library', { library: 'electronic', root: '/m', otherRoot: '/c', path: '/m/00 New/x.mp3' }]])
  assert.deepEqual(listed(), ['y.mp3'])
  assert.deepEqual(ctx.undoStack, [{ from_path: '/c/00 New/x (1).mp3', to_path: '/m/00 New/x.mp3' }])
  assert.deepEqual(log, ['Moved to Commercial'])
  assert.equal(toasts.at(-1), 'Moved to Commercial: x (1).mp3')
  assert.equal(status.at(-1), 'Moved to Commercial: x (1).mp3')
})

void test('a failed move to the other library says why and changes neither the list nor undo', async () => {
  const { ctx, status, toasts, log, track, listed } = sortContext()
  mockInvoke(() => {
    throw 'No space left on device'
  })

  await moveToOtherLibrary(ctx, track)

  assert.deepEqual(listed(), ['x.mp3', 'y.mp3'])
  assert.deepEqual(ctx.undoStack, [])
  assert.deepEqual(log, [])
  assert.equal(toasts.at(-1), 'Moving to Commercial failed: No space left on device')
  assert.equal(status.at(-1), toasts.at(-1))
})

void test('a second click while a track is moving to the other library is ignored', async () => {
  const { ctx, track } = sortContext()
  let calls = 0
  mockInvoke(() => {
    calls += 1
    return { status: 'moved', moved_to: '/c/00 New/x.mp3' }
  })

  await Promise.all([moveToOtherLibrary(ctx, track), moveToOtherLibrary(ctx, track)])
  assert.equal(calls, 1)
  await moveToOtherLibrary(ctx, track)
  assert.equal(calls, 2)
})

/** Holds the move to the other library until it is finished or failed; answers everything else at once. */
function holdMove() {
  const commands: string[] = []
  const held = { finish: () => {}, fail: (_reason: string) => {} }
  mockInvoke((command) => {
    commands.push(command)
    if (command === 'move_to_other_library') {
      return new Promise((resolve, reject) => {
        held.finish = () => resolve({ status: 'moved', moved_to: '/c/00 New/x.mp3' })
        held.fail = reject
      })
    }
    return { status: 'moved', moved_to: '/m/trash/y.mp3' }
  })
  return { commands, held }
}

async function sortDeleteAndRate(ctx: LibraryContext, track: TrackInfo) {
  await moveIncomingTrack(ctx, track, 'Pop', '')
  await deleteIncomingTrack(ctx, track)
  await deleteLibraryTrack(ctx, track.path)
  await rateIncomingTrack(ctx, track.path, 3)
}

const SORT_DELETE_AND_RATE = ['sort_track', 'trash_track', 'trash_track', 'set_track_rating']

void test('a track that is moving to the other library cannot be sorted, deleted or rated until the move ends', async () => {
  for (const end of ['finish', 'fail'] as const) {
    const { ctx, status, track } = sortContext()
    const { commands, held } = holdMove()
    const running = moveToOtherLibrary(ctx, track)
    assert.equal(status.at(-1), 'Moving to Commercial: x.mp3')

    // A new context, as after switching to the other library and back.
    const again = sortContext()
    await sortDeleteAndRate(again.ctx, track)
    assert.deepEqual(commands, ['move_to_other_library'])
    assert.deepEqual(again.status, Array(4).fill('Still moving x.mp3 to Commercial'))
    assert.deepEqual(again.listed(), ['x.mp3', 'y.mp3'])

    held[end]('No space left on device')
    await running
    commands.length = 0
    await sortDeleteAndRate(again.ctx, track)
    assert.deepEqual(commands, SORT_DELETE_AND_RATE)
  }
})

void test('while a move runs other tracks stay usable, and moving another one across says so', async () => {
  const { ctx, toasts, track, other } = sortContext()
  const { commands, held } = holdMove()
  const running = moveToOtherLibrary(ctx, track)

  await moveToOtherLibrary(ctx, other)
  assert.equal(toasts.at(-1), 'Still moving x.mp3 to Commercial')
  await sortDeleteAndRate(ctx, other)
  assert.deepEqual(commands, ['move_to_other_library', ...SORT_DELETE_AND_RATE])

  held.finish()
  await running
})

void test('a move that fails after a library switch is still reported, with the file name', async () => {
  const { ctx, toasts, appToasts, track } = sortContext()
  const { held } = holdMove()
  const running = moveToOtherLibrary(ctx, track)
  ctx.mountedRef.current = false
  held.fail('No space left on device')
  await running

  assert.deepEqual(appToasts, ['Moving x.mp3 to Commercial failed: No space left on device'])
  assert.deepEqual(toasts, [])
})

void test('a move that succeeds after a library switch says nothing across the app', async () => {
  const { ctx, appToasts, track } = sortContext()
  const { held } = holdMove()
  const running = moveToOtherLibrary(ctx, track)
  ctx.mountedRef.current = false
  held.finish()
  await running

  assert.deepEqual(appToasts, [])
})

void test('the track selected when a move ends stays selected, under the search and order of that moment', async () => {
  // Newest first, so the order differs from the one by name.
  const all = ['a', 'b', 'c', 'd'].map((name, age) => ({ path: `/m/00 New/${name}.mp3`, file_name: `${name}.mp3`, created_epoch: age }) as TrackInfo)
  const [a, b, c, d] = all as [TrackInfo, TrackInfo, TrackInfo, TrackInfo]
  const cases: [TrackInfo, TrackInfo, TrackInfo][] = [
    [d, b, b], // the moved track is listed before the selected one
    [a, c, c], // and after it
    [c, c, b], // it is the selected one: the next follows
  ]
  for (const [moving, selected, expected] of cases) {
    const { ctx } = sortContext()
    const { held } = holdMove()
    let tracks = [...all]
    let index = 0
    ctx.data.setTracks = (update) => {
      tracks = typeof update === 'function' ? update(tracks) : update
    }
    ctx.data.setSelectedIndex = (update) => {
      index = typeof update === 'function' ? update(index) : update
    }
    ctx.shownTracksRef.current = filterTracks(tracks, '', 'name')
    const running = moveToOtherLibrary(ctx, moving)
    // Meanwhile the user changes the order and selects a track.
    ctx.shownTracksRef.current = filterTracks(tracks, '', 'created')
    index = ctx.shownTracksRef.current.indexOf(selected)
    held.finish()
    await running

    assert.equal(filterTracks(tracks, '', 'created')[index], expected, `moving ${moving.file_name}`)
  }
})

/** Two unrated House tracks, the first one shown. */
function unratedContext() {
  const copy = (name: string) => ({ genre: 'House', year: '2019', track: { path: `/m/House/2019/${name}`, file_name: name } }) as DuplicateCopy
  const { ctx, status } = context([])
  let unrated: DuplicateCopy[] | null = [copy('x.mp3'), copy('y.mp3')]
  const refreshes: string[] = []
  Object.assign(ctx.data, {
    unratedCopy: copy('x.mp3'),
    unratedPos: 0,
    unrated: [copy('x.mp3'), copy('y.mp3')],
    setLibrary: () => {},
    ratingBusyRef: { current: false },
    setUnrated: (update: (current: DuplicateCopy[] | null) => DuplicateCopy[] | null) => {
      unrated = update(unrated)
    },
    setUnratedIndex: () => {},
    recheckUnrated: () => {},
    refresh: async () => void refreshes.push('refresh'),
  })
  return { ctx, status, refreshes, listed: () => unrated?.map((unratedCopy) => unratedCopy.track.file_name) }
}

void test('an unrated track moved back to sorting leaves the list, is named as it arrived and can be undone', async () => {
  const { ctx, status, refreshes, listed } = unratedContext()
  const asked: unknown[] = []
  mockInvoke((command, args) => {
    asked.push([command, args])
    return command === 'undo_move' ? true : { status: 'moved', moved_to: '/m/00 New/x (1).mp3' }
  })

  await moveBackToSorting(ctx, '/m/House/2019/x.mp3')

  const step = { from_path: '/m/00 New/x (1).mp3', to_path: '/m/House/2019/x.mp3' }
  assert.deepEqual(asked, [['move_to_incoming', { root: '/m', path: '/m/House/2019/x.mp3' }]])
  assert.deepEqual(listed(), ['y.mp3'])
  assert.deepEqual(ctx.undoStack, [step])
  assert.equal(status.at(-1), 'Back to sorting: x (1).mp3')
  assert.equal(refreshes.length, 1)

  await undoLast(ctx)
  assert.deepEqual(asked.at(-1), ['undo_move', { request: step }])
  assert.deepEqual(ctx.undoStack, [])
  assert.equal(refreshes.length, 2)
})

void test('a second click or a rating while a track moves back to sorting does nothing', async () => {
  const { ctx } = unratedContext()
  const commands: string[] = []
  mockInvoke((command) => {
    commands.push(command)
    return { status: 'moved', moved_to: '/m/00 New/x.mp3' }
  })

  await Promise.all([moveBackToSorting(ctx, '/m/House/2019/x.mp3'), moveBackToSorting(ctx, '/m/House/2019/x.mp3'), rateUnrated(ctx, 3)])
  assert.deepEqual(commands, ['move_to_incoming'])
  assert.equal(ctx.data.ratingBusyRef.current, false)
})

void test('a failed move back to sorting says why and changes neither the list nor undo', async () => {
  const { ctx, status, refreshes, listed } = unratedContext()
  mockInvoke(() => {
    throw 'Source file no longer exists.'
  })

  await moveBackToSorting(ctx, '/m/House/2019/x.mp3')

  assert.deepEqual(listed(), ['x.mp3', 'y.mp3'])
  assert.deepEqual(ctx.undoStack, [])
  assert.deepEqual(refreshes, [])
  assert.equal(status.at(-1), 'Moving back to sorting failed: Source file no longer exists.')
  assert.equal(ctx.data.ratingBusyRef.current, false)
})

void test('a failed refresh after moving back to sorting is not reported as a failed move', async () => {
  const { ctx, status } = unratedContext()
  ctx.data.refresh = async () => {
    throw 'Permission denied'
  }
  mockInvoke(() => ({ status: 'moved', moved_to: '/m/00 New/x.mp3' }))

  await moveBackToSorting(ctx, '/m/House/2019/x.mp3')

  assert.equal(ctx.undoStack.length, 1)
  assert.deepEqual(status, ['Back to sorting: x.mp3', 'Reading the library failed: Permission denied'])
})

/** The Sort list of `sortContext` with `y.mp3` selected, and a dialog and backend that answer as given. */
function addContext(picked: string[] | null, result: unknown) {
  const base = sortContext()
  const { ctx } = base
  let selected = 1
  let reloads = 0
  ctx.data.setSelectedIndex = (update) => {
    selected = typeof update === 'function' ? update(selected) : update
  }
  ctx.data.loadLibrary = async () => {
    reloads += 1
  }
  ctx.listViewRef = { current: { root: '/m', search: '', sortMode: 'name' } }
  const asked: unknown[] = []
  mockInvoke((command, args) => {
    if (command === 'plugin:dialog|open') return picked
    asked.push([command, args])
    if (typeof result === 'function') return (result as () => unknown)()
    return result
  })
  return { ...base, asked, selected: () => selected, reloads: () => reloads }
}

const arrived = (file_name: string, fields: Partial<TrackInfo> = {}) => ({ path: `/m/00 New/${file_name}`, file_name, ...fields }) as TrackInfo
const added = (names: string[], present: string[] = [], failed: string[] = []) => ({ added: names.map((name) => arrived(name)), present, failed })

void test('added files are listed with the selection kept, and the app says how many', async () => {
  const { ctx, status, toasts, asked, listed, selected, reloads } = addContext(['/d/a.mp3', '/d/b.mp3'], added(['a.mp3', 'b.mp3']))

  await addFiles(ctx, '00 New')

  assert.deepEqual(asked, [['add_files', { root: '/m', paths: ['/d/a.mp3', '/d/b.mp3'] }]])
  assert.deepEqual(listed(), ['x.mp3', 'y.mp3', 'a.mp3', 'b.mp3'])
  // Shown as a, b, x, y: y.mp3 moved from the second to the fourth place.
  assert.equal(selected(), 3)
  assert.equal(reloads(), 1)
  assert.equal(status.at(-1), 'Added 2 files to 00 New')
  assert.equal(toasts.at(-1), status.at(-1))
})

void test('a canceled dialog changes nothing', async () => {
  const { ctx, status, toasts, asked, listed } = addContext(null, added([]))
  await addFiles(ctx, '00 New')
  assert.deepEqual([asked, status, toasts], [[], [], []])
  assert.deepEqual(listed(), ['x.mp3', 'y.mp3'])
})

void test('failures are counted and named, and files already in the library are said', async () => {
  const messages = [
    [added(['a.mp3', 'b.mp3'], [], ['x.mp3: not an audio file']), 'Added 2 files to 00 New, 1 failed: x.mp3: not an audio file'],
    [added(['a.mp3'], [], ['b.mp3: full', 'c.mp3: full']), 'Added 1 file to 00 New, 2 failed: b.mp3: full; c.mp3: full'],
    [added([], ['x.mp3']), 'x.mp3 is already in this library.'],
    [added(['a.mp3'], ['x.mp3', 'y.mp3']), 'Added 1 file to 00 New. x.mp3 is already in this library. y.mp3 is already in this library.'],
  ] as const
  for (const [result, message] of messages) {
    const { ctx, status } = addContext(['/d/a.mp3'], result)
    await addFiles(ctx, '00 New')
    assert.equal(status.at(-1), message)
  }
})

void test('a refused add says why and leaves the list', async () => {
  const { ctx, status, listed } = addContext(['/d/a.mp3'], () => {
    throw '/m was not found. Connect its disk.'
  })
  await addFiles(ctx, '00 New')
  assert.equal(status.at(-1), 'Adding files failed: /m was not found. Connect its disk.')
  assert.deepEqual(listed(), ['x.mp3', 'y.mp3'])
})

void test('after a library switch only the app says what was added, and no list changes', async () => {
  const setup = addContext(['/d/a.mp3'], () => {
    setup.ctx.mountedRef.current = false
    return added(['a.mp3'])
  })
  const { ctx, status, toasts, appToasts, listed, selected, reloads } = setup
  await addFiles(ctx, '00 New')
  assert.deepEqual(appToasts, ['Electronic: Added 1 file to 00 New'])
  assert.deepEqual([status, toasts], [[], []])
  assert.deepEqual(listed(), ['x.mp3', 'y.mp3'])
  assert.deepEqual([selected(), reloads()], [1, 0])
})

void test('files added to a folder that is no longer the open one are not listed', async () => {
  const { ctx, listed } = addContext(['/d/a.mp3'], added(['a.mp3']))
  ctx.listViewRef.current.root = '/other'
  await addFiles(ctx, '00 New')
  assert.deepEqual(listed(), ['x.mp3', 'y.mp3'])
})

void test('an added track with matching tags is marked without loading the playlist again', async () => {
  const { ctx } = addContext(['/d/a.mp3'], { added: [arrived('a.mp3', { artist: 'Oxia', title: 'Domino' })], present: [], failed: [] })
  let incoming: TrackInfo[] = []
  ctx.data.setTracks = (update) => {
    incoming = typeof update === 'function' ? update(incoming) : update
  }
  await addFiles(ctx, '00 New')
  assert.equal(libraryFolders([], incoming, '00 New')({ artists: 'Oxia', title: 'Domino' }), '00 New')
})

const portal = { artists: 'Charlotte de Witte,\u00a0Avalon', title: 'The Portal' }

void test('a download lists the file with the selection kept and says where it is', async () => {
  const { ctx, status, toasts, asked, ends, listed, selected } = downloadContext()
  const seen: unknown[] = []
  const unsubscribe = subscribeDownload(() => seen.push(currentDownload()))

  const download = downloadTrack(ctx, portal, video, '00 New')
  assert.deepEqual(currentDownload(), portal)
  ends[0]!.done(arrived('Charlotte de Witte, Avalon - The Portal.mp3'))
  await download
  unsubscribe()

  assert.deepEqual(listed(), ['x.mp3', 'y.mp3', 'Charlotte de Witte, Avalon - The Portal.mp3'])
  assert.equal(selected(), 2)
  assert.equal(status.at(-1), 'Added to 00 New: Charlotte de Witte, Avalon - The Portal.mp3')
  assert.equal(toasts.at(-1), status.at(-1))
  assert.deepEqual(seen, [portal, null])
})

void test('a second download is refused while one runs', async () => {
  const { ctx, asked, ends } = downloadContext()
  const first = downloadTrack(ctx, portal, video, '00 New')
  await downloadTrack(ctx, { artists: 'A', title: 'B' }, video, '00 New')
  assert.equal(asked.length, 1)
  assert.deepEqual(currentDownload(), portal)
  ends[0]!.done(arrived('a.mp3'))
  await first
  assert.equal(currentDownload(), null)
})

void test('after a library switch a failed or finished download is told by the app, and lists nothing', async () => {
  for (const [end, message] of [
    ['fail', 'Electronic: Download failed: offline'],
    ['done', 'Electronic: Added to 00 New: a.mp3'],
  ] as const) {
    const { ctx, status, appToasts, ends, listed } = downloadContext()
    const download = downloadTrack(ctx, portal, video, '00 New')
    ctx.mountedRef.current = false
    if (end === 'fail') ends[0]!.fail('Download failed: offline')
    else ends[0]!.done(arrived('a.mp3'))
    await download
    assert.deepEqual(appToasts, [message])
    assert.deepEqual(status, [])
    assert.deepEqual(listed(), ['x.mp3', 'y.mp3'])
  }
})

void test('after switching away and back the download shows up in the library it was started in', async () => {
  const started = downloadContext()
  const download = downloadTrack(started.ctx, portal, video, '00 New')
  started.ctx.mountedRef.current = false
  const back = sortContext()
  back.ctx.data.setSelectedIndex = () => {}
  back.ctx.listViewRef = { current: { root: '/m', search: '', sortMode: 'name' } }
  showsLibrary(back.ctx)
  started.ends[0]!.done(arrived('a.mp3'))
  await download
  showsLibrary(null)

  assert.deepEqual(back.listed(), ['x.mp3', 'y.mp3', 'a.mp3'])
  assert.deepEqual(started.listed(), ['x.mp3', 'y.mp3'])
  assert.deepEqual(started.appToasts, ['Electronic: Added to 00 New: a.mp3'])
})

/** One track in House and Techno; `found` is what the next duplicate check answers. */
function duplicateContext() {
  Object.assign(globalThis, { document: { querySelectorAll: () => [] } })
  const copy = (genre: string) => ({ genre, year: '2019', track: { path: `/m/${genre}/2019/x.mp3`, file_name: 'x.mp3', title: 'X' } }) as DuplicateCopy
  const [house, techno] = [copy('House'), copy('Techno')]
  const { ctx, status } = context([])
  const toasts: string[] = []
  ctx.showToast = (message) => toasts.push(message)
  ctx.data.loadUnrated = async () => {}
  // As in useLibraryData: a failed check says why and answers nothing.
  ctx.data.loadDuplicates = async () => {
    try {
      return await invoke<DuplicateCopy[][]>('find_duplicates')
    } catch (error) {
      ctx.setStatus(`Duplicate check failed: ${String(error)}`)
      return undefined
    }
  }
  // What the backend does with the next resolve: `refusal` changes nothing, `stopped` ends it part way.
  const backend = { refusal: '', stopped: '', listError: '' }
  const asked: unknown[] = []
  let lists = 0
  mockInvoke((command, args) => {
    if (command === 'find_duplicates') {
      lists += 1
      if (backend.listError) throw backend.listError
      return []
    }
    asked.push(args.request)
    if (backend.refusal) throw backend.refusal
    const { paths, keep } = args.request as { paths: string[]; keep: string }
    const moves = paths.filter((path) => path !== keep).map((path) => ({ from_path: `/m/trash${path}`, to_path: path }))
    return { moves, error: backend.stopped || null }
  })
  return { ctx, status, toasts, asked, backend, lists: () => lists, house, techno, group: [house, techno] }
}

void test('a second click on the other copy while resolving asks for nothing', async () => {
  const { ctx, asked, house, techno, group } = duplicateContext()

  await Promise.all([keepDuplicate(ctx, group, house), keepDuplicate(ctx, group, techno)])

  assert.deepEqual(asked, [{ library: 'electronic', root: '/m', paths: [house.track.path, techno.track.path], keep: house.track.path, target_genre: null }])
})

void test('keeping one copy makes one undo step per move and says how many were trashed', async () => {
  const { ctx, toasts, house, techno, group } = duplicateContext()
  const pop = { ...techno, genre: 'Pop', track: { ...techno.track, path: '/m/Pop/2019/x.mp3' } }

  await keepDuplicate(ctx, [...group, pop], house)

  assert.deepEqual(ctx.undoStack, [
    { from_path: `/m/trash${pop.track.path}`, to_path: pop.track.path },
    { from_path: `/m/trash${techno.track.path}`, to_path: techno.track.path },
  ])
  assert.match(toasts.at(-1) ?? '', /2 copies moved to trash/)
})

void test('a chosen genre is sent with the resolve', async () => {
  const { ctx, toasts, asked, house, group } = duplicateContext()

  await keepDuplicate(ctx, group, house, 'Disco')

  assert.equal((asked[0] as { target_genre: string }).target_genre, 'Disco')
  assert.match(toasts.at(-1) ?? '', /X moved to Disco\/2019/)
})

void test('a refused resolve says why, reads the list again and makes no undo step', async () => {
  for (const refusal of ['Duplicates have changed. Check the list and try again.', 'Duplicate check failed: Permission denied']) {
    const { ctx, status, toasts, backend, lists, house, group } = duplicateContext()
    backend.refusal = refusal

    await keepDuplicate(ctx, group, house)

    assert.equal(status.at(-1), refusal)
    assert.equal(toasts.at(-1), refusal)
    assert.equal(lists(), 1)
    assert.deepEqual(ctx.undoStack, [])
  }
})

void test('a failed check after resolving is not overwritten by the result', async () => {
  const { ctx, status, toasts, backend, house, group } = duplicateContext()
  backend.listError = 'Permission denied'

  await keepDuplicate(ctx, group, house)

  assert.equal(status.at(-1), 'Duplicate check failed: Permission denied')
  assert.equal(toasts.at(-1), 'Resolved: X kept in House/2019, 1 copy moved to trash')
})

void test('a resolve that stopped part way can be undone, says why and allows another try', async () => {
  const { ctx, toasts, asked, backend, house, techno, group } = duplicateContext()
  backend.stopped = 'No space left on device'

  await keepDuplicate(ctx, group, house)

  assert.equal(toasts.at(-1), 'Resolving duplicate failed: No space left on device')
  assert.deepEqual(ctx.undoStack, [{ from_path: `/m/trash${techno.track.path}`, to_path: techno.track.path }])

  backend.stopped = ''
  await keepDuplicate(ctx, group, house)
  assert.equal(asked.length, 2)
})

void test('nothing is deleted or undone while a duplicate is being resolved, and both work again afterwards', async () => {
  for (const end of ['finish', 'fail'] as const) {
    const { ctx, status, toasts, house, group } = duplicateContext()
    ctx.data.loadDuplicates = async () => [group]
    ctx.data.loadLibrary = async () => {}
    ctx.data.setLibrary = ctx.data.setTracks = () => {}
    ctx.appendAction = () => {}
    ctx.undoStack = [entry('a.mp3')]
    const commands: string[] = []
    const held = { finish: () => {}, fail: (_reason: string) => {} }
    mockInvoke((command) => {
      commands.push(command)
      if (command === 'undo_move') return true
      if (command === 'trash_track') return { status: 'moved', moved_to: '/m/trash/x.mp3' }
      return new Promise((resolve, reject) => {
        held.finish = () => resolve({ moves: [], error: null })
        held.fail = reject
      })
    })
    const running = keepDuplicate(ctx, group, house)

    await deleteLibraryTrack(ctx, house.track.path)
    await undoLast(ctx)
    assert.deepEqual(commands, ['resolve_duplicate'])
    assert.deepEqual(status, Array(2).fill('Still resolving a duplicate. Try again in a moment.'))
    assert.deepEqual(toasts, status)
    assert.equal(ctx.undoStack.length, 1)

    held[end]('No space left on device')
    await running
    commands.splice(0, commands.length, 'resolved')
    await deleteLibraryTrack(ctx, house.track.path)
    await undoLast(ctx)
    assert.deepEqual(commands, ['resolved', 'trash_track', 'undo_move'])
  }
})

/** The toasts of both exports with the duplicate check in the given state. */
async function exportToasts(duplicatesCheck: 'running' | 'done' | 'failed', duplicates: DuplicateCopy[][]) {
  const { ctx } = context([])
  const toasts: string[] = []
  ctx.showToast = (message) => toasts.push(message)
  Object.assign(ctx.data, { duplicatesCheck, duplicates })
  mockInvoke(() => ({ refused: [] }))
  await exportXml(ctx)
  await exportDb(ctx)
  return toasts
}

void test('an export before duplicates were checked says so', async () => {
  const unchecked = "Duplicates haven't been checked, so the export may contain some. See Duplicates (⌘3)."
  for (const check of ['running', 'failed'] as const) assert.deepEqual(await exportToasts(check, []), [unchecked, unchecked])
})

void test('an export after a check points at the duplicates only if there are any', async () => {
  assert.deepEqual(await exportToasts('done', []), [])
  const found = '1 duplicate track were exported as is. Resolve them under Duplicates (⌘3).'
  assert.deepEqual(await exportToasts('done', [[]]), [found, found])
})

void test('a second export is not started while one runs', async () => {
  const { ctx } = context([])
  Object.assign(ctx.data, { duplicatesCheck: 'done', duplicates: [] })
  const asked: string[] = []
  let finish: (value: unknown) => void = () => {}
  mockInvoke((command) => {
    asked.push(command)
    return new Promise((resolve) => (finish = resolve))
  })
  const busy: boolean[] = []
  const unsubscribe = subscribeExport(() => busy.push(isExporting()))

  for (const [first, command] of [[exportDb, 'export_rekordbox_db'], [exportXml, 'export_rekordbox_xml']] as const) {
    asked.length = busy.length = 0
    const running = first(ctx)
    await exportXml(ctx)
    await exportDb(ctx)
    assert.deepEqual(asked, [command])
    assert.equal(isExporting(), true)
    finish({ refused: [] })
    await running
    assert.deepEqual(busy, [true, false])
  }
  unsubscribe()
})

void test('a failed export allows the next one', async () => {
  const { ctx, status } = context([])
  mockInvoke(() => {
    throw 'Close rekordbox first.'
  })

  await exportDb(ctx)

  assert.equal(status.at(-1), 'Close rekordbox first.')
  assert.equal(isExporting(), false)
})

/** A Library screen listing one track with `rating` stars. */
function libraryContext(rating: number) {
  const { ctx, status } = context([])
  let library = [{ location: 'House/2019', track: { path: '/m/House/2019/x.mp3', file_name: 'x.mp3', rating } }]
  const reads: string[] = []
  Object.defineProperty(ctx.data, 'library', { get: () => library })
  Object.assign(ctx.data, {
    ratingBusyRef: { current: false },
    setLibrary: (update: (current: typeof library) => typeof library) => {
      library = update(library)
    },
    loadLibrary: async () => void reads.push('library'),
    loadUnrated: async () => void reads.push('unrated'),
    loadDuplicates: async () => void reads.push('duplicates'),
  })
  return { ctx, status, reads, path: '/m/House/2019/x.mp3', paths: () => library.map((listed) => listed.track.path), stars: () => library[0]?.track.rating }
}

/** Records what is asked of the backend and lets it succeed. */
function recordInvoke() {
  const asked: unknown[] = []
  mockInvoke((command, args) => void asked.push([command, args.request]))
  return asked
}

void test('a rating changed on Library shows in its row, rereads the lists and undo writes the previous stars', async () => {
  const { ctx, status, reads, path, stars } = libraryContext(3)
  const asked = recordInvoke()

  await rateLibraryTrack(ctx, path, 5)

  assert.deepEqual(asked, [['set_track_rating', { path, stars: 5 }]])
  assert.equal(stars(), 5)
  assert.equal(status.at(-1), 'Rated x.mp3: 5 stars')
  assert.deepEqual(reads, ['library', 'unrated', 'duplicates'])
  assert.deepEqual(ctx.undoStack, [{ path, stars: 3 }])

  await undoLast(ctx)

  assert.deepEqual(asked.at(-1), ['set_track_rating', { path, stars: 3 }])
  assert.equal(stars(), 3)
  assert.equal(status.at(-1), 'Undo: rating of x.mp3 restored')
  assert.deepEqual(reads.slice(3), ['library', 'unrated', 'duplicates'])
  assert.deepEqual(ctx.undoStack, [])
})

void test('a rating cleared on Library empties the row and rereads the Unrated list', async () => {
  const { ctx, status, reads, path, stars } = libraryContext(3)
  recordInvoke()

  await rateLibraryTrack(ctx, path, 0)

  assert.equal(stars(), 0)
  assert.equal(status.at(-1), 'Cleared rating: x.mp3')
  assert.ok(reads.includes('unrated'))
})

void test('a rating that cannot be saved on Library says why and changes neither the row nor undo', async () => {
  const { ctx, status, path, stars } = libraryContext(3)
  mockInvoke(() => {
    throw 'File no longer exists.'
  })

  await rateLibraryTrack(ctx, path, 5)

  assert.equal(stars(), 3)
  assert.deepEqual(ctx.undoStack, [])
  assert.equal(status.at(-1), 'File no longer exists.')
  assert.equal(ctx.data.ratingBusyRef.current, false)
})

void test('a failed undo of a Library rating says why and keeps the step', async () => {
  const { ctx, status, path, stars } = libraryContext(3)
  recordInvoke()
  await rateLibraryTrack(ctx, path, 5)
  mockInvoke(() => {
    throw 'File no longer exists.'
  })

  await undoLast(ctx)

  assert.equal(stars(), 5)
  assert.deepEqual(ctx.undoStack, [{ path, stars: 3 }])
  assert.equal(status.at(-1), 'File no longer exists.')
})

void test('a second click on a Library star while a rating runs does nothing', async () => {
  const { ctx, path } = libraryContext(3)
  const asked = recordInvoke()

  await Promise.all([rateLibraryTrack(ctx, path, 5), rateLibraryTrack(ctx, path, 4)])

  assert.equal(asked.length, 1)
})

/** The Library screen's track, while Unrated shows the second of its two tracks. */
function backFromLibraryContext() {
  const library = libraryContext(4)
  const copy = (path: string) => ({ genre: 'House', year: '2019', track: { path } }) as DuplicateCopy
  let unrated = [copy('/m/House/2019/a.mp3'), copy('/m/House/2019/b.mp3')]
  let index = 1
  const refreshes: string[] = []
  Object.assign(library.ctx.data, {
    unrated,
    unratedPos: index,
    setUnrated: (update: (current: DuplicateCopy[]) => DuplicateCopy[]) => {
      unrated = update(unrated)
    },
    setUnratedIndex: (next: number) => {
      index = next
    },
    refresh: async () => void refreshes.push('refresh'),
  })
  return { ...library, refreshes, unrated: () => unrated.map((left) => left.track.path), index: () => index }
}

void test('a track moved back to sorting from Library leaves its list, is named as it arrived, keeps Unrated as it was and can be undone', async () => {
  const { ctx, status, path, paths, refreshes, unrated, index } = backFromLibraryContext()
  const asked: unknown[] = []
  mockInvoke((command, args) => {
    asked.push([command, args])
    return command === 'undo_move' ? true : { status: 'moved', moved_to: '/m/00 New/x (1).mp3' }
  })

  await moveBackToSorting(ctx, path)

  const step = { from_path: '/m/00 New/x (1).mp3', to_path: path }
  assert.deepEqual(asked, [['move_to_incoming', { root: '/m', path }]])
  assert.deepEqual(paths(), [])
  assert.deepEqual(unrated(), ['/m/House/2019/a.mp3', '/m/House/2019/b.mp3'])
  assert.equal(index(), 1)
  assert.equal(status.at(-1), 'Back to sorting: x (1).mp3')
  assert.deepEqual(ctx.undoStack, [step])
  assert.equal(refreshes.length, 1)

  await undoLast(ctx)
  assert.deepEqual(asked.at(-1), ['undo_move', { request: step }])
  assert.deepEqual(ctx.undoStack, [])
  assert.equal(refreshes.length, 2)
})

void test('the track shown on Unrated stays shown when one listed before it moves back to sorting from Library', async () => {
  const { ctx, unrated, index } = backFromLibraryContext()
  mockInvoke(() => ({ status: 'moved', moved_to: '/m/00 New/a.mp3' }))

  await moveBackToSorting(ctx, '/m/House/2019/a.mp3')

  assert.deepEqual(unrated(), ['/m/House/2019/b.mp3'])
  assert.equal(index(), 0)
})

void test('a failed move back to sorting from Library says why and changes neither the list nor undo', async () => {
  const { ctx, status, path, paths } = backFromLibraryContext()
  mockInvoke(() => {
    throw 'No incoming folder found. Expected 00 New or 00_NEW_IN.'
  })

  await moveBackToSorting(ctx, path)

  assert.deepEqual(paths(), [path])
  assert.deepEqual(ctx.undoStack, [])
  assert.equal(status.at(-1), 'Moving back to sorting failed: No incoming folder found. Expected 00 New or 00_NEW_IN.')
})

void test('a second click or a star while a Library track moves back to sorting does nothing', async () => {
  const { ctx, path } = backFromLibraryContext()
  const commands: string[] = []
  mockInvoke((command) => {
    commands.push(command)
    return { status: 'moved', moved_to: '/m/00 New/x.mp3' }
  })

  await Promise.all([moveBackToSorting(ctx, path), moveBackToSorting(ctx, path), rateLibraryTrack(ctx, path, 5)])
  assert.deepEqual(commands, ['move_to_incoming'])
})

void test('Back to sorting while a Library rating runs does nothing', async () => {
  const { ctx, path } = backFromLibraryContext()
  const asked = recordInvoke()

  await Promise.all([rateLibraryTrack(ctx, path, 5), moveBackToSorting(ctx, path)])
  assert.deepEqual(asked, [['set_track_rating', { path, stars: 5 }]])
})

const STEP = entry('below.mp3')

void test('undo during a move back to sorting does nothing and keeps its step', async () => {
  const { ctx, path } = backFromLibraryContext()
  ctx.undoStack = [STEP]
  const commands: string[] = []
  mockInvoke((command) => {
    commands.push(command)
    return { status: 'moved', moved_to: '/m/00 New/x.mp3' }
  })

  await Promise.all([moveBackToSorting(ctx, path), undoLast(ctx)])

  assert.deepEqual(commands, ['move_to_incoming'])
  assert.deepEqual(ctx.undoStack.at(-1), STEP)
})

void test('undo during a rating does nothing and keeps its step', async () => {
  const { ctx, path } = libraryContext(3)
  ctx.undoStack = [STEP]
  const asked = recordInvoke()

  await Promise.all([rateLibraryTrack(ctx, path, 5), undoLast(ctx)])

  assert.deepEqual(asked, [['set_track_rating', { path, stars: 5 }]])
  assert.deepEqual(ctx.undoStack, [{ path, stars: 3 }, STEP])
})

void test('a star or Back to sorting during an undo does nothing', async () => {
  const { ctx, path } = backFromLibraryContext()
  ctx.undoStack = [STEP]
  const commands: string[] = []
  mockInvoke((command) => {
    commands.push(command)
    return true
  })

  await Promise.all([undoLast(ctx), rateLibraryTrack(ctx, path, 5), moveBackToSorting(ctx, path)])

  assert.deepEqual(commands, ['undo_move'])
})

void test('a failed undo or one whose file is gone leaves rating and moving usable', async () => {
  for (const answer of [() => false, () => { throw 'Connect its disk.' }]) {
    const { ctx, path } = libraryContext(3)
    ctx.undoStack = [STEP]
    mockInvoke(answer)

    await undoLast(ctx)

    assert.equal(ctx.data.ratingBusyRef.current, false)
    const asked = recordInvoke()
    await rateLibraryTrack(ctx, path, 5)
    assert.equal(asked.length, 1)
  }
})

/** Unrated shows the track that Library lists without stars. */
function unratedOnLibraryContext() {
  const library = libraryContext(0)
  Object.assign(library.ctx.data, {
    unratedCopy: { genre: 'House', year: '2019', track: { path: library.path, file_name: 'x.mp3' } },
    unratedPos: 0,
    setUnrated: () => {},
    setUnratedIndex: () => {},
    recheckUnrated: () => {},
  })
  return library
}

void test('a rating given on Unrated shows on Library at once, so undo of a later rating there restores it', async () => {
  const { ctx, path, stars } = unratedOnLibraryContext()
  const asked = recordInvoke()

  await rateUnrated(ctx, 4)
  assert.equal(stars(), 4)
  await rateLibraryTrack(ctx, path, 5)
  await undoLast(ctx)

  assert.deepEqual(asked.at(-1), ['set_track_rating', { path, stars: 4 }])
})

void test('undoing an Unrated rating takes the stars off the Library row at once', async () => {
  const { ctx, path, stars } = libraryContext(4)
  const rated = { genre: 'House', year: '2019', track: { path, file_name: 'x.mp3' } } as DuplicateCopy
  ctx.undoStack = [{ rated, index: 0 }]
  Object.assign(ctx.data, { setUnrated: () => {}, setUnratedIndex: () => {}, recheckUnrated: () => {} })
  recordInvoke()

  await undoLast(ctx)

  assert.equal(stars(), 0)
})

void test('a track without stars rated on Library leaves Unrated to be read again and undo clears it', async () => {
  const { ctx, reads, path } = libraryContext(0)
  const asked = recordInvoke()

  await rateLibraryTrack(ctx, path, 4)

  assert.deepEqual(asked, [['set_track_rating', { path, stars: 4 }]])
  assert.ok(reads.includes('unrated'))
  assert.deepEqual(ctx.undoStack, [{ path, stars: 0 }])

  await undoLast(ctx)

  assert.deepEqual(asked.at(-1), ['set_track_rating', { path, stars: 0 }])
})

void test('Delete on Library during a move back to sorting does nothing', async () => {
  const { ctx, path } = backFromLibraryContext()
  const commands: string[] = []
  mockInvoke((command) => {
    commands.push(command)
    return { status: 'moved', moved_to: '/m/00 New/x.mp3' }
  })

  await Promise.all([moveBackToSorting(ctx, path), deleteLibraryTrack(ctx, path)])

  assert.deepEqual(commands, ['move_to_incoming'])
})

/** A Library track and a move whose undo is left waiting for the lists to reload. */
async function undoWaitingForRefresh() {
  const library = libraryContext(3)
  const reload = { finish: () => {} }
  library.ctx.data.refresh = () => new Promise<void>((resolve) => (reload.finish = resolve))
  library.ctx.undoStack = [STEP]
  mockInvoke(() => true)
  const undone = undoLast(library.ctx)
  await new Promise(setImmediate)
  return { ...library, reload, undone }
}

void test('a star clicked while the lists reload after an undo is saved', async () => {
  const { ctx, path, reload, undone } = await undoWaitingForRefresh()
  const asked = recordInvoke()

  await rateLibraryTrack(ctx, path, 5)
  reload.finish()
  await undone

  assert.deepEqual(asked, [['set_track_rating', { path, stars: 5 }]])
})

void test('a rating still running when the reload after an undo ends keeps others out', async () => {
  const { ctx, path, reload, undone } = await undoWaitingForRefresh()
  const save = { finish: () => {} }
  const commands: string[] = []
  mockInvoke((command) => {
    commands.push(command)
    if (command !== 'set_track_rating') return { moved_to: '/m/00 New/x.mp3' }
    return new Promise<void>((resolve) => (save.finish = resolve))
  })

  const rating = rateLibraryTrack(ctx, path, 5)
  reload.finish()
  await undone
  await moveBackToSorting(ctx, path)

  assert.deepEqual(commands, ['set_track_rating'])
  assert.equal(ctx.data.ratingBusyRef.current, true)
  save.finish()
  await rating
})

void test('a rating given on Unrated asks for a library read that is still running to be repeated', async () => {
  const { ctx } = unratedOnLibraryContext()
  let rechecks = 0
  ctx.data.recheckLibrary = () => {
    rechecks += 1
  }
  recordInvoke()

  await rateUnrated(ctx, 4)

  assert.equal(rechecks, 1)
})

void test('undoing an Unrated rating asks for a library read that is still running to be repeated', async () => {
  const { ctx, path } = libraryContext(4)
  const rated = { genre: 'House', year: '2019', track: { path, file_name: 'x.mp3' } } as DuplicateCopy
  ctx.undoStack = [{ rated, index: 0 }]
  let rechecks = 0
  Object.assign(ctx.data, { setUnrated: () => {}, setUnratedIndex: () => {}, recheckUnrated: () => {}, recheckLibrary: () => {
    rechecks += 1
  } })
  recordInvoke()

  await undoLast(ctx)

  assert.equal(rechecks, 1)
})

/** The open library with `a.mp3` to `d.mp3` to sort and `c.mp3` selected. Nothing renders between calls. */
function phoneContext() {
  const { ctx } = sortContext()
  let tracks = ['a.mp3', 'b.mp3', 'c.mp3', 'd.mp3'].map((name) => arrived(name))
  let selected = 2
  const reloads: string[] = []
  ctx.shownTracksRef = { current: filterTracks(tracks, '', 'name') }
  ctx.listViewRef = { current: { root: '/m', search: '', sortMode: 'name' } }
  ctx.data.setTracks = (update) => {
    tracks = typeof update === 'function' ? update(tracks) : update
  }
  ctx.data.setSelectedIndex = (update) => {
    selected = typeof update === 'function' ? update(selected) : update
  }
  ctx.data.loadLibrary = async () => void reloads.push('library')
  ctx.data.loadUnrated = async () => void reloads.push('unrated')
  ctx.data.loadGenres = async () => void reloads.push('genres')
  ctx.data.loadSets = async () => void reloads.push('sets')
  ctx.data.loadDuplicates = async () => {
    reloads.push('duplicates')
    return undefined
  }
  showsLibrary(ctx)
  const shown = () => filterTracks(tracks, '', 'name')
  return { ctx, reloads, listed: () => shown().map((shownTrack) => shownTrack.file_name), selected: () => shown()[Math.min(selected, shown().length - 1)], reloaded: () => reloads.splice(0).sort() }
}

const goneOnPhone = (name: string) => showPhoneChange({ library: 'electronic', gone: `/m/00 New/${name}`, arrived: null, sorted: false })
const arrivedOnPhone = (name: string, rating = 0) => showPhoneChange({ library: 'electronic', gone: null, arrived: arrived(name, { rating }), sorted: false })
const everything = ['duplicates', 'library', 'unrated']

void test('tracks sorted on the phone leave the list and the selected one stays selected', () => {
  const { listed, selected, reloaded } = phoneContext()
  goneOnPhone('a.mp3')
  goneOnPhone('d.mp3')
  assert.deepEqual(listed(), ['b.mp3', 'c.mp3'])
  assert.equal(selected()?.file_name, 'c.mp3')
  assert.deepEqual(reloaded(), [...everything, ...everything].sort())
})

void test('the next track is selected when the phone sorts the selected one', () => {
  const { selected } = phoneContext()
  goneOnPhone('a.mp3')
  goneOnPhone('c.mp3')
  assert.equal(selected()?.file_name, 'd.mp3')
})

void test('a track undone on the phone comes back with the selection kept', () => {
  const { listed, selected, reloaded } = phoneContext()
  goneOnPhone('a.mp3')
  reloaded()
  arrivedOnPhone('a.mp3')
  assert.deepEqual(listed(), ['a.mp3', 'b.mp3', 'c.mp3', 'd.mp3'])
  assert.equal(selected()?.file_name, 'c.mp3')
  assert.deepEqual(reloaded(), everything)
})

void test('a rating from the phone shows in the list and only reads the library again', () => {
  const { listed, selected, reloaded } = phoneContext()
  arrivedOnPhone('c.mp3', 4)
  assert.deepEqual(listed(), ['a.mp3', 'b.mp3', 'c.mp3', 'd.mp3'])
  assert.equal(selected()?.rating, 4)
  assert.deepEqual(reloaded(), ['library'])
})

void test('changes to the other library, another folder or while none is open are ignored', () => {
  const { ctx, listed, reloads } = phoneContext()
  showPhoneChange({ library: 'commercial', gone: '/m/00 New/a.mp3', arrived: null, sorted: true })
  showPhoneChange({ library: 'electronic', gone: '/mm/00 New/a.mp3', arrived: null, sorted: false })
  showPhoneChange({ library: 'electronic', gone: null, arrived: { ...arrived('e.mp3'), path: '/other/00 New/e.mp3' }, sorted: false })
  ctx.listViewRef.current.root = ''
  goneOnPhone('a.mp3')
  showsLibrary(null)
  goneOnPhone('a.mp3')
  assert.deepEqual(listed(), ['a.mp3', 'b.mp3', 'c.mp3', 'd.mp3'])
  assert.deepEqual(reloads, [])
})

void test('a draft changed on the phone reads the count of the open library, and of no other', () => {
  const { ctx } = phoneContext()
  let reads = 0
  Object.assign(ctx.data, { loadDraftCount: async () => (reads += 1) })
  showPhoneDrafts('commercial')
  assert.equal(reads, 0)
  showPhoneDrafts('electronic')
  assert.equal(reads, 1)
  showsLibrary(null)
  showPhoneDrafts('electronic')
  assert.equal(reads, 1)
})

void test('a change in the genre folders reads the sorted lists and genres, and the selection stays', () => {
  const { listed, selected, reloaded } = phoneContext()
  showPhoneChange({ library: 'electronic', gone: null, arrived: null, sorted: true })
  assert.deepEqual(listed(), ['a.mp3', 'b.mp3', 'c.mp3', 'd.mp3'])
  assert.equal(selected()?.file_name, 'c.mp3')
  assert.deepEqual(reloaded(), ['duplicates', 'genres', 'library', 'sets', 'unrated'])
})

void test('a track sorted or brought back on the phone reads each list once', () => {
  const { listed, reloaded } = phoneContext()
  showPhoneChange({ library: 'electronic', gone: '/m/00 New/a.mp3', arrived: null, sorted: true })
  assert.deepEqual(reloaded(), ['duplicates', 'genres', 'library', 'sets', 'unrated'])
  showPhoneChange({ library: 'electronic', gone: null, arrived: arrived('a.mp3'), sorted: true })
  assert.deepEqual(listed(), ['a.mp3', 'b.mp3', 'c.mp3', 'd.mp3'])
  assert.deepEqual(reloaded(), ['duplicates', 'genres', 'library', 'sets', 'unrated'])
})

/** `phoneContext` whose backend holds a sort or trash until the test lets it finish. */
function pendingMove() {
  const base = phoneContext()
  base.ctx.data.genres = ['Pop']
  base.ctx.data.ratingBusyRef = { current: false }
  base.ctx.showToast = base.ctx.appendAction = () => {}
  base.ctx.setUndoStack = () => {}
  let finish: () => void = () => {}
  mockInvoke(() => new Promise((resolve) => (finish = () => resolve({ status: 'moved', moved_to: '/m/Pop/x.mp3' }))))
  return { ...base, finish: () => finish() }
}

const sortActions = {
  move: (ctx: LibraryContext, moved: TrackInfo) => moveIncomingTrack(ctx, moved, 'Pop', '2021'),
  trash: deleteIncomingTrack,
  'delete on Library': (ctx: LibraryContext, moved: TrackInfo) => deleteLibraryTrack(ctx, moved.path),
  'move to the other library': moveToOtherLibrary,
}

for (const [name, run] of Object.entries(sortActions)) {
  void test(`a ${name} that finishes after another track was selected keeps that one selected`, async () => {
    const { ctx, selected, listed, finish } = pendingMove()
    // c.mp3 was selected when it was sent; d.mp3 is by the time it answers.
    const running = run(ctx, arrived('c.mp3'))
    await new Promise((done) => setImmediate(done))
    ctx.data.setSelectedIndex(3)
    finish()
    await running
    assert.deepEqual(listed(), ['a.mp3', 'b.mp3', 'd.mp3'])
    assert.equal(selected()?.file_name, 'd.mp3')
  })

  void test(`the next track is selected after a ${name} of the selected one`, async () => {
    const { ctx, selected, finish } = pendingMove()
    const running = run(ctx, arrived('c.mp3'))
    await new Promise((done) => setImmediate(done))
    finish()
    await running
    assert.equal(selected()?.file_name, 'd.mp3')
  })
}

void test('what a phone did while the folder was read is applied to what was read, in one read', async () => {
  let reads = 0
  const found = await readWithPhoneChanges('/m', async () => {
    reads++
    goneOnPhone('a.mp3')
    goneOnPhone('b.mp3')
    arrivedOnPhone('b.mp3', 5)
    arrivedOnPhone('e.mp3')
    showPhoneChange({ library: 'commercial', gone: null, arrived: { ...arrived('z.mp3'), path: '/c/00 New/z.mp3' }, sorted: false })
    return { genres: ['Pop'], tracks: ['a.mp3', 'b.mp3', 'c.mp3'].map((name) => arrived(name)) }
  })
  assert.equal(reads, 1)
  assert.deepEqual(found.genres, ['Pop'])
  assert.deepEqual(
    found.tracks.map((listedTrack) => [listedTrack.file_name, listedTrack.rating]),
    [['c.mp3', undefined], ['b.mp3', 5], ['e.mp3', 0]],
  )
  // Nothing is kept for the next read.
  const next = await readWithPhoneChanges('/m', async () => ({ tracks: [arrived('a.mp3')] }))
  assert.equal(next.tracks.length, 1)
})

for (const [name, run] of Object.entries(sortActions)) {
  void test(`after switching the library and back, a ${name} that finishes takes the track off the new screen`, async () => {
    const before = pendingMove()
    const running = run(before.ctx, arrived('c.mp3'))
    await new Promise((done) => setImmediate(done))
    const now = phoneContext()
    before.finish()
    await running
    assert.deepEqual(now.listed(), ['a.mp3', 'b.mp3', 'd.mp3'])
    assert.equal(now.selected()?.file_name, 'd.mp3')
  })
}

void test('what an export did is still said after a switch of library', async () => {
  for (const [run, message] of [
    [exportXml, /^Electronic exported as XML/],
    [exportDb, /^Electronic written to rekordbox DB/],
  ] as const) {
    const { ctx } = context([])
    const said: string[] = []
    Object.assign(ctx, { onToast: (text: string) => said.push(text) })
    mockInvoke(() => {
      ctx.mountedRef.current = false
      return { refused: [] }
    })
    await run(ctx)
    assert.match(said.join(), message)
  }
})

void test('a failed export is still said after a switch of library', async () => {
  for (const run of [exportXml, exportDb]) {
    const { ctx } = context([])
    const said: string[] = []
    Object.assign(ctx, { onToast: (text: string) => said.push(text) })
    mockInvoke(() => {
      ctx.mountedRef.current = false
      throw 'Close rekordbox first.'
    })
    await run(ctx)
    assert.deepEqual(said, ['Electronic: Close rekordbox first.'])
  }
})

for (const [name, run] of Object.entries(sortActions)) {
  void test(`a folder read under way does not bring back a track after a ${name}`, async () => {
    const { ctx, finish } = pendingMove()
    const found = await readWithPhoneChanges('/m', async () => {
      const running = run(ctx, arrived('c.mp3'))
      await new Promise((done) => setImmediate(done))
      finish()
      await running
      return { tracks: ['b.mp3', 'c.mp3'].map((file) => arrived(file)) }
    })
    assert.deepEqual(found.tracks.map((listedTrack) => listedTrack.file_name), ['b.mp3'])
  })
}

void test('after switching the library and back, a delete on Library takes the track off the new screen', async () => {
  const before = pendingMove()
  const running = deleteLibraryTrack(before.ctx, '/m/00 New/c.mp3')
  await new Promise((done) => setImmediate(done))
  const now = phoneContext()
  let library = ['/m/00 New/c.mp3', '/m/Pop/y.mp3'].map((path) => ({ location: '', track: { path } as TrackInfo })) as LibraryTrack[]
  now.ctx.data.setLibrary = (update) => {
    library = (typeof update === 'function' ? update(library) : update)!
  }
  before.finish()
  await running
  assert.deepEqual(library.map((kept) => kept.track.path), ['/m/Pop/y.mp3'])
  // Read again there, as a read under way may be older than the delete.
  assert.deepEqual(now.reloaded(), everything)
})

type Element = ReactElement<{ children?: unknown; onClick?: () => void; onCancel?: (event: { preventDefault: () => void }) => void }>

/** Sorts x.mp3 onto a taken name and answers the dialog the way `press` does; returns what was sent. */
async function sortOntoTakenName(press: (dialog: Element) => void) {
  // No screen of an earlier test.
  showsLibrary(null)
  const made = sortContext()
  const sent: (string | null)[] = []
  mockInvoke((command, args) => {
    if (command !== 'sort_track') return []
    const { on_conflict: choice } = args.request as { on_conflict: string | null }
    sent.push(choice)
    return choice ? { status: 'moved', moved_to: '/m/Pop/x.mp3' } : { status: 'conflict', moved_to: null }
  })
  const stop = subscribeConflict(() => {
    const conflict = currentConflict()
    if (conflict) press(ConflictDialog({ fileName: conflict.fileName, onAnswer: conflict.answer }) as Element)
  })
  await moveIncomingTrack(made.ctx, made.track, 'Pop', '')
  stop()
  assert.equal(currentConflict(), null)
  return { ...made, sent }
}

/** The buttons of the dialog, by label. */
const buttonsOf = (dialog: Element) =>
  Object.fromEntries(
    [dialog.props.children]
      .flat(Infinity)
      .flatMap((child) => [(child as Element).props.children].flat(Infinity))
      .filter((child) => (child as Element | string | undefined) && (child as Element).type === 'button')
      .map((button) => [(button as Element).props.children as string, (button as Element).props.onClick!]),
  )

void test('each button of the name conflict dialog sends its choice', async () => {
  for (const [label, choice] of [
    ['Keep both', 'rename'],
    ['Overwrite', 'overwrite'],
  ] as const) {
    const { sent, listed, ctx } = await sortOntoTakenName((dialog) => buttonsOf(dialog)[label]!())
    assert.deepEqual(sent, [null, choice], label)
    assert.deepEqual(listed(), ['y.mp3'])
    assert.equal(ctx.undoStack.length, 1)
  }
})

void test('Cancel and Escape in the name conflict dialog move nothing', async () => {
  for (const press of [(dialog: Element) => buttonsOf(dialog).Cancel!(), (dialog: Element) => dialog.props.onCancel!({ preventDefault: () => {} })]) {
    const { sent, listed, ctx, status, log } = await sortOntoTakenName(press)
    assert.deepEqual(sent, [null])
    assert.deepEqual(listed(), ['x.mp3', 'y.mp3'])
    assert.deepEqual(ctx.undoStack, [])
    assert.deepEqual(log, ['Skipped'])
    assert.equal(status.at(-1), 'Skipped: x.mp3')
  }
})

void test('a failed sort or rating on Sort shows its reason as a toast too, so the next track loading does not hide it', async () => {
  for (const [command, message] of [
    ['sort_track', 'Source file no longer exists.'],
    ['set_track_rating', 'The connection was lost. Check the list before you try again.'],
  ] as const) {
    const { ctx, status, toasts, track } = sortContext()
    mockInvoke((asked) => {
      if (asked === command) throw message
      return { status: 'moved', moved_to: '/m/Pop/x.mp3' }
    })
    await (command === 'sort_track' ? moveIncomingTrack(ctx, track, 'Pop', '') : rateIncomingTrack(ctx, track.path, 3))
    assert.deepEqual([toasts.at(-1), status.at(-1)], [message, message], command)
  }
})

void test('a failed genre creation shows its reason as a toast too, so a read of the lists does not hide it', async () => {
  const { ctx, status, toasts } = sortContext()
  mockInvoke(() => {
    throw 'Permission denied'
  })
  assert.equal(await createGenre(ctx, 'Techno'), false)
  assert.deepEqual([toasts.at(-1), status.at(-1)], ['Permission denied', 'Permission denied'])
})

const setPath = '/m/01 Sets/ZOOM0004.MP3'
const filedPath = '/m/01 Sets/2024/2024-11-22 einstein.mp3'
const details = { date: '2024-11-22', name: 'einstein', event: '', style: '', players: '', track_list: '' }

/** A Sets screen listing one set with `rating` stars. */
function setContext(rating = 0, picked: string[] | null = null, result: (command: string) => unknown = () => undefined) {
  const library = libraryContext(1)
  const { ctx } = library
  const toasts: string[] = []
  ctx.showToast = (message) => toasts.push(message)
  ctx.appendAction = () => {}
  let sets = [{ track: { path: setPath, file_name: 'ZOOM0004.MP3', rating }, date: null, track_list: '', filed: false }]
  let reads = 0
  Object.defineProperty(ctx.data, 'sets', { get: () => sets })
  Object.assign(ctx.data, {
    loadSets: async () => void (reads += 1),
    setSets: (update: (current: typeof sets) => typeof sets) => {
      sets = update(sets)
    },
    setTracks: () => {},
    setSelectedIndex: () => {},
  })
  ctx.shownTracksRef = { current: [] }
  const asked: unknown[] = []
  mockInvoke((command, args) => {
    if (command === 'plugin:dialog|open') return picked
    asked.push([command, (args as { request?: unknown }).request ?? args])
    return result(command)
  })
  return { ...library, toasts, asked, sets: () => sets, setReads: () => reads }
}

void test('added sets are read again and the app says how many were added, present and failed', async () => {
  const cases = [
    [added(['a.mp3']), 'Added 1 set.'],
    [added(['a.mp3', 'b.mp3']), 'Added 2 sets.'],
    [added([], ['x.mp3']), 'x.mp3 is already in this library.'],
    [added(['a.mp3'], ['x.mp3'], ['b.wav: only MP3 files can be added']), 'Added 1 set, 1 failed: b.wav: only MP3 files can be added. x.mp3 is already in this library.'],
  ] as const
  for (const [result, message] of cases) {
    const { ctx, status, toasts, asked, setReads } = setContext(0, ['/d/a.mp3'], () => result)
    await addSets(ctx)
    assert.deepEqual(asked, [['add_sets', { root: '/m', paths: ['/d/a.mp3'] }]])
    assert.equal(status.at(-1), message)
    assert.equal(toasts.at(-1), message)
    assert.equal(setReads(), 1)
  }
})

void test('a canceled "Add sets" asks for nothing', async () => {
  const { ctx, status, asked, setReads } = setContext()
  await addSets(ctx)
  assert.deepEqual([asked, status, setReads()], [[], [], 0])
})

void test('a second "Add sets" while one copies is ignored', async () => {
  const { ctx, asked } = setContext(0, ['/d/a.mp3'], () => added(['a.mp3']))
  const busy: boolean[] = []
  const unsubscribe = subscribeSetAdd(() => busy.push(currentSetAdd()))

  await Promise.all([addSets(ctx), addSets(ctx)])
  unsubscribe()

  assert.equal(asked.length, 1)
  assert.deepEqual(busy, [true, false])
})

void test('a filed set is an undo step, and undo moves it back and reads the lists again', async () => {
  const { ctx, status, asked, setReads } = setContext(0, null, (command) => (command === 'undo_move' ? true : filedPath))
  let refreshes = 0
  ctx.data.refresh = async () => void (refreshes += 1)

  assert.equal(await saveSet(ctx, setPath, details), true)

  const step = { from_path: filedPath, to_path: setPath }
  assert.deepEqual(asked, [['save_set', { root: '/m', path: setPath, details }]])
  assert.deepEqual(ctx.undoStack, [step])
  assert.equal(status.at(-1), 'Saved 2024-11-22 einstein.mp3')
  assert.equal(setReads(), 1)

  await undoLast(ctx)

  assert.deepEqual(asked.at(-1), ['undo_move', step])
  assert.equal(refreshes, 1)
})

void test('a save that keeps the place is no undo step', async () => {
  const { ctx } = setContext(0, null, () => setPath)
  await saveSet(ctx, setPath, details)
  assert.deepEqual(ctx.undoStack, [])
})

void test('a save of a file that is gone says so and reads the sets again', async () => {
  const { ctx, status, setReads } = setContext(0, null, () => {
    throw 'Source file no longer exists.'
  })

  assert.equal(await saveSet(ctx, setPath, details), false)

  assert.equal(status.at(-1), 'Source file no longer exists.')
  assert.deepEqual(ctx.undoStack, [])
  assert.equal(setReads(), 1)
  assert.equal(ctx.data.ratingBusyRef.current, false)
})

void test('a second save while one runs is ignored', async () => {
  const { ctx, asked } = setContext(0, null, () => filedPath)
  const busy: (string | null)[] = []
  const unsubscribe = subscribeSetSave(() => busy.push(currentSetSave()))

  const results = await Promise.all([saveSet(ctx, setPath, details), saveSet(ctx, setPath, details)])
  unsubscribe()

  assert.deepEqual(results, [true, false])
  assert.equal(asked.length, 1)
  assert.deepEqual(busy, [setPath, null])
})

void test('a rating of a set starts from the stars the set had, and undo writes them back', async () => {
  const { ctx, asked, sets, setReads } = setContext(2)

  await rateLibraryTrack(ctx, setPath, 4)

  assert.equal(sets()[0]?.track.rating, 4)
  assert.deepEqual(ctx.undoStack, [{ path: setPath, stars: 2 }])
  assert.equal(setReads(), 1)

  await undoLast(ctx)

  assert.deepEqual(asked.at(-1), ['set_track_rating', { path: setPath, stars: 2 }])
  assert.equal(sets()[0]?.track.rating, 2)
  assert.equal(setReads(), 2)
  assert.deepEqual(ctx.undoStack, [])
})

void test('a deleted set goes to the trash, leaves the list, and undo brings it back', async () => {
  const trashed = '/m/_BACKUP_ORGANIZE/_TRASH/ZOOM0004.MP3'
  const { ctx, sets, setReads, asked } = setContext(0, null, (command) => (command === 'undo_move' ? true : { status: 'moved', moved_to: trashed }))
  let refreshes = 0
  ctx.data.refresh = async () => void (refreshes += 1)

  await deleteLibraryTrack(ctx, setPath)

  assert.deepEqual(sets(), [])
  assert.equal(setReads(), 1)
  assert.deepEqual(ctx.undoStack, [{ from_path: trashed, to_path: setPath }])

  await undoLast(ctx)

  assert.deepEqual(asked.at(-1), ['undo_move', { from_path: trashed, to_path: setPath }])
  assert.equal(refreshes, 1)
})

/** The app's own player, on a made-up element, and a `localStorage` to remember positions in. */
function sharedPlayer() {
  const stored = new Map<string, string>()
  class Element {
    src = ''
    dataset: Record<string, string> = {}
    paused = true
    currentTime = 0
    loads = 0
    listeners: Record<string, (() => void)[]> = {}
    addEventListener(type: string, handler: () => void) {
      this.listeners[type] = [...(this.listeners[type] ?? []), handler]
    }
    emit(type: string) {
      this.listeners[type]?.forEach((handler) => handler())
    }
    getAttribute = () => this.src
    setAttribute(_: string, value: string) {
      this.src = value
      this.currentTime = 0
      this.loads += 1
    }
    removeAttribute = () => void (this.src = '')
    load() {}
    pause() {
      this.paused = true
    }
    play = async () => void (this.paused = false)
  }
  Object.assign(globalThis, { Audio: Element, document: { addEventListener: () => {} } })
  Object.defineProperty(globalThis, 'localStorage', {
    configurable: true,
    value: { getItem: (key: string) => stored.get(key) ?? null, setItem: (key: string, value: string) => void stored.set(key, value) },
  })
  return getPlayer()
}

const loaded = () => getPlayer().element.getAttribute('src')

void test('a set renamed by a save keeps its remembered position and its place in the player, also after undo', async () => {
  const { ctx } = setContext(0, null, (command) => (command === 'undo_move' ? true : filedPath))
  ctx.data.refresh = async () => {}
  const player = sharedPlayer()
  localStorage.setItem(POSITIONS_KEY, JSON.stringify({ '01 Sets/ZOOM0004.MP3': 2530 }))
  player.start([{ path: setPath, label: 'ZOOM0004' }], 0)

  await saveSet(ctx, setPath, { ...details, players: 'Marsh' })

  assert.deepEqual(readPositions(localStorage), { '01 Sets/2024/2024-11-22 einstein.mp3': 2530 })
  assert.equal(loaded(), `asset:${filedPath}`)
  assert.deepEqual(player.getState().queue?.items, [{ path: filedPath, label: 'einstein', title: 'einstein', artist: 'Marsh' }])

  await undoLast(ctx)

  assert.equal(loaded(), `asset:${setPath}`)
  player.stop()
})

void test('a save of details of the set in the player loads it again at its place, playing or paused as before, and is no undo step', async () => {
  for (const paused of [false, true]) {
    const { ctx } = setContext(0, null, () => setPath)
    const player = sharedPlayer()
    const media = player.element as unknown as { paused: boolean; currentTime: number; loads: number; emit: (type: string) => void }
    player.start([{ path: setPath, label: 'ZOOM0004' }], 0)
    media.emit('loadedmetadata')
    media.currentTime = 2530
    media.paused = paused
    const loads = media.loads

    await saveSet(ctx, setPath, { ...details, players: 'Marsh' })
    media.emit('loadedmetadata')

    assert.deepEqual([media.loads - loads, media.currentTime, media.paused], [1, 2530, paused])
    assert.deepEqual(player.getState().queue?.items, [{ path: setPath, label: 'einstein', title: 'einstein', artist: 'Marsh' }])
    assert.deepEqual(ctx.undoStack, [])
    player.stop()
  }
})

void test('a save that wrote the details but could not move the file loads the set in the player again from its old path, playing or paused as before', async () => {
  for (const paused of [false, true]) {
    const { ctx } = setContext(0, null, () => {
      throw 'The details are saved, but the file could not be moved: Permission denied (os error 13)'
    })
    const player = sharedPlayer()
    const media = player.element as unknown as { paused: boolean; currentTime: number; loads: number; emit: (type: string) => void }
    player.start([{ path: setPath, label: 'ZOOM0004' }], 0)
    media.emit('loadedmetadata')
    media.currentTime = 2530
    media.paused = paused
    const loads = media.loads

    assert.equal(await saveSet(ctx, setPath, details), false)
    media.emit('loadedmetadata')

    assert.deepEqual([media.loads - loads, media.currentTime, media.paused, loaded()], [1, 2530, paused, `asset:${setPath}`])
    assert.deepEqual(player.getState().queue?.items, [{ path: setPath, label: 'ZOOM0004' }])
    assert.deepEqual(ctx.undoStack, [])
    player.stop()
  }
})

void test('a refused save leaves the set in the player as it is', async () => {
  const { ctx } = setContext(0, null, () => {
    throw '2024-11-22 einstein.mp3 already exists. Choose another name.'
  })
  const player = sharedPlayer()
  const media = player.element as unknown as { loads: number }
  player.start([{ path: setPath, label: 'ZOOM0004' }], 0)
  const loads = media.loads

  assert.equal(await saveSet(ctx, setPath, details), false)

  assert.equal(media.loads, loads)
  player.stop()
})

void test('a set rated or its rating undone on the phone is read again', () => {
  const { reloaded } = phoneContext()
  showPhoneChange({ library: 'electronic', gone: null, arrived: null, sorted: true })
  assert.ok(reloaded().includes('sets'))
})
