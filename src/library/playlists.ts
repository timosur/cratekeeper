// The user's playlists of a library: every change is a function on the list, saved whole with the revision it was read at.
// No React or Tauri, so it can be tested on its own.

export type Playlist = { name: string; tracks: string[] }
export type PlaylistState = { revision: number; playlists: Playlist[] }
type Call = <T>(command: string, args: Record<string, unknown>) => Promise<T>
/** A changed list, or why it was refused. */
type Change = { playlists: Playlist[]; message?: string; error?: string }

export const MISSING = 'Not in the library any more'
export const deleteQuestion = (name: string) => `Delete playlist ${name}? The tracks stay in the library.`
export const NO_PLAYLISTS = 'No playlists yet.'
const BAD_NAME = 'Name a playlist with 1 to 100 characters, without / or \\.'
const STALE = 'changed on another device'

const same = (a: string, b: string) => a.toLowerCase() === b.toLowerCase()
const taken = (list: Playlist[], name: string) => list.find((playlist) => same(playlist.name, name))
const refused = (list: Playlist[], error: string): Change => ({ playlists: list, error })

/** A track's path below the library's root; on a phone the root is the library's made-up folder. */
export const relativePath = (root: string, path: string) => path.slice(root.length + 1)

function checkedName(list: Playlist[], raw: string, own?: string) {
  const name = raw.trim()
  if (!name || Array.from(name).length > 100 || /[/\\]/.test(name)) return { error: BAD_NAME }
  const other = taken(list, name)
  return other && other.name !== own ? { error: `A playlist named ${other.name} already exists.` } : { name }
}

export function createPlaylist(list: Playlist[], raw: string): Change {
  const { name, error } = checkedName(list, raw)
  return name === undefined ? refused(list, error) : { playlists: [...list, { name, tracks: [] }] }
}

/** A new playlist with `tracks` in their order, each once; `of` is how many there were to save. */
export function createPlaylistWith(list: Playlist[], raw: string, tracks: string[], of: number): Change {
  const { name, error } = checkedName(list, raw)
  if (name === undefined) return refused(list, error)
  const kept = [...new Set(tracks)]
  return { playlists: [...list, { name, tracks: kept }], message: `Saved ${kept.length} of ${of} tracks as playlist ${name}.` }
}

export function renamePlaylist(list: Playlist[], from: string, raw: string): Change {
  const { name, error } = checkedName(list, raw, from)
  return name === undefined ? refused(list, error) : { playlists: list.map((playlist) => (playlist.name === from ? { ...playlist, name } : playlist)) }
}

export const deletePlaylist = (list: Playlist[], name: string) => list.filter((playlist) => playlist.name !== name)

const edit = (list: Playlist[], name: string, change: (tracks: string[]) => string[]) =>
  list.map((playlist) => (playlist.name === name ? { ...playlist, tracks: change(playlist.tracks) } : playlist))

/** Adds a track at the end, unless the playlist holds it already. */
export function addTrack(list: Playlist[], name: string, rel: string): Change {
  if (taken(list, name)?.tracks.includes(rel)) return { playlists: list, message: `Already in ${name}.` }
  return { playlists: edit(list, name, (tracks) => [...tracks, rel]), message: `Added to ${name}.` }
}

export const removeTrack = (list: Playlist[], name: string, index: number) => edit(list, name, (tracks) => tracks.filter((_, at) => at !== index))

/** `by` is -1 to move up and 1 to move down; at either end nothing moves. */
export const moveTrack = (list: Playlist[], name: string, index: number, by: -1 | 1) =>
  edit(list, name, (tracks) => {
    const to = index + by
    if (to < 0 || to >= tracks.length) return tracks
    const moved = [...tracks]
    ;[moved[index], moved[to]] = [moved[to]!, moved[index]!]
    return moved
  })

export type PlaylistEntry = { rel: string; path: string; missing: boolean }

/** An entry is missing when no library track has its path, and shows normally again once one has. */
export const entriesOf = (playlist: Playlist, root: string, known: { has: (path: string) => boolean }): PlaylistEntry[] =>
  playlist.tracks.map((rel) => ({ rel, path: `${root}/${rel}`, missing: !known.has(`${root}/${rel}`) }))

/** The entries the library has; a missing one is left out of the queue. */
export const playableEntries = <T>(entries: PlaylistEntry[], byPath: { get: (path: string) => T | undefined }): T[] => entries.flatMap((entry) => byPath.get(entry.path) ?? [])

export const readPlaylists = (call: Call, root: string) => call<PlaylistState>('playlists_load', { root })

/**
 * Saves `next` on top of what was read. A refusal because another device saved meanwhile reads again,
 * so the screen shows what is there now; the message says to try once more.
 */
export async function savePlaylists(call: Call, root: string, read: PlaylistState, next: Playlist[]): Promise<{ state: PlaylistState; error?: string }> {
  try {
    return { state: await call<PlaylistState>('playlists_save', { root, revision: read.revision, playlists: next }) }
  } catch (error) {
    const message = String(error)
    if (!message.includes(STALE)) return { state: read, error: message }
    return { state: await readPlaylists(call, root).catch(() => read), error: message }
  }
}
