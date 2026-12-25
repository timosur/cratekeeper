import { call, onMac, pickAudio, uploadFile } from '../shared/backend.ts'
import { askAboutConflict, type ConflictChoice } from './conflict.ts'
import type { LibraryContext, UndoStack } from './libraryContext'
import { inSets, artistNames, byName, fileNameFromPath, filterTracks, folderOf, indexWith, indexWithout, LIBRARIES, restoreUnrated, stillShown, type DuplicateCopy, type LibraryId, type TrackInfo } from '../shared/tracks.ts'

import type { SetDetails } from '../screens/sets/setViews'
import { movePosition } from './sets.ts'
import { followRename } from './player.ts'
import { relativePath } from './playlists.ts'

type MoveResult = { status: string; moved_to?: string }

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

const moveToTrash = (root: string, path: string) => call<MoveResult>('trash_track', { root, path })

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

const hasSet = ({ data }: LibraryContext, path: string) => !!data.sets?.some((set) => set.track.path === path)

/** Library and Sets screens: trashes any file of the library. */
export async function deleteLibraryTrack(ctx: LibraryContext, path: string) {
  const { data } = ctx
  const name = fileNameFromPath(path)
  if (data.ratingBusyRef.current || refusedWhileResolving(ctx) || refusedWhileMoving(ctx, path)) return
  try {
    const result = await moveToTrash(ctx.root, path)
    const movedTo = result.moved_to
    if (!movedTo) throw new Error(`Trash move returned: ${result.status}`)
    ctx.pushUndo({ from_path: movedTo, to_path: path })
    const now = shownNow(ctx).data
    now.setLibrary((current) => current && current.filter((entry) => entry.track.path !== path))
    if (hasSet(ctx, path)) {
      now.setSets((current) => current && current.filter((set) => set.track.path !== path))
      void now.loadSets()
    }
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
    if (result.moved_to) ctx.pushUndo({ from_path: result.moved_to, to_path: track.path })
    ctx.appendAction({ label: 'Moved to Trash', detail: result.moved_to || 'via delete action', trackPath: track.path, trackName: track.file_name })
    dropIncoming(ctx, track.path)
    report(ctx, `Moved to trash: ${track.file_name}`)
  } catch (error) {
    report(ctx, `${onMac ? 'Delete' : 'Trash'} failed: ${String(error)}`)
  }
}

/** Sort screen's Delete, or the phone's Trash. */
export async function trashFromSort(ctx: LibraryContext, track: TrackInfo, player: { hold: () => void }) {
  // Not unload: after a failed trash the track stays selected and has to play.
  player.hold()
  await deleteIncomingTrack(ctx, track)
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
    const send = (onConflict: ConflictChoice) =>
      call<MoveResult>('sort_track', { request: { library: libraryId, root, path: track.path, genre, year, on_conflict: onConflict } })
    let result = await send(null)
    if (result.status === 'conflict') {
      const choice = await askAboutConflict(track.file_name)
      if (!choice) {
        appendAction({ label: 'Skipped', trackPath: track.path, trackName: track.file_name })
        report(ctx, `Skipped: ${track.file_name}`)
        return
      }
      result = await send(choice)
    }
    if (result.moved_to) ctx.pushUndo({ from_path: result.moved_to, to_path: track.path })
    appendAction({ label: 'Moved to Genre', detail: genre, trackPath: track.path, trackName: track.file_name })
    showToast(`Moved: ${track.file_name} -> ${genre}`)
    dropIncoming(ctx, track.path)
    setStatus(`Moved: ${track.file_name} -> ${genre}`)
    // The file may now sit next to a same-named copy in another genre.
    void data.loadDuplicates()
  } catch (error) {
    // Also as a toast: on the phone the next track's "Loading audio…" takes the status line at once.
    report(ctx, String(error))
  }
}

const ratedMessage = (path: string, stars: number) =>
  stars ? `Rated ${fileNameFromPath(path)}: ${stars} star${stars > 1 ? 's' : ''}` : `Cleared rating: ${fileNameFromPath(path)}`

export async function rateIncomingTrack(ctx: LibraryContext, path: string, stars: number) {
  if (refusedWhileMoving(ctx, path)) return
  try {
    await call('set_track_rating', { request: { path, stars } })
    ctx.data.setTracks((current) => current.map((track) => (track.path === path ? { ...track, rating: stars } : track)))
    ctx.setStatus(ratedMessage(path, stars))
  } catch (error) {
    report(ctx, String(error))
  }
}

function showLibraryStars({ data }: LibraryContext, path: string, stars: number) {
  data.setLibrary((current) => current && current.map((entry) => (entry.track.path === path ? { ...entry, track: { ...entry.track, rating: stars } } : entry)))
}

