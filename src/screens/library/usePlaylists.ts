import { call } from '../../shared/backend.ts'
import { useCallback, useEffect, useRef, useState } from 'react'
import type { SetStatus } from '../../shared/TrackRow'
import { addTrack, createPlaylist, createPlaylistWith, deletePlaylist, moveTrack, readPlaylists, removeTrack, renamePlaylist, savePlaylists, type Playlist, type PlaylistState } from '../../library/playlists'

type Read = PlaylistState & { root: string; error: string | null; loaded: boolean }

/** The open library's playlists. Nothing is written until the user changes one; changes are saved one after the other. */
export function usePlaylists(root: string, setStatus: SetStatus) {
  const [read, setRead] = useState<Read>({ root, revision: 0, playlists: [], error: null, loaded: false })
  const latest = useRef(read)
  const rootRef = useRef(root)
  rootRef.current = root
  const queue = useRef<Promise<unknown>>(Promise.resolve())
  const show = useCallback((next: Read) => {
    latest.current = next
    setRead(next)
  }, [])

  const reload = useCallback(async () => {
    const at = root
    try {
      const state = await readPlaylists(call, at)
      if (at === rootRef.current) show({ ...state, root: at, error: null, loaded: true })
    } catch (error) {
      if (at === rootRef.current) show({ root: at, revision: 0, playlists: [], error: String(error), loaded: true })
    }
  }, [root, show])

  useEffect(() => {
    if (root) void reload()
  }, [root, reload])

  const mine = read.root === root
  const playlists = mine ? read.playlists : []

  /** Saves what `build` makes of the list as it is when this change's turn comes. */
  const change = useCallback(
    (build: (list: Playlist[]) => { playlists: Playlist[]; message?: string; error?: string }) => {
      queue.current = queue.current.then(async () => {
        const before = latest.current
        if (before.root !== root || before.error) return setStatus(before.error ?? '')
        const made = build(before.playlists)
        if (made.error) return setStatus(made.error)
        if (made.playlists === before.playlists) return made.message && setStatus(made.message)
        const saved = await savePlaylists(call, root, before, made.playlists)
        if (root === rootRef.current) show({ ...saved.state, root, error: null, loaded: true })
        setStatus(saved.error ?? made.message ?? '')
      })
    },
    [root, setStatus, show],
  )

  return {
    playlists,
    error: mine ? read.error : null,
    loaded: mine && read.loaded,
    reload,
    create: (name: string) => change((list) => createPlaylist(list, name)),
    createWith: (name: string, tracks: string[], of: number) => change((list) => createPlaylistWith(list, name, tracks, of)),
    rename: (from: string, name: string) => change((list) => renamePlaylist(list, from, name)),
    remove: (name: string) => change((list) => ({ playlists: deletePlaylist(list, name) })),
    add: (name: string, rel: string) => change((list) => addTrack(list, name, rel)),
    removeAt: (name: string, index: number) => change((list) => ({ playlists: removeTrack(list, name, index) })),
    move: (name: string, index: number, by: -1 | 1) => change((list) => ({ playlists: moveTrack(list, name, index, by) })),
  }
}
