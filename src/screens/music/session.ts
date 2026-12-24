// Loading a playlist and looking up what the library lacks on Bandcamp. No React, so it can be tested on its own.

import { invoke } from '@tauri-apps/api/core'
import { artistNames } from '../../shared/tracks.ts'
import { sameTrack, withoutVersion } from './match.ts'

type Track = { artists: string; title: string; duration_seconds: number }
type Playlist = { name: string; tracks: Track[]; capped: boolean; total: number | null }
type Hit = { title: string; artist: string; url: string | null }
type FolderOf = (track: Track) => string | undefined

type State = {
  playlist: Playlist | null
  isLoading: boolean
  /** The matching Bandcamp page, by place in the playlist. */
  links: (string | undefined)[]
  checking: { done: number; total: number } | null
  /** Why the lookups stopped. */
  stopped: string | null
}

export function createSession() {
  let state: State = { playlist: null, isLoading: false, links: [], checking: null, stopped: null }
  const listeners = new Set<() => void>()
  const set = (change: Partial<State>) => {
    state = { ...state, ...change }
    listeners.forEach((listener) => listener())
  }
  let latestLoad = 0
  let open = true
  let folderOf: FolderOf | null = null
  // Places still to look up, fixed once per playlist: what leaves the library later brings no new request.
  let queue: number[] | null = null
  let total = 0
  let running: Playlist | null = null

  const lookUp = async () => {
    const { playlist } = state
    if (!open || !playlist || !folderOf || state.stopped !== null || running === playlist) return
    if (!queue) {
      const owned = folderOf
      queue = playlist.tracks.flatMap((track, index) => (owned(track) ? [] : [index]))
      total = queue.length
    }
    const todo = queue
    running = playlist
    // Another playlist or a closed session makes this run, and its late answers, outdated.
    const current = () => open && state.playlist === playlist
    while (current() && todo.length) {
      const index = todo[0]!
      const track = playlist.tracks[index]!
      set({ checking: { done: total - todo.length, total } })
      if (!folderOf(track)) {
        try {
          const hits = await invoke<Hit[]>('bandcamp_search', { query: `${artistNames(track.artists)[0]} ${withoutVersion(track.title)}` })
          if (!current()) break
          const links = [...state.links]
          links[index] = hits.find((hit) => hit.url && sameTrack(track, hit))?.url ?? undefined
          set({ links })
        } catch (error) {
          if (current()) set({ stopped: String(error), checking: null })
          break
        }
      }
      todo.shift()
    }
    if (running === playlist) running = null
    if (current() && !todo.length) set({ checking: null })
  }

  return {
    subscribe: (listener: () => void) => {
      listeners.add(listener)
      return () => void listeners.delete(listener)
    },
    snapshot: () => state,
    /** True once this playlist is listed; false when a newer load has taken over. Throws if it failed, keeping the listed one. */
    load: async (link: string) => {
      const load = ++latestLoad
      set({ isLoading: true })
      try {
        const playlist = await invoke<Playlist>('load_playlist', { link })
        if (load !== latestLoad) return false
        queue = null
        set({ playlist, isLoading: false, links: [], checking: null, stopped: null })
        void lookUp()
        return true
      } catch (error) {
        if (load !== latestLoad) return false
        set({ isLoading: false })
        throw error
      }
    },
    /** null while the library has not been read. */
    setLibrary: (next: FolderOf | null) => {
      folderOf = next
      return lookUp()
    },
    resume: () => {
      set({ stopped: null })
      return lookUp()
    },
    open: () => {
      open = true
    },
    close: () => {
      open = false
    },
  }
}
