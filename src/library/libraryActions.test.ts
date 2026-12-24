import assert from 'node:assert/strict'
import { test } from 'node:test'
import { filterTracks, type DuplicateCopy, type TrackInfo, type UndoEntry } from '../shared/tracks.ts'
import { deleteIncomingTrack, deleteLibraryTrack, moveIncomingTrack, moveToOtherLibrary, moveUnratedToIncoming, rateIncomingTrack, rateUnrated, undoLast } from './libraryActions.ts'
import type { LibraryContext } from './libraryContext.ts'

/** Answers `invoke` in place of the Tauri backend. */
function mockInvoke(handler: (command: string, args: { request: unknown }) => unknown) {
  Object.assign(globalThis, {
    window: { __TAURI_INTERNALS__: { invoke: async (command: string, args: { request: unknown }) => handler(command, args) } },
  })
}

function context(stack: UndoEntry[]) {
  const status: string[] = []
  const ctx = {
    libraryId: 'electronic',
    root: '/m',
    undoStack: stack,
    setUndoStack: (update: (current: UndoEntry[]) => UndoEntry[]) => {
      ctx.undoStack = update(ctx.undoStack)
    },
    data: { refresh: async () => {} },
    appendAction: () => {},
    showToast: () => {},
    setStatus: (message: string) => status.push(message),
  }
  return { ctx: ctx as unknown as LibraryContext, status }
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
    if (command === 'plan_move') return { target_path: '/m/Pop/y.mp3', rename_candidate: '', conflict: false }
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

const SORT_DELETE_AND_RATE = ['plan_move', 'execute_move', 'execute_move', 'execute_move', 'set_track_rating']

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

  await moveUnratedToIncoming(ctx)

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

  await Promise.all([moveUnratedToIncoming(ctx), moveUnratedToIncoming(ctx), rateUnrated(ctx, 3)])
  assert.deepEqual(commands, ['move_to_incoming'])
  assert.equal(ctx.data.ratingBusyRef.current, false)
})

void test('a failed move back to sorting says why and changes neither the list nor undo', async () => {
  const { ctx, status, refreshes, listed } = unratedContext()
  mockInvoke(() => {
    throw 'Source file no longer exists.'
  })

  await moveUnratedToIncoming(ctx)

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

  await moveUnratedToIncoming(ctx)

  assert.equal(ctx.undoStack.length, 1)
  assert.deepEqual(status, ['Back to sorting: x.mp3', 'Reading the library failed: Permission denied'])
})
