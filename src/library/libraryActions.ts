import { invoke } from '@tauri-apps/api/core'
import { open } from '@tauri-apps/plugin-dialog'
import type { LibraryContext } from './libraryContext'
import { artistNames, byName, fileNameFromPath, filterTracks, folderOf, indexWith, indexWithout, LIBRARIES, restoreUnrated, trashPathFor, type DuplicateCopy, type LibraryId, type TrackInfo, type UndoEntry } from '../shared/tracks.ts'

type MovePlan = { target_dir: string; target_path: string; rename_candidate: string; conflict: boolean }
type MoveResult = { status: string; moved_to?: string }

const pushUndo = (ctx: LibraryContext, entry: UndoEntry) => ctx.setUndoStack((stack) => [entry, ...stack].slice(0, 100))

function report(ctx: LibraryContext, message: string) {
  ctx.showToast(message)
  ctx.setStatus(message)
}

/** After a switch of library and back, another screen shows the library than the one an action started with. */
function shownNow(started: LibraryContext) {
  const again = onScreen && onScreen !== started && onScreen.libraryId === started.libraryId && onScreen.listViewRef.current.root === started.root
  return again ? onScreen! : started
}

/** Takes a track that left the incoming folder out of the Sort list; the selection stays unless it was that one. */
function dropIncoming(started: LibraryContext, path: string) {
  // A folder read under way may be older than this.
  reading.forEach((during) => during.push({ gone: path, arrived: null }))
  const ctx = shownNow(started)
  // The list as shown now: search, order and selection may have changed since the action started.
  const shown = ctx.shownTracksRef.current
  const left = shown.filter((track) => track.path !== path)
  ctx.data.setSelectedIndex((index) => indexWithout(shown, index, path))
  ctx.data.setTracks((current) => current.filter((track) => track.path !== path))
  // Ahead of the render, for a change that comes before it.
  ctx.shownTracksRef.current = left
}

function moveToTrash(root: string, path: string) {
  const trashTarget = trashPathFor(root, path, Date.now())
  return invoke<MoveResult>('execute_move', {
    request: { source_path: path, target_path: trashTarget, rename_candidate: trashTarget, conflict: false },
  })
}

// The track on its way to the other library. Outside React: the copy goes on when the user switches libraries.
let movingAcross: { path: string; name: string; label: string } | null = null

/** True, and says so, while a move to the other library runs; with `path`, only if it is that track's. */
export function refusedWhileMoving(ctx: LibraryContext, path?: string) {
  if (!movingAcross || (path !== undefined && movingAcross.path !== path)) return false
  report(ctx, `Still moving ${movingAcross.name} to ${movingAcross.label}`)
  return true
}

// Outside React, like `undoing`: two resolves at once, or a delete or undo meanwhile, could trash every copy of a track.
let resolving = false

/** True, and says so, while a duplicate is being resolved. */
function refusedWhileResolving(ctx: LibraryContext) {
  if (resolving) report(ctx, 'Still resolving a duplicate. Try again in a moment.')
  return resolving
}

/** Library screen: trashes any MP3 of the library. */
export async function deleteLibraryTrack(ctx: LibraryContext, path: string) {
  const { data } = ctx
  const name = fileNameFromPath(path)
  if (data.ratingBusyRef.current || refusedWhileResolving(ctx) || refusedWhileMoving(ctx, path)) return
  try {
    const result = await moveToTrash(ctx.root, path)
    const movedTo = result.moved_to
    if (!movedTo) throw new Error(`Trash move returned: ${result.status}`)
    pushUndo(ctx, { from_path: movedTo, to_path: path })
    const now = shownNow(ctx).data
    now.setLibrary((current) => current && current.filter((entry) => entry.track.path !== path))
    dropIncoming(ctx, path)
    ctx.appendAction({ label: 'Moved to Trash', detail: movedTo, trackPath: path, trackName: name })
    report(ctx, `Moved to trash: ${name}`)
    void now.loadLibrary()
    void now.loadUnrated()
    void now.loadDuplicates()
  } catch (error) {
    report(ctx, `Delete failed: ${String(error)}`)
  }
}

