// Types and rules shared by the screens. No React or Tauri in here, so it can be tested on its own.

export type Page = 'library' | 'sort' | 'duplicates' | 'vinyls' | 'stickers' | 'vinyl' | 'unrated' | 'music' | 'sets' | 'settings'

export type LibraryId = 'electronic' | 'commercial'
// Commercial has genre folders without years.
export const LIBRARIES = {
  electronic: { label: 'Electronic', rootKey: 'libraryRoot', other: 'commercial', hasYears: true },
  commercial: { label: 'Commercial', rootKey: 'libraryRoot.commercial', other: 'electronic', hasYears: false },
} as const

type TagField = { key: string; value: string }

export type TrackInfo = {
  path: string
  file_name: string
  extension: string
  size_bytes: number
  created_epoch: number
  modified_epoch: number
  duration_seconds?: number
  bitrate_kbps?: number
  title?: string
  artist?: string
  album?: string
  genre?: string
  year?: string
  bpm?: string
  musical_key?: string
  rating: number
  tags: TagField[]
}

export type DuplicateCopy = { genre: string; year: string; track: TrackInfo }

type MoveAction = { from_path: string; to_path: string }
type RatingAction = { rated: DuplicateCopy; index: number }
/** A rating made on Library; `stars` are the ones the track had before. */
type LibraryRatingAction = { path: string; stars: number }
export type UndoEntry = MoveAction | RatingAction | LibraryRatingAction

export type ActionEntry = {
  id: number
  label: string
  detail?: string
  trackPath?: string
  trackName?: string
  at: number
}

export type SortMode = 'name' | 'genre' | 'created' | 'modified'

/** What the app takes as audio, as the backend's list has it. */
export const AUDIO_EXTENSIONS = ['mp3', 'm4a', 'wav', 'aiff', 'flac', 'ogg']

/** Genres on the pads and the keys 1–9. */
export const SLOT_COUNT = 9

/** The genres on the pads of one page; `page` wraps around, so one before the first is the last. */
export function genrePage(genres: string[], page: number) {
  const pages = Math.max(1, Math.ceil(genres.length / SLOT_COUNT))
  const at = ((page % pages) + pages) % pages
  return { slots: genres.slice(at * SLOT_COUNT, (at + 1) * SLOT_COUNT), page: at, pages }
}

export const folderOf = (genre: string, year: string) => (year ? `${genre}/${year}` : genre)
/** Spotify joins artists with a comma and a no-break space, so "Tyler, The Creator" stays whole. */
export const artistNames = (artists: string) => artists.split(',\u00a0')
export const fileNameFromPath = (path: string) => path.split('/').pop() || path
export const byName = (a: string, b: string) => a.localeCompare(b, undefined, { sensitivity: 'base' })

export function formatDuration(seconds?: number) {
  if (!seconds || seconds < 0) return '-'
  const total = Math.round(seconds)
  return `${Math.floor(total / 60)}:${String(total % 60).padStart(2, '0')}`
}

/** The incoming tracks that match the search, in the chosen order. */
export function filterTracks(tracks: TrackInfo[], search: string, sortMode: SortMode) {
  const q = search.trim().toLowerCase()
  const list = tracks.filter((track) => {
    if (!q) return true
    const hay = [track.file_name, track.title, track.artist, track.genre, track.album].filter(Boolean).join(' ').toLowerCase()
    return hay.includes(q)
  })
  return list.sort((a, b) => {
    if (sortMode === 'genre') return (a.genre ?? '').localeCompare(b.genre ?? '') || a.file_name.localeCompare(b.file_name)
    if (sortMode === 'created') return b.created_epoch - a.created_epoch || a.file_name.localeCompare(b.file_name)
    if (sortMode === 'modified') return b.modified_epoch - a.modified_epoch || a.file_name.localeCompare(b.file_name)
    return a.file_name.localeCompare(b.file_name)
  })
}

/**
 * Where `path` stands in the whole list. The phone's list filters by itself, so that searching leaves
 * the shown track alone.
 */
export const pickedIndex = (tracks: TrackInfo[], sortMode: SortMode, path: string | undefined) =>
  Math.max(0, filterTracks(tracks, '', sortMode).findIndex((track) => track.path === path))

/** The Sort screen's title; `read` is false while the phone hasn't read the library yet. */
export function sortHeading(track: TrackInfo | undefined, onMac: boolean, read: boolean) {
  if (track) return track.title || track.file_name
  if (onMac) return 'No track loaded'
  return read ? 'Nothing to sort.' : 'Reading the library…'
}

