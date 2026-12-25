// What Library lists in each view, without React so it can be tested on its own.
import type { QueueItem } from '../../library/queue.ts'

/** `location` is the folder below the root: "Genre/Year", in Commercial "Genre", or the incoming folder. */
export type LibraryTrack = {
  location: string
  track: { path: string; file_name: string; title?: string; artist?: string; album?: string; bpm?: string; musical_key?: string; duration_seconds?: number; rating: number; created_epoch?: number }
}

export type Entry = LibraryTrack & { genre: string; year: string; text: string }
export type View = 'genre' | 'recent' | 'playlists'

export const RECENT_LIMIT = 100
export const PAGE_SIZE = 10

export const withFolders = (entry: LibraryTrack, hasYears: boolean): Entry => {
  const [genre, year = ''] = entry.location.split('/')
  const { file_name, artist, title, album } = entry.track
  return {
    ...entry,
    genre: genre || 'Library root',
    year: hasYears && /^\d{4}$/.test(year) ? year : '',
    text: [entry.location, file_name, artist, title, album].join(' ').toLowerCase(),
  }
}

export function groupByGenre(entries: Entry[], genre: string, year: string, query: string) {
  const groups = new Map<string, Entry[]>()
  for (const entry of entries) {
    if ((genre && entry.genre !== genre) || (year && entry.year !== year) || !entry.text.includes(query)) continue
    const group = groups.get(entry.genre)
    if (group) group.push(entry)
    else groups.set(entry.genre, [entry])
  }
  return groups
}

/** The newest 100 files, newest first, of which the text filter keeps its matches. */
export const recentlyAdded = (entries: Entry[], query: string) =>
  [...entries]
    .sort((a, b) => (b.track.created_epoch ?? 0) - (a.track.created_epoch ?? 0))
    .slice(0, RECENT_LIMIT)
    .filter((entry) => entry.text.includes(query))

export const rowLabel = ({ track }: LibraryTrack) => {
  const name = track.title || track.file_name
  return track.title && track.artist ? `${track.artist} - ${name}` : name
}

export const toQueueItem = (entry: LibraryTrack): QueueItem => ({ path: entry.track.path, label: rowLabel(entry), artist: entry.track.artist, title: entry.track.title, length: entry.track.duration_seconds })

/** Empty states: nothing sorted yet, or nothing left after filtering. */
export const emptyText = (entries: number) => (entries ? 'No track matches the filter.' : 'No sorted MP3s in the library yet.')

/** Every card the view shows; the Playlists view has none. */
export const genreCards = (view: View, byGenre: Map<string, Entry[]>) => (view === 'genre' ? [...byGenre] : [])

/** Everything the filters show, in the cards' order. */
export const shownEntries = (byGenre: Map<string, Entry[]>) => [...byGenre.values()].flat()

/** The list a row starts a queue from: what is shown at that moment, and where the tapped track is in it. */
export const queueFrom = (shown: LibraryTrack[], path: string) => ({ items: shown.map(toQueueItem), index: shown.findIndex((entry) => entry.track.path === path) })