/** Sort screen: trashes the selected incoming track. */
export async function deleteIncomingTrack(ctx: LibraryContext, track: TrackInfo) {
  if (refusedWhileMoving(ctx, track.path)) return
  try {
    ctx.showToast(`Moving to trash: ${track.file_name}`)
    const result = await moveToTrash(ctx.root, track.path)
    if (result.status !== 'moved') throw new Error(`Trash move returned: ${result.status}`)
    if (result.moved_to) pushUndo(ctx, { from_path: result.moved_to, to_path: track.path })
    ctx.appendAction({ label: 'Moved to Trash', detail: result.moved_to || 'via delete action', trackPath: track.path, trackName: track.file_name })
    dropIncoming(ctx, track.path)
    report(ctx, `Moved to trash: ${track.file_name}`)
  } catch (error) {
    report(ctx, `Delete failed: ${String(error)}`)
  }
}

function askAboutConflict(fileName: string) {
  const answer = window.prompt(`Konflikt fuer ${fileName}\n[s]kip | [r]ename | [o]verwrite`, 'r')
  const normalized = (answer ?? 's').trim().toLowerCase()
  if (normalized.startsWith('o')) return 'overwrite'
  if (normalized.startsWith('r')) return 'rename'
  return 'skip'
}

/** Moves an incoming track that has all it needs into a genre; `year` is empty for Commercial. */
export async function moveIncomingTrack(ctx: LibraryContext, track: TrackInfo, genre: string, year: string) {
  const { libraryId, root, data, setStatus, showToast, appendAction } = ctx
  if (refusedWhileMoving(ctx, track.path)) return
  try {
    if (!data.genres.some((entry) => entry.toLowerCase() === genre.toLowerCase())) {
      setStatus(`Genre does not exist: ${genre}. Use Create Genre first.`)
      return
    }
    const plan = await invoke<MovePlan>('plan_move', {
      request: { library: libraryId, root, source_path: track.path, target_genre: genre, year },
    })
    const decision = plan.conflict ? askAboutConflict(track.file_name) : undefined
    const result = await invoke<MoveResult>('execute_move', {
      request: { source_path: track.path, target_path: plan.target_path, rename_candidate: plan.rename_candidate, conflict: plan.conflict, decision },
    })
    if (result.status === 'skipped') {
      appendAction({ label: 'Skipped', trackPath: track.path, trackName: track.file_name })
      report(ctx, `Skipped: ${track.file_name}`)
      return
    }
    if (result.moved_to) pushUndo(ctx, { from_path: result.moved_to, to_path: track.path })
    appendAction({ label: 'Moved to Genre', detail: genre, trackPath: track.path, trackName: track.file_name })
    showToast(`Moved: ${track.file_name} -> ${genre}`)
    dropIncoming(ctx, track.path)
    setStatus(`Moved: ${track.file_name} -> ${genre}`)
    // The file may now sit next to a same-named copy in another genre.
    void data.loadDuplicates()
  } catch (error) {
    setStatus(String(error))
  }
}

const ratedMessage = (path: string, stars: number) =>
  stars ? `Rated ${fileNameFromPath(path)}: ${stars} star${stars > 1 ? 's' : ''}` : `Cleared rating: ${fileNameFromPath(path)}`

export async function rateIncomingTrack(ctx: LibraryContext, path: string, stars: number) {
  if (refusedWhileMoving(ctx, path)) return
  try {
    await invoke('set_track_rating', { request: { path, stars } })
    ctx.data.setTracks((current) => current.map((track) => (track.path === path ? { ...track, rating: stars } : track)))
    ctx.setStatus(ratedMessage(path, stars))
  } catch (error) {
    ctx.setStatus(String(error))
  }
}