/** The selected index once `path` has left the shown list: the same track stays selected, or the next one if it left. */
export function indexWithout(shown: TrackInfo[], index: number, path: string) {
  const selected = Math.min(index, Math.max(shown.length - 1, 0))
  const removed = shown.findIndex((track) => track.path === path)
  if (removed < 0) return selected
  // The list is one shorter now; a selected track before the removed one shifts down with it.
  const next = removed < selected ? selected - 1 : selected
  // The selected track itself left: the next one takes its place, the new last one when it was last.
  return Math.min(next, Math.max(shown.length - 2, 0))
}

/** The selected index once `added` has joined the list: the same track stays selected. */
export function indexWith(shown: TrackInfo[], index: number, added: TrackInfo[], search: string, sortMode: SortMode) {
  const selected = shown[Math.min(index, shown.length - 1)]
  if (!selected) return 0
  const paths = new Set(added.map((track) => track.path))
  const next = filterTracks([...shown.filter((track) => !paths.has(track.path)), ...added], search, sortMode)
  return next.findIndex((track) => track.path === selected.path)
}

const fourDigits = (year?: string) => (year && /^\d{4}$/.test(year) ? year : undefined)

/** What a track still needs before it can move into a genre. A typed year wins over the tag. */
export function moveRequirements(track: TrackInfo | undefined, manualYear: string | undefined, hasYears: boolean) {
  const tagYear = fourDigits(track?.year)
  const moveYear = fourDigits(manualYear) || tagYear
  return {
    tagYear,
    moveYear,
    needsYear: hasYears && !moveYear,
    // Only MP3s can store a rating, so other formats move without one.
    needsRating: track?.extension === 'mp3' && !track.rating,
  }
}

/** Puts a track whose rating was undone back where it was in the list. */
export function restoreUnrated(current: DuplicateCopy[], rated: DuplicateCopy, index: number) {
  const others = current.filter((copy) => copy.track.path !== rated.track.path)
  return [...others.slice(0, index), rated, ...others.slice(index)]
}

/**
 * For checks that may overlap: the caller always gets its own answer, `take` only the one of the
 * check started last, null when that one failed.
 */
export async function takeLatest<T>(started: { current: number }, check: Promise<T>, take: (found: T | null, error?: unknown) => void) {
  const load = ++started.current
  try {
    const found = await check
    if (load === started.current) take(found)
    return found
  } catch (error) {
    if (load === started.current) take(null, error)
    throw error
  }
}

/** The text above the duplicate shown; only a finished check can say there are none. */
export function duplicatesIntro(check: 'running' | 'done' | 'failed', count: number, label: string, onMac = true) {
  if (check === 'running') return 'Checking for duplicates…'
  if (check === 'failed') return `The duplicate check failed. ${onMac ? 'Rescan' : 'Reload the page'} to try again.`
  if (!count) return `No duplicates in ${label}.`
  return `${count} track${count > 1 ? 's are' : ' is'} in the library more than once. Listen and keep the right one; the other copies go to _BACKUP_ORGANIZE/_TRASH (${onMac ? '⌘Z' : 'Undo'} restores). Cues in rekordbox belong to one copy. If you keep a copy with another file name, they are lost at the next export.`
}

/** Opens `root` for checks run by takeLatest: true if it is another folder, whose running checks then no longer count. */
export function openOtherFolder(checks: { root: string; current: number }, root: string) {
  if (checks.root === root) return false
  checks.root = root
  checks.current++
  return true
}

export const checkFailedMessage = (reason: string) => `Duplicate check failed: ${reason}`

/**
 * The status once a rescan has ended; `scanError` is empty if the scan worked. A failed duplicate check
 * has already said why on Duplicates, and that outranks the scan's error and the clearing of "Rescanning…".
 */
export const statusAfterRescan = (current: string, scanError: string) => (current.startsWith(checkFailedMessage('')) ? current : scanError)

/** The status on Duplicates once a check has succeeded or another folder is opened: an earlier failure no longer holds. */
export const withoutCheckFailure = (current: string) => (current.startsWith(checkFailedMessage('')) ? '' : current)

type SummaryState = {
  page: Page
  label: string
  notOpen: boolean
  isLoading: boolean
  incomingName: string
  trackCount: number
  /** null until the first check is done */
  duplicateCount: number | null
  /** Why the first check failed; null unless it did */
  duplicatesError: string | null
  /** null until the first check is done */
  unratedCount: number | null
  library: { track: { file_name: string }; location: string }[] | null
  sets?: { filed: boolean }[] | null
  /** Why the last read of the sets failed. */
  setsError?: string | null
}

