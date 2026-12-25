// What the Sets screen lists and offers, without React so it can be tested on its own.
import { byName, yearOfSet, type LibraryId, type TrackInfo } from '../../shared/tracks.ts'
import { stem, suggest } from './suggest.ts'

/** As `list_sets` answers. */
export type SetEntry = {
  track: TrackInfo
  /** "2024-11-22", of an MP3 that has a full date. */
  date: string | null
  track_list: string
  /** Directly in a year folder. */
  filed: boolean
}

/** As `save_set` takes them. */
export type SetDetails = { date: string; name: string; event: string; style: string; players: string; track_list: string }

export const isComplete = ({ date, name }: Pick<SetDetails, 'date' | 'name'>) => !!date && !!name.trim()

// One array, so that the player is not told again on every render.
const NO_SETS: SetEntry[] = []

/** The sets the player may play. Commercial has none: nothing to wait for. */
export const playableSets = (libraryId: LibraryId, sets: SetEntry[] | null) => (libraryId === 'electronic' ? sets : NO_SETS)

export const setName = ({ track }: SetEntry) => track.title || stem(track.file_name)
export const setDate = (set: SetEntry) => set.date ?? suggest(set.track, null).date

const matches = (set: SetEntry, query: string) =>
  [set.track.file_name, setName(set), set.track.album, set.track.genre, set.track.artist, set.filed ? setDate(set) : set.date, set.track_list].join('\n').toLowerCase().includes(query)

/** The sets the filter shows: those to file, and the filed ones by year, newest first. */
export function setCards(sets: SetEntry[], filter: string) {
  const query = filter.trim().toLowerCase()
  const shown = sets.filter((set) => matches(set, query))
  const years = new Map<string, SetEntry[]>()
  const filed = shown.filter((set) => set.filed).sort((a, b) => setDate(b).localeCompare(setDate(a)) || byName(setName(a), setName(b)))
  for (const set of filed) {
    const year = yearOfSet(set.track.path)
    const group = years.get(year)
    if (group) group.push(set)
    else years.set(year, [set])
  }
  return { toFile: shown.filter((set) => !set.filed), years: [...years].sort(([a], [b]) => b.localeCompare(a)) }
}

/** Why no set is listed, or ''; `error` is why the first read failed. */
export function emptyText(library: LibraryId, sets: SetEntry[] | null, shown: number, error?: string | null, onMac = true) {
  if (library !== 'electronic') return 'Sets are kept in Electronic.'
  if (!sets) return error ? '' : 'Reading the sets…'
  if (!sets.length) return onMac ? 'No sets yet. Add recordings with "Add sets…" or put them into 01 Sets in Finder.' : 'No sets yet. Add recordings on the Mac.'
  return shown ? '' : 'No set matches the filter.'
}

/** The form that stays open after the set at `saved` was saved: only its own closes. */
export const closedForm = (open: string | null, saved: string) => (open === saved ? null : open)

/** Said above the sets still to file where they have no form. */
export const toFileNote = (onMac: boolean) => (onMac ? '' : 'File sets on the Mac.')

/** Only MP3 can be filed and rated; filing and deleting are the Mac's. */
export function rowActions({ track }: SetEntry, onMac: boolean) {
  const mp3 = track.extension.toLowerCase() === 'mp3'
  return { file: onMac && mp3, rate: mp3, delete: onMac }
}

const distinct = (values: (string | undefined)[]) => [...new Set(values.filter((value): value is string => !!value))].sort(byName)

/** What the form's fields offer; a style can also be a genre. */
export function earlierValues(sets: SetEntry[], genres: string[]) {
  return {
    events: distinct(sets.map((set) => set.track.album)),
    styles: distinct([...sets.map((set) => set.track.genre), ...genres]),
    players: distinct(sets.map((set) => set.track.artist)),
  }
}