function showLibraryStars({ data }: LibraryContext, path: string, stars: number) {
  data.setLibrary((current) => current && current.map((entry) => (entry.track.path === path ? { ...entry, track: { ...entry.track, rating: stars } } : entry)))
}

/** Saves a sorted track's stars, shows them in its Library row and reads the lists that carry ratings again. */
async function saveLibraryRating(ctx: LibraryContext, path: string, stars: number) {
  const { data } = ctx
  await invoke('set_track_rating', { request: { path, stars } })
  showLibraryStars(ctx, path, stars)
  void data.loadLibrary()
  void data.loadUnrated()
  void data.loadDuplicates()
}

/** Library screen: rates any sorted MP3 of the library; 0 stars clears the rating. */
export async function rateLibraryTrack(ctx: LibraryContext, path: string, stars: number) {
  const { library, ratingBusyRef } = ctx.data
  const previous = library?.find((entry) => entry.track.path === path)?.track.rating
  if (previous === undefined || ratingBusyRef.current || refusedWhileMoving(ctx, path)) return
  ratingBusyRef.current = true
  try {
    await saveLibraryRating(ctx, path, stars)
    pushUndo(ctx, { path, stars: previous })
    ctx.setStatus(ratedMessage(path, stars))
  } catch (error) {
    report(ctx, String(error))
  } finally {
    ratingBusyRef.current = false
  }
}

/** Rates the shown unrated track. It leaves the list, so the next one moves into its place. */
export async function rateUnrated(ctx: LibraryContext, stars: number) {
  const { unratedCopy, unratedPos, ratingBusyRef, setUnrated, setUnratedIndex, recheckUnrated, recheckLibrary } = ctx.data
  if (!unratedCopy || ratingBusyRef.current) return
  const { path, file_name, title } = unratedCopy.track
  ratingBusyRef.current = true
  try {
    await invoke('set_track_rating', { request: { path, stars } })
    showLibraryStars(ctx, path, stars)
    setUnrated((current) => current && current.filter((copy) => copy.track.path !== path))
    recheckUnrated()
    recheckLibrary()
    setUnratedIndex(unratedPos)
    pushUndo(ctx, { rated: unratedCopy, index: unratedPos })
    ctx.setStatus(`Rated ${title || file_name}: ${stars} star${stars > 1 ? 's' : ''}`)
  } catch (error) {
    report(ctx, String(error))
  } finally {
    ratingBusyRef.current = false
  }
}

/** Library and Unrated: moves a sorted track back into the incoming folder, to be sorted again. */
export async function moveBackToSorting(ctx: LibraryContext, path: string) {
  const { unrated, unratedPos, ratingBusyRef, setLibrary, setUnrated, setUnratedIndex, refresh } = ctx.data
  if (ratingBusyRef.current) return
  const name = fileNameFromPath(path)
  ratingBusyRef.current = true
  try {
    const { moved_to: movedTo } = await invoke<{ moved_to: string }>('move_to_incoming', { root: ctx.root, path })
    pushUndo(ctx, { from_path: movedTo, to_path: path })
    setLibrary((current) => current && current.filter((entry) => entry.track.path !== path))
    setUnrated((current) => current && current.filter((copy) => copy.track.path !== path))
    // Unrated keeps showing its track; if that one left, the next follows.
    setUnratedIndex(Math.max(0, indexWithout(unrated.map((copy) => copy.track), unratedPos, path)))
    ctx.appendAction({ label: 'Back to sorting', detail: movedTo, trackPath: path, trackName: name })
    report(ctx, `Back to sorting: ${fileNameFromPath(movedTo)}`)
  } catch (error) {
    report(ctx, `Moving back to sorting failed: ${String(error)}`)
    return
  } finally {
    ratingBusyRef.current = false
  }
  try {
    await refresh()
  } catch (error) {
    report(ctx, `Reading the library failed: ${String(error)}`)
  }
}

