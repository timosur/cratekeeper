import { invoke } from '@tauri-apps/api/core'
import { useRef, useState } from 'react'
import type { LibraryTrack } from '../screens/LibraryPage'
import type { SetStatus } from './libraryContext'
import type { DuplicateCopy, LibraryId, TrackInfo } from '../shared/tracks'

type ScanResult = { tracks: TrackInfo[]; genres: string[]; incoming_path: string }

/** What was read from the open library: incoming tracks, genres, all MP3s, duplicates and unrated tracks. */
export function useLibraryData(libraryId: LibraryId, root: string, setStatus: SetStatus) {
  const [tracks, setTracks] = useState<TrackInfo[]>([])
  const [draftCount, setDraftCount] = useState(0)
  const [genres, setGenres] = useState<string[]>([])
  const [selectedIndex, setSelectedIndex] = useState(0)
  const [library, setLibrary] = useState<LibraryTrack[] | null>(null)
  const libraryLoadRef = useRef({ latest: 0, pending: false })
  const [duplicates, setDuplicates] = useState<DuplicateCopy[][]>([])
  // null until the first check is done
  const [unratedFound, setUnrated] = useState<DuplicateCopy[] | null>(null)
  const unratedLoadRef = useRef({ latest: 0, pending: false })
  const [unratedIndex, setUnratedIndex] = useState(0)
  const ratingBusyRef = useRef(false)

  const loadLibrary = async (rootPath = root) => {
    const load = ++libraryLoadRef.current.latest
    libraryLoadRef.current.pending = true
    try {
      const found = await invoke<LibraryTrack[]>('library_mp3s', { request: { root: rootPath } })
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
      const found = await invoke<DuplicateCopy[]>('find_unrated', { request: { library: libraryId, root: rootPath } })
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
    try {
      const groups = await invoke<DuplicateCopy[][]>('find_duplicates', { request: { library: libraryId, root: rootPath } })
      setDuplicates(groups)
      return groups
    } catch (error) {
      setStatus(`Duplicate check failed: ${String(error)}`, 'duplicates')
      return undefined
    }
  }

  const loadDraftCount = async (rootPath: string) => {
    try {
      setDraftCount((await invoke<unknown[]>('vinyl_list_drafts', { root: rootPath })).length)
    } catch (error) {
      setStatus(String(error), 'vinyl')
    }
  }

  const refresh = async (rootPath = root) => {
    const result = await invoke<ScanResult>('scan_library', { request: { root: rootPath } })
    setTracks(result.tracks)
    setGenres(result.genres)
    setSelectedIndex(0)
    void loadLibrary(rootPath)
    void loadUnrated(rootPath)
    void loadDraftCount(rootPath)
    await loadDuplicates(rootPath)
  }

  const unrated = unratedFound ?? []
  const unratedPos = Math.min(unratedIndex, unrated.length - 1)
  return {
    tracks,
    setTracks,
    draftCount,
    setDraftCount,
    genres,
    setGenres,
    selectedIndex,
    setSelectedIndex,
    library,
    setLibrary,
    loadLibrary,
    recheckLibrary,
    duplicates,
    loadDuplicates,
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