/** Saves a sorted track's stars, shows them in its Library row and reads the lists that carry ratings again. */
async function saveLibraryRating(ctx: LibraryContext, path: string, stars: number) {
  const { data } = ctx
  await call('set_track_rating', { request: { path, stars } })
  showLibraryStars(ctx, path, stars)
  if (hasSet(ctx, path)) {
    data.setSets((current) => current && current.map((set) => (set.track.path === path ? { ...set, track: { ...set.track, rating: stars } } : set)))
    void data.loadSets()
  }
  void data.loadLibrary()
  void data.loadUnrated()
  void data.loadDuplicates()
}

/** Library and Sets screens: rates any sorted MP3 or set; 0 stars clears the rating. */
export async function rateLibraryTrack(ctx: LibraryContext, path: string, stars: number) {
  const { library, ratingBusyRef } = ctx.data
  const previous = (library?.find((entry) => entry.track.path === path) ?? ctx.data.sets?.find((set) => set.track.path === path))?.track.rating
  if (previous === undefined || ratingBusyRef.current || refusedWhileMoving(ctx, path)) return
  ratingBusyRef.current = true
  try {
    await saveLibraryRating(ctx, path, stars)
    ctx.pushUndo({ path, stars: previous })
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
    await call('set_track_rating', { request: { path, stars } })
    showLibraryStars(ctx, path, stars)
    setUnrated((current) => current && current.filter((copy) => copy.track.path !== path))
    recheckUnrated()
    recheckLibrary()
    setUnratedIndex(unratedPos)
    ctx.pushUndo({ rated: unratedCopy, index: unratedPos })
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
    const { moved_to: movedTo } = await call<{ moved_to: string }>('move_to_incoming', { root: ctx.root, path })
    ctx.pushUndo({ from_path: movedTo, to_path: path })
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

type Resolved = { moves: { from_path: string; to_path: string }[]; error: string | null }

/** Keeps one copy and trashes the rest; with targetGenre the kept copy then moves to that genre. */
export async function keepDuplicate(ctx: LibraryContext, group: DuplicateCopy[], keep: DuplicateCopy, targetGenre?: string) {
  if (resolving) return
  resolving = true
  try {
    document.querySelectorAll('audio').forEach((audio) => audio.pause())
    let resolved: Resolved
    try {
      resolved = await call<Resolved>('resolve_duplicate', {
        request: { library: ctx.libraryId, root: ctx.root, paths: group.map((copy) => copy.track.path), keep: keep.track.path, target_genre: targetGenre ?? null },
      })
    } catch (error) {
      // Refused before anything changed; the message says why.
      report(ctx, String(error))
      await ctx.data.loadDuplicates()
      return
    }
    resolved.moves.forEach(ctx.pushUndo)
    if (resolved.error) throw resolved.error
    const name = keep.track.title || keep.track.file_name
    const trashed = group.length - 1
    const keptIn = folderOf(targetGenre || keep.genre, keep.year)
    ctx.appendAction({ label: 'Duplicate resolved', detail: `kept ${keptIn}`, trackPath: keep.track.path, trackName: name })
    const left = (await ctx.data.loadDuplicates())?.length
    const message = `Resolved: ${name} ${targetGenre ? 'moved to' : 'kept in'} ${keptIn}, ${trashed} cop${trashed > 1 ? 'ies' : 'y'} moved to trash`
    // The status line keeps saying why the check failed.
    if (left === undefined) ctx.showToast(message)
    else report(ctx, message + (left ? ` · ${left} left` : ' · all duplicates resolved'))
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

type ScanResult = { tracks: TrackInfo[]; genres: string[]; can_undo: boolean }

// Only the answer to the read started last counts, so what the others asked for waits here for it.
let rereads = 0
let listsWanted = false
let trackWanted: string | undefined

/**
 * On the phone: reads the open folder again, and with `lists` the sorted ones too. The shown track stays
 * while it is listed; `wanted` is shown instead if it is.
 */
export async function reread(lists = true, wanted?: string) {
  listsWanted ||= lists
  trackWanted = wanted ?? trackWanted
  const root = onScreen?.listViewRef.current.root
  if (!root) return
  const read = ++rereads
  const found = await call<ScanResult>('scan_library', { request: { root } })
  const ctx = onScreen
  if (read !== rereads || !ctx || ctx.listViewRef.current.root !== root) return
  const { search, sortMode } = ctx.listViewRef.current
  const shown = ctx.shownTracksRef.current
  const next = filterTracks(found.tracks, search, sortMode)
  const selected = shown[Math.min(ctx.data.selectedIndex, shown.length - 1)]?.path ?? null
  const keep = next.some((track) => track.path === trackWanted) ? trackWanted : stillShown(shown, selected, next)
  trackWanted = undefined
  ctx.data.setSelectedIndex(Math.max(0, next.findIndex((track) => track.path === keep)))
  ctx.data.setTracks(found.tracks)
  ctx.data.setGenres(found.genres)
  ctx.data.setCanUndo(found.can_undo)
  ctx.shownTracksRef.current = next
  if (!listsWanted) return
  listsWanted = false
  void ctx.data.loadLibrary()
  void ctx.data.loadSets()
  void ctx.data.loadUnrated()
  void ctx.data.loadDuplicates()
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

export type PhoneChange = { library: LibraryId; gone: string | null; arrived: TrackInfo | null; sorted: boolean }

/** Shows what a phone did in the open library; the selection stays unless that track left. */
export function showPhoneChange({ library, gone, arrived, sorted }: PhoneChange) {
  reading.forEach((during) => during.push({ gone, arrived }))
  const ctx = onScreen
  if (!ctx || ctx.libraryId !== library) return
  const { root } = ctx.listViewRef.current
  if (!root) return
  const incoming = !!(gone ?? arrived?.path)?.startsWith(`${root}/`)
  if (!incoming && !sorted) return
  // A track that is already listed was only rated, which the sorted lists don't show.
  const rated = incoming && ctx.shownTracksRef.current.some((track) => track.path === arrived?.path)
  if (incoming && gone) dropIncoming(ctx, gone)
  // Also reads the Library screen's list.
  if (incoming && arrived) showAdded(ctx, [arrived])
  else void ctx.data.loadLibrary()
  if (sorted || !rated) {
    void ctx.data.loadUnrated()
    void ctx.data.loadDuplicates()
  }
  if (sorted) {
    void ctx.data.loadGenres()
    // A set was rated, or that taken back.
    void ctx.data.loadSets()
  }
}

/** A phone made, changed or removed a draft; Add vinyl reads its own list. */
export function showPhoneDrafts(library: string) {
  const ctx = onScreen
  if (ctx && ctx.libraryId === library && ctx.listViewRef.current.root) void ctx.data.loadDraftCount()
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

type Added = { added: TrackInfo[]; present: string[]; failed: string[] }

// The file on its way from a phone. Outside React, like `downloading`.
let sending: { number: number; total: number; name: string; part: number } | null = null
const sendingListeners = new Set<() => void>()
const setSending = (file: typeof sending) => {
  sending = file
  sendingListeners.forEach((listener) => listener())
}
export const currentSending = () => sending
export const subscribeSending = (listener: () => void) => {
  sendingListeners.add(listener)
  return () => void sendingListeners.delete(listener)
}

/** Sends a phone's files one after the other; one that fails is named and the next one follows. */
async function sendFiles(root: string, files: File[]): Promise<Added> {
  const added: TrackInfo[] = []
  const failed: string[] = []
  for (const [index, file] of files.entries()) {
    const now = { number: index + 1, total: files.length, name: file.name, part: 0 }
    setSending(now)
    try {
      added.push(await uploadFile<TrackInfo>(root, file, (part) => setSending({ ...now, part })))
    } catch (error) {
      failed.push(`${file.name}: ${String(error)}`)
    }
  }
  setSending(null)
  return { added, present: [], failed }
}

function addedSetsMessage(added: number, present: string[], failed: string[]) {
  const sentences = present.map((name) => `${name} is already in this library.`)
  if (added || failed.length) {
    const failures = failed.length ? `, ${failed.length} failed: ${failed.join('; ')}` : ''
    sentences.unshift(`Added ${added} set${added === 1 ? '' : 's'}${failures}.`)
  }
  return sentences.join(' ')
}

// Whether "Add sets" is copying. Outside React: a long recording takes a moment, also after a change of screen.
let addingSets = false
const setAddListeners = new Set<() => void>()
const setAddingSets = (busy: boolean) => {
  addingSets = busy
  setAddListeners.forEach((listener) => listener())
}
export const currentSetAdd = () => addingSets
export const subscribeSetAdd = (listener: () => void) => {
  setAddListeners.add(listener)
  return () => void setAddListeners.delete(listener)
}

/** Sets screen, on the Mac: copies picked recordings into `01 Sets`. */
export async function addSets(ctx: LibraryContext) {
  const say = (message: string) => reportOrToast(ctx, message)
  // A second pick while one copies would add the files twice.
  if (addingSets) return
  try {
    const picked = await pickAudio({ title: 'Add sets', extensions: ['mp3'] })
    if (!picked || addingSets) return
    setAddingSets(true)
    const { added, present, failed } = await call<Added>('add_sets', { root: ctx.root, paths: picked })
    say(addedSetsMessage(added.length, present, failed))
    void shownNow(ctx).data.loadSets()
  } catch (error) {
    say(`Adding sets failed: ${String(error)}`)
  }
  setAddingSets(false)
}

// The set being saved. Outside React: rewriting a long recording takes a moment, also after a change of screen.
let savingSet: string | null = null
const setSaveListeners = new Set<() => void>()
const setSavingSet = (path: string | null) => {
  savingSet = path
  setSaveListeners.forEach((listener) => listener())
}
export const currentSetSave = () => savingSet
export const subscribeSetSave = (listener: () => void) => {
  setSaveListeners.add(listener)
  return () => void setSaveListeners.delete(listener)
}

/** Writes a set's details and files it by date; true once saved. */
export async function saveSet(ctx: LibraryContext, path: string, details: SetDetails) {
  const { ratingBusyRef } = ctx.data
  if (savingSet !== null || ratingBusyRef.current || refusedWhileResolving(ctx)) return false
  setSavingSet(path)
  // A rating, delete or undo of the file meanwhile would act on a name that is about to change.
  ratingBusyRef.current = true
  try {
    const saved = await call<string>('save_set', { root: ctx.root, path, details })
    // The details stay in the file, so only a new name or place is worth undoing.
    if (saved !== path) {
      ctx.pushUndo({ from_path: saved, to_path: path })
      movePosition(localStorage, relativePath(ctx.root, path), relativePath(ctx.root, saved))
    }
    // Also with the same path the file was replaced: the player loads it again, with its new name.
    followRename(path, { path: saved, label: details.name, title: details.name, artist: details.players })
    reportOrToast(ctx, `Saved ${fileNameFromPath(saved)}`)
    return true
  } catch (error) {
    // `save_set` writes the tags before it moves: then the file was replaced where it is.
    if (String(error).startsWith('The details are saved, but')) followRename(path, { path })
    reportOrToast(ctx, String(error))
    return false
  } finally {
    ratingBusyRef.current = false
    setSavingSet(null)
    // Also after a failure: the file may be gone, or hold the new details already.
    void shownNow(ctx).data.loadSets()
  }
}

/** Get music: copies picked audio files into the incoming folder. */
export async function addFiles(ctx: LibraryContext, incomingName: string) {
  const say = (message: string) => reportOrToast(ctx, message)
  // A second batch from a phone would mix up what is said of the first.
  if (sending) return
  try {
    const picked = await pickAudio()
    if (!picked) return
    const paths = picked.filter((entry) => typeof entry === 'string')
    const { added, present, failed } = paths.length === picked.length ? await call<Added>('add_files', { root: ctx.root, paths }) : await sendFiles(ctx.root, picked as File[])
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
    const { moved_to: movedTo } = await call<{ moved_to: string }>('move_to_other_library', {
      library: ctx.libraryId,
      root: ctx.root,
      otherRoot: localStorage.getItem(rootKey),
      path: track.path,
    })
    ctx.pushUndo({ from_path: movedTo, to_path: track.path })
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

export async function undoLast(ctx: LibraryContext & UndoStack) {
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
      await call('set_track_rating', { request: { path: rated.track.path, stars: 0 } })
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
    const moved = await call<boolean>('undo_move', { request: last })
    // The file is back, so it can be rated or moved while the lists reload.
    release()
    ctx.setUndoStack((stack) => stack.filter((entry) => entry !== last))
    if (!moved) {
      report(ctx, `Undo: ${restoredName} is no longer where it was moved to`)
      return
    }
    // A set that was renamed may be the one in the player.
    if (inSets(ctx.root, last.from_path)) followRename(last.from_path, { path: last.to_path })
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

/** The phone's Undo: the Mac knows what the step was. */
export async function undoFromPhone(ctx: LibraryContext) {
  const { data, libraryId } = ctx
  if (undoing || data.ratingBusyRef.current || refusedWhileResolving(ctx)) return
  undoing = true
  data.ratingBusyRef.current = true
  try {
    const { path } = await call<{ path: string }>('undo', { library: libraryId })
    const restored = `Undo: ${fileNameFromPath(path)} restored`
    // The step is taken back either way: a second tap would take back the one below it.
    const failed = await reread(true, path).then(
      () => '',
      (error: unknown) => `, but reading the lists failed: ${String(error)}`,
    )
    report(ctx, restored + failed)
  } catch (error) {
    report(ctx, String(error))
  } finally {
    undoing = false
    data.ratingBusyRef.current = false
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
    await call('create_genre', { request: { root: ctx.root, genre } })
    data.setGenres((current) => [...current.filter((entry) => entry !== genre), genre].sort(byName))
    ctx.appendAction({ label: 'Genre created', detail: genre })
    report(ctx, `Created genre: ${genre}`)
    return true
  } catch (error) {
    report(ctx, String(error))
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
    const result = await call<{ folder_count: number; playlist_count: number; track_count: number; output_path: string }>('export_rekordbox_xml', {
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
    const result = await call<{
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