/** Moves the kept duplicate to another genre (same year). */
async function moveKept(ctx: LibraryContext, keep: DuplicateCopy, targetGenre: string) {
  const { path } = keep.track
  const plan = await invoke<MovePlan>('plan_move', {
    request: { library: ctx.libraryId, root: ctx.root, source_path: path, target_genre: targetGenre, year: keep.year },
  })
  const result = await invoke<MoveResult>('execute_move', {
    request: {
      source_path: path,
      target_path: plan.target_path,
      rename_candidate: plan.rename_candidate,
      conflict: plan.conflict,
      // Never overwrite: a same-named file there is a different case spelling, keep both.
      decision: plan.conflict ? 'rename' : undefined,
    },
  })
  if (result.moved_to) pushUndo(ctx, { from_path: result.moved_to, to_path: path })
}

/** True if a group of exactly these files is in `groups`. */
function stillListed(groups: DuplicateCopy[][], group: DuplicateCopy[]) {
  const paths = new Set(group.map((copy) => copy.track.path))
  return groups.some((found) => found.length === group.length && found.every((copy) => paths.has(copy.track.path)))
}

/** Keeps one copy and trashes the rest; with targetGenre the kept copy then moves to that genre. */
export async function keepDuplicate(ctx: LibraryContext, group: DuplicateCopy[], keep: DuplicateCopy, targetGenre?: string) {
  if (resolving) return
  resolving = true
  try {
    document.querySelectorAll('audio').forEach((audio) => audio.pause())
    // The list may be outdated. A failed check has already said why.
    const current = await ctx.data.loadDuplicates()
    if (!current) return
    if (!stillListed(current, group)) {
      report(ctx, 'Duplicates have changed. Check the list and try again.')
      return
    }
    for (const copy of group) {
      if (copy === keep) continue
      const result = await moveToTrash(ctx.root, copy.track.path)
      if (result.moved_to) pushUndo(ctx, { from_path: result.moved_to, to_path: copy.track.path })
    }
    const name = keep.track.title || keep.track.file_name
    const trashed = group.length - 1
    if (targetGenre) await moveKept(ctx, keep, targetGenre)
    const keptIn = folderOf(targetGenre || keep.genre, keep.year)
    ctx.appendAction({ label: 'Duplicate resolved', detail: `kept ${keptIn}`, trackPath: keep.track.path, trackName: name })
    const left = (await ctx.data.loadDuplicates())?.length
    const resolved = `Resolved: ${name} ${targetGenre ? 'moved to' : 'kept in'} ${keptIn}, ${trashed} cop${trashed > 1 ? 'ies' : 'y'} moved to trash`
    // The status line keeps saying why the check failed.
    if (left === undefined) ctx.showToast(resolved)
    else report(ctx, resolved + (left ? ` · ${left} left` : ' · all duplicates resolved'))
  } catch (error) {
    report(ctx, `Resolving duplicate failed: ${String(error)}`)
    await ctx.data.loadDuplicates()
  } finally {
    resolving = false
    // The trashed or moved copies may have been listed as unrated.
    void ctx.data.loadUnrated()
  }
}

// The library on screen, which after switching away and back is not the one an action started with.
let onScreen: LibraryContext | null = null
export const showsLibrary = (ctx: LibraryContext | null) => {
  onScreen = ctx
}

/**
 * Lists tracks that have just arrived in the incoming folder. Not `refresh`, which selects the first track
 * and so interrupts playback on Sort.
 */
function showAdded(started: LibraryContext, added: TrackInfo[]) {
  const ctx = onScreen ?? started
  // As the list is now: the user may have searched, re-sorted or opened another folder meanwhile.
  const { root, search, sortMode } = ctx.listViewRef.current
  if (!ctx.mountedRef.current || root !== started.root) return
  const shown = ctx.shownTracksRef.current
  const paths = new Set(added.map((track) => track.path))
  ctx.data.setSelectedIndex((index) => indexWith(shown, index, added, search, sortMode))
  ctx.data.setTracks((current) => [...current.filter((track) => !paths.has(track.path)), ...added])
  // Ahead of the render, for a change that comes before it.
  ctx.shownTracksRef.current = filterTracks([...shown.filter((track) => !paths.has(track.path)), ...added], search, sortMode)
  void ctx.data.loadLibrary()
}

