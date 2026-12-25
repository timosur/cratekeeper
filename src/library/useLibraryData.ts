import { call } from '../shared/backend.ts'
import { useRef, useState } from 'react'
import type { LibraryTrack } from '../screens/LibraryPage'
import type { SetStatus } from './libraryContext'
import { readWithPhoneChanges } from './libraryActions'
import { checkFailedMessage, openOtherFolder, takeLatest, withoutCheckFailure, type DuplicateCopy, type LibraryId, type TrackInfo } from '../shared/tracks'

// `can_undo` is only in a phone's answer.
type ScanResult = { tracks: TrackInfo[]; genres: string[]; incoming_path: string; can_undo?: boolean }

/** What was read from the open library: incoming tracks, genres, all MP3s, duplicates and unrated tracks. */
export function useLibraryData(libraryId: LibraryId, root: string, setStatus: SetStatus) {
  const [tracks, setTracks] = useState<TrackInfo[]>([])
  const [draftCount, setDraftCount] = useState(0)
  const [genres, setGenres] = useState<string[]>([])
  const [canUndo, setCanUndo] = useState(false)
  const [selectedIndex, setSelectedIndex] = useState(0)
  const [library, setLibrary] = useState<LibraryTrack[] | null>(null)
  const libraryLoadRef = useRef({ latest: 0, pending: false })
  // null until the first check is done
  const [duplicatesFound, setDuplicates] = useState<DuplicateCopy[][] | null>(null)
  const [duplicatesError, setDuplicatesError] = useState<string | null>(null)
  const duplicatesLoadRef = useRef({ root: '', current: 0 })
  // null until the first check is done
  const [unratedFound, setUnrated] = useState<DuplicateCopy[] | null>(null)
  const unratedLoadRef = useRef({ latest: 0, pending: false })
  const [unratedIndex, setUnratedIndex] = useState(0)
  const ratingBusyRef = useRef(false)

  const loadLibrary = async (rootPath = root) => {
    const load = ++libraryLoadRef.current.latest
    libraryLoadRef.current.pending = true
    try {
      const found = await call<LibraryTrack[]>('library_mp3s', { request: { root: rootPath } })
      // A newer load or a delete makes this answer outdated.
      if (load !== libraryLoadRef.current.latest) return
      libraryLoadRef.current.pending = false
      setLibrary(found)
    } catch (error) {
      if (load === libraryLoadRef.current.latest) libraryLoadRef.current.pending = false
      setStatus(`Reading the library failed: ${String(error)}`, 'library')
    }
  }

  // Likewise for a library read; without one there is nothing to repeat, and reading every tag is slow.
  const recheckLibrary = () => {
    if (libraryLoadRef.current.pending) void loadLibrary()
  }

  const loadUnrated = async (rootPath = root) => {
    const load = ++unratedLoadRef.current.latest
    unratedLoadRef.current.pending = true
    try {
      const found = await call<DuplicateCopy[]>('find_unrated', { request: { library: libraryId, root: rootPath } })
      if (load !== unratedLoadRef.current.latest) return
      unratedLoadRef.current.pending = false
      setUnrated(found)
    } catch (error) {
      if (load !== unratedLoadRef.current.latest) return
      unratedLoadRef.current.pending = false
      setStatus(`Missing rating check failed: ${String(error)}`, 'unrated')
    }
  }

  // A check that is still running may have read the file before its rating changed.
  const recheckUnrated = () => {
    if (unratedLoadRef.current.pending) void loadUnrated()
  }

  const loadDuplicates = async (rootPath = root) => {
    // An action that started before another folder was opened.
    if (rootPath !== duplicatesLoadRef.current.root) return undefined
    setDuplicatesError(null)
    try {
      const check = call<DuplicateCopy[][]>('find_duplicates', { request: { library: libraryId, root: rootPath } })
      return await takeLatest(duplicatesLoadRef.current, check, (groups, error) => {
        if (!groups) return setDuplicatesError(String(error))
        setDuplicates(groups)
        setStatus(withoutCheckFailure, 'duplicates')
      })
    } catch (error) {
      setStatus(checkFailedMessage(String(error)), 'duplicates')
      return undefined
    }
  }

  /** For a genre made elsewhere; unlike `refresh`, the list and the selected track stay. */
  const loadGenres = async (rootPath = root) => {
    try {
      const result = await call<ScanResult>('scan_library', { request: { root: rootPath } })
      // Another folder may have been opened meanwhile.
      if (rootPath === duplicatesLoadRef.current.root) setGenres(result.genres)
    } catch (error) {
      setStatus(`Reading the library failed: ${String(error)}`, 'sort')
    }
  }

  const loadDraftCount = async (rootPath: string) => {
    try {
      setDraftCount((await call<unknown[]>('vinyl_list_drafts', { root: rootPath })).length)
    } catch (error) {
      setStatus(String(error), 'vinyl')
    }
  }

  /** `opened` is the folder to read from now on; without it the open one is read again. */
  const refresh = async (opened?: string) => {
    const rootPath = opened ?? root
    // The list of the folder open before must not stay, also if reading this one fails.
    if (opened !== undefined && openOtherFolder(duplicatesLoadRef.current, opened)) {
      setDuplicates(null)
      setDuplicatesError(null)
      setStatus(withoutCheckFailure, 'duplicates')
    }
    // Started first, so that it also runs, or says why not, when the scan fails.
    const duplicatesChecked = loadDuplicates(rootPath)
    // Waited for also when the scan fails, so that the caller reports after the check has.
    try {
      const result = await readWithPhoneChanges(rootPath, () => call<ScanResult>('scan_library', { request: { root: rootPath } }))
      setTracks(result.tracks)
      setGenres(result.genres)
      setCanUndo(!!result.can_undo)
      setSelectedIndex(0)
      void loadLibrary(rootPath)
      void loadUnrated(rootPath)
      void loadDraftCount(rootPath)
    } finally {
      await duplicatesChecked
    }
  }

  const unrated = unratedFound ?? []
  const unratedPos = Math.min(unratedIndex, unrated.length - 1)
  return {
    tracks,
    setTracks,
    draftCount,
    setDraftCount,
    loadDraftCount: () => loadDraftCount(root),
    genres,
    setGenres,
    canUndo,
    setCanUndo,
    selectedIndex,
    setSelectedIndex,
    library,
    setLibrary,
    loadLibrary,
    recheckLibrary,
    duplicates: duplicatesFound ?? [],
    /** Why the first check of this folder failed. */
    duplicatesError: duplicatesFound ? null : duplicatesError,
    /** Of the first check: once one has answered, a later failure keeps its list. */
    duplicatesCheck: duplicatesFound ? ('done' as const) : duplicatesError !== null ? ('failed' as const) : ('running' as const),
    loadDuplicates,
    loadGenres,
    unrated,
    unratedChecked: unratedFound !== null,
    unratedPos,
    unratedCopy: unrated[unratedPos],
    setUnrated,
    setUnratedIndex,
    loadUnrated,
    recheckUnrated,
    ratingBusyRef,
    refresh,
  }
}

export type LibraryData = ReturnType<typeof useLibraryData>