/** Whether a location below the root is the incoming folder; macOS ignores the case of folder names. */
export const isIncoming = (location: string, incomingName: string) => location.split('/')[0]?.toLowerCase() === incomingName.toLowerCase()

/** Why the genres are disabled, in the phone's words. */
export function moveHints(track: TrackInfo, typedYear: string | undefined, hasYears: boolean) {
  const { needsYear, needsRating } = moveRequirements(track, typedYear, hasYears)
  return [...(needsYear ? ['Enter a four-digit year first.'] : []), ...(needsRating ? ['Rate the track first.'] : [])]
}

/** The shown track if it is still listed, else the next one of the old list, else the one before. */
export function stillShown(old: TrackInfo[], shown: string | null, tracks: TrackInfo[]) {
  const listed = new Set(tracks.map((track) => track.path))
  const at = old.findIndex((track) => track.path === shown)
  const near = at < 0 ? [shown] : [...old.slice(at), ...old.slice(0, at).reverse()].map((track) => track.path)
  return near.find((path) => path !== null && listed.has(path)) ?? tracks[0]?.path ?? null
}

/** A phone's bottom bar and what its "More" offers; the other screens are only on the Mac. */
export const PHONE_SCREENS: { bar: Page[]; more: Page[] } = { bar: ['sort', 'library', 'unrated'], more: ['duplicates', 'vinyl', 'music', 'sets'] }

const count = (n: number, noun: string) => `${n} ${noun}${n === 1 ? '' : 's'}`

function setsSummary(label: string, sets: SummaryState['sets'], error: SummaryState['setsError']) {
  if (label !== LIBRARIES.electronic.label) return 'Sets are kept in Electronic'
  if (!sets) return error || `${label}: reading the sets…`
  return `${label}: ${count(sets.length, 'set')}, ${sets.filter((set) => !set.filed).length} to file`
}

// These screens say the same whatever the library holds.
const FIXED_SUMMARIES: Partial<Record<Page, string>> = { vinyl: 'Search Discogs or open a draft', settings: 'Folders are remembered on this Mac' }

/** `000123` from `[000123-A1] …`, or from `[VINYL 000123-A1] …` as earlier versions named it. */
export const vinylId = (fileName: string) => /^\[(?:VINYL )?(\d{6})-[^\]]*\]/.exec(fileName)?.[1]

function vinylSummary(label: string, library: NonNullable<SummaryState['library']>) {
  const ids = library.flatMap((entry) => vinylId(entry.track.file_name) ?? [])
  return `${label}: ${count(new Set(ids).size, 'record')}, ${count(ids.length, 'vinyl track')}`
}

/** What the status bar shows while the screen has no event to report. */
export function statusSummary({ page, label, notOpen, isLoading, incomingName, trackCount, duplicateCount, duplicatesError, unratedCount, library, sets, setsError }: SummaryState) {
  const fixed = FIXED_SUMMARIES[page]
  if (fixed) return fixed
  if (notOpen) return `${label} is not open`
  // The sets don't wait for the MP3s.
  if (page === 'sets') return setsSummary(label, sets, setsError)
  // The check can fail when the MP3s can't be read either, so this comes before waiting for them.
  if (page === 'duplicates' && !isLoading && duplicatesError !== null) return checkFailedMessage(duplicatesError)
  if (isLoading || !library) return `${label}: reading the library…`
  if (page === 'sort') return trackCount ? `${label}: ${count(trackCount, 'track')} to sort in ${incomingName}` : `${label}: nothing to sort in ${incomingName}`
  if (page === 'duplicates') return duplicateCount === null ? `${label}: checking for duplicates…` : `${label}: ${duplicateCount ? `${count(duplicateCount, 'duplicate')} to resolve` : 'no duplicates'}`
  if (page === 'music') return `${label}: playlist tracks are checked against this library`
  if (page === 'unrated') return unratedCount === null ? `${label}: checking ratings…` : `${label}: ${unratedCount ? `${count(unratedCount, 'track')} to rate` : 'no missing ratings'}`
  if (page === 'vinyls' || page === 'stickers') return vinylSummary(label, library)
  const incoming = library.filter((entry) => isIncoming(entry.location, incomingName)).length
  return `${label}: ${count(library.length, 'MP3')}, ${library.length - incoming} sorted, ${incoming} in ${incomingName}`
}

/** The folder of the recorded DJ sets, in Electronic. */
export const SETS_DIR = '01 Sets'
export const inSets = (root: string, path: string) => path.startsWith(`${root}/${SETS_DIR}/`)
/** A filed set is directly in its year's folder. */
export const yearOfSet = (path: string) => path.split('/').at(-2)!