type TrackChange = Pick<PhoneChange, 'gone' | 'arrived'>

// What left or came during each folder read under way.
const reading = new Set<TrackChange[]>()

/** `read`, with what left or came under `root` meanwhile: the answer may be older than that. */
export async function readWithPhoneChanges<T extends { tracks: TrackInfo[] }>(root: string, read: () => Promise<T>): Promise<T> {
  const during: TrackChange[] = []
  reading.add(during)
  try {
    const found = await read()
    let { tracks } = found
    for (const { gone, arrived } of during) {
      if (!(gone ?? arrived?.path)?.startsWith(`${root}/`)) continue
      tracks = tracks.filter((track) => track.path !== (gone ?? arrived?.path))
      if (arrived) tracks.push(arrived)
    }
    return { ...found, tracks }
  } finally {
    reading.delete(during)
  }
}

export type PhoneChange = { library: LibraryId; gone: string | null; arrived: TrackInfo | null }

/** Shows what a phone did in the open library; the selection stays unless that track left. */
export function showPhoneChange({ library, gone, arrived }: PhoneChange) {
  reading.forEach((during) => during.push({ gone, arrived }))
  const ctx = onScreen
  if (!ctx || ctx.libraryId !== library) return
  const { root } = ctx.listViewRef.current
  if (!root || !(gone ?? arrived?.path)?.startsWith(`${root}/`)) return
  const shown = ctx.shownTracksRef.current
  if (gone) {
    dropIncoming(ctx, gone)
    void ctx.data.loadLibrary()
  }
  // A track that is already listed was only rated, which the sorted lists don't show.
  const rated = shown.some((track) => track.path === arrived?.path)
  if (arrived) showAdded(ctx, [arrived])
  if (rated) return
  void ctx.data.loadUnrated()
  void ctx.data.loadDuplicates()
}

function addedMessage(added: number, present: string[], failed: string[], incomingName: string) {
  const sentences = present.map((name) => `${name} is already in this library.`)
  if (added || failed.length) {
    const failures = failed.length ? `, ${failed.length} failed: ${failed.join('; ')}` : ''
    const counted = `Added ${added} file${added === 1 ? '' : 's'} to ${incomingName}${failures}`
    sentences.unshift(sentences.length ? `${counted}.` : counted)
  }
  return sentences.join(' ')
}

// Work goes on when the user switches libraries; then only the app can still say what happened.
const reportOrToast = (ctx: LibraryContext, message: string) =>
  ctx.mountedRef.current ? report(ctx, message) : ctx.onToast(`${LIBRARIES[ctx.libraryId].label}: ${message}`)

/** Get music: copies picked audio files into the incoming folder. */
export async function addFiles(ctx: LibraryContext, incomingName: string) {
  const say = (message: string) => reportOrToast(ctx, message)
  try {
    const paths = await open({ multiple: true, title: 'Add audio files', filters: [{ name: 'Audio', extensions: ['mp3', 'm4a', 'wav', 'aiff', 'flac', 'ogg'] }] })
    if (!paths) return
    const { added, present, failed } = await invoke<{ added: TrackInfo[]; present: string[]; failed: string[] }>('add_files', { root: ctx.root, paths })
    if (added.length) showAdded(ctx, added)
    say(addedMessage(added.length, present, failed, incomingName))
  } catch (error) {
    say(`Adding files failed: ${String(error)}`)
  }
}

// The track being downloaded, one at a time. Outside React: it goes on when the panel closes or the library is switched.
let downloading: { artists: string; title: string } | null = null
const downloadListeners = new Set<() => void>()
export const currentDownload = () => downloading

/** Sort screen: moves the selected incoming track into the other library's incoming folder. */
export async function moveToOtherLibrary(ctx: LibraryContext, track: TrackInfo) {
  if (refusedWhileMoving(ctx)) return
  const { label, rootKey } = LIBRARIES[LIBRARIES[ctx.libraryId].other]
  movingAcross = { path: track.path, name: track.file_name, label }
  ctx.setStatus(`Moving to ${label}: ${track.file_name}`)
  try {
    const { moved_to: movedTo } = await invoke<{ moved_to: string }>('move_to_other_library', {
      library: ctx.libraryId,
      root: ctx.root,
      otherRoot: localStorage.getItem(rootKey),
      path: track.path,
    })
    pushUndo(ctx, { from_path: movedTo, to_path: track.path })
    ctx.appendAction({ label: `Moved to ${label}`, detail: movedTo, trackPath: track.path, trackName: track.file_name })
    dropIncoming(ctx, track.path)
    report(ctx, `Moved to ${label}: ${fileNameFromPath(movedTo)}`)
  } catch (error) {
    if (ctx.mountedRef.current) report(ctx, `Moving to ${label} failed: ${String(error)}`)
    // The user switched libraries, so only the app can still say it.
    else ctx.onToast(`Moving ${track.file_name} to ${label} failed: ${String(error)}`)
  } finally {
    movingAcross = null
  }
}

// A move from another disk takes a while; pressing undo again must not run the same step twice.
let undoing = false

export async function undoLast(ctx: LibraryContext) {
  const { data, setStatus } = ctx
  // A rating or move replaces or renames the file; overlapping them on one file can leave two copies.
  if (undoing || data.ratingBusyRef.current || refusedWhileResolving(ctx)) return
  const [last] = ctx.undoStack
  if (!last) {
    setStatus('Nothing to undo.')
    return
  }
  if (!ctx.root) {
    setStatus(`Undo needs the ${LIBRARIES[ctx.libraryId].label} folder to be open.`)
    return
  }
  undoing = true
  data.ratingBusyRef.current = true
  let holding = true
  // Only once: after an early release, a rating or move started meanwhile may hold the ref.
  const release = () => {
    if (holding) data.ratingBusyRef.current = false
    holding = false
  }
  try {
    if ('rated' in last) {
      const { rated, index } = last
      await invoke('set_track_rating', { request: { path: rated.track.path, stars: 0 } })
      showLibraryStars(ctx, rated.track.path, 0)
      ctx.setUndoStack((stack) => stack.filter((entry) => entry !== last))
      data.setUnrated((current) => current && restoreUnrated(current, rated, index))
      data.recheckUnrated()
      data.setUnratedIndex(index)
      if (ctx.page === 'library') void data.loadLibrary()
      else data.recheckLibrary()
      report(ctx, `Undo: rating of ${rated.track.title || rated.track.file_name} removed`)
      return
    }
    if ('stars' in last) {
      await saveLibraryRating(ctx, last.path, last.stars)
      ctx.setUndoStack((stack) => stack.filter((entry) => entry !== last))
      report(ctx, `Undo: rating of ${fileNameFromPath(last.path)} restored`)
      return
    }
    const restoredName = fileNameFromPath(last.to_path)
    const moved = await invoke<boolean>('undo_move', { request: last })
    // The file is back, so it can be rated or moved while the lists reload.
    release()
    ctx.setUndoStack((stack) => stack.filter((entry) => entry !== last))
    if (!moved) {
      report(ctx, `Undo: ${restoredName} is no longer where it was moved to`)
      return
    }
    await data.refresh()
    ctx.appendAction({ label: 'Undone', detail: 'restored', trackPath: last.to_path, trackName: restoredName })
    ctx.showToast(`Undo: ${restoredName}`)
    setStatus(`Undo: ${restoredName} restored`)
  } catch (error) {
    setStatus(String(error))
  } finally {
    undoing = false
    release()
  }
}

/** True once the genre folder exists, so the caller can clear its input. */
export async function createGenre(ctx: LibraryContext, name: string) {
  const { data, setStatus } = ctx
  const genre = name.trim()
  if (!genre) {
    setStatus('Type a new genre name first.')
    return false
  }
  if (data.genres.some((entry) => entry.toLowerCase() === genre.toLowerCase())) {
    setStatus(`Genre already exists: ${genre}`)
    return false
  }
  try {
    await invoke('create_genre', { request: { root: ctx.root, genre } })
    data.setGenres((current) => [...current, genre].sort(byName))
    ctx.appendAction({ label: 'Genre created', detail: genre })
    report(ctx, `Created genre: ${genre}`)
    return true
  } catch (error) {
    setStatus(String(error))
    return false
  }
}

// Exports copy duplicates into rekordbox as they are, so that is when to point at them.
function warnDuplicates({ data: { duplicates, duplicatesCheck }, showToast }: LibraryContext) {
  if (duplicatesCheck !== 'done') showToast("Duplicates haven't been checked, so the export may contain some. See Duplicates (⌘3).")
  else if (duplicates.length)
    showToast(`${duplicates.length} duplicate track${duplicates.length > 1 ? 's' : ''} were exported as is. Resolve them under Duplicates (⌘3).`)
}

// Every export message names its library, so only a failure needs the name after a switch.
const sayExport = (ctx: LibraryContext, message: string, afterSwitch = message) =>
  ctx.mountedRef.current ? ctx.setStatus(message) : ctx.onToast(afterSwitch)

const sayExportFailed = (ctx: LibraryContext, error: unknown) =>
  sayExport(ctx, String(error), `${LIBRARIES[ctx.libraryId].label}: ${String(error)}`)

// The window stays usable during an export, so a second one has to be refused. Outside React, like `downloading`.
let exporting = false
const exportListeners = new Set<() => void>()
const setExporting = (running: boolean) => {
  exporting = running
  exportListeners.forEach((listener) => listener())
}
export const isExporting = () => exporting
export const subscribeExport = (listener: () => void) => {
  exportListeners.add(listener)
  return () => void exportListeners.delete(listener)
}

export async function exportXml(ctx: LibraryContext) {
  const { libraryId, root } = ctx
  if (exporting) return
  setExporting(true)
  try {
    const result = await invoke<{ folder_count: number; playlist_count: number; track_count: number; output_path: string }>('export_rekordbox_xml', {
      request: { library: libraryId, root, output_path: `${root}/rekordbox.xml` },
    })
    sayExport(
      ctx,
      `${LIBRARIES[libraryId].label} exported as XML: ${result.output_path} (${result.folder_count} folders, ${result.playlist_count} playlists, ${result.track_count} tracks)`,
    )
    warnDuplicates(ctx)
  } catch (error) {
    sayExportFailed(ctx, error)
  } finally {
    setExporting(false)
  }
}

export async function exportDb(ctx: LibraryContext) {
  const { libraryId, root } = ctx
  if (exporting) return
  setExporting(true)
  try {
    const result = await invoke<{
      playlist_count: number
      added_count: number
      existing_count: number
      deleted_count: number
      relocated_count: number
      removed_count: number
      favorite_count: number
      refused: string[]
    }>('export_rekordbox_db', { request: { library: libraryId, root } })
    sayExport(
      ctx,
      `${LIBRARIES[libraryId].label} written to rekordbox DB: ${result.added_count} added, ${result.existing_count} already there, ${result.playlist_count} playlists, ${result.favorite_count} alltime favs, ${result.deleted_count} stale playlists deleted, ${result.relocated_count} moved tracks relocated, ${result.removed_count} missing tracks removed` +
        (result.refused.length ? ` | refused: ${result.refused.join('; ')}` : ''),
    )
    warnDuplicates(ctx)
  } catch (error) {
    sayExportFailed(ctx, error)
  } finally {
    setExporting(false)
  }
}