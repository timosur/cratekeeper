import { onMac } from '../shared/backend'
import { memo, useCallback, useDeferredValue, useEffect, useMemo, useRef, useState } from 'react'
import { keepKeyOnButton } from '../shared/keys'
import { RatingStars } from '../shared/RatingStars'
import { TrackRow, type SetStatus } from '../shared/TrackRow'
import { isIncoming } from '../shared/tracks'
import styles from './LibraryPage.module.css'

/** `location` is the folder below the root: "Genre/Year", in Commercial "Genre", or the incoming folder. */
export type LibraryTrack = {
  location: string
  track: { path: string; file_name: string; title?: string; artist?: string; album?: string; bpm?: string; musical_key?: string; rating: number }
}

type Entry = LibraryTrack & { genre: string; year: string; text: string }
type Props = { hasYears: boolean; incomingName: string; tracks: LibraryTrack[] | null; setStatus: SetStatus; onDelete: (path: string) => void; onRate: (path: string, stars: number) => void; onBackToSorting: (path: string) => void }

const PAGE_SIZE = 10

const withFolders = (entry: LibraryTrack, hasYears: boolean): Entry => {
  const [genre, year = ''] = entry.location.split('/')
  const { file_name, artist, title, album } = entry.track
  return {
    ...entry,
    genre: genre || 'Library root',
    year: hasYears && /^\d{4}$/.test(year) ? year : '',
    text: [entry.location, file_name, artist, title, album].join(' ').toLowerCase(),
  }
}

type RowActions = Pick<Props, 'setStatus' | 'onDelete' | 'onRate' | 'onBackToSorting'>

/** On the phone the tapped row is about to leave the list, so its card's title takes the focus. */
const focusCard = (button: Element) => {
  if (!onMac) button.closest('article')?.querySelector('h3')?.focus({ preventScroll: true })
}

const LibraryRow = memo(function LibraryRow({ entry: { track, year }, setStatus, onDelete, onRate, onBackToSorting }: RowActions & { entry: Entry }) {
  const name = track.title || track.file_name
  return (
    <TrackRow
      onDemand
      setStatus={setStatus}
      path={track.path}
      label={track.title && track.artist ? `${track.artist} - ${name}` : name}
      info={
        <div className="track-info">
          <div className={styles.name} title={track.file_name}>
            <strong>{name}</strong>
            <span>{track.artist || 'Unknown artist'}</span>
          </div>
          <div className="track-facts">
            {year && <span>{year}</span>}
            <span>{track.bpm || '---'} BPM</span>
            <span>{track.musical_key || '--'}</span>
            <div className={styles.rating} onKeyDown={(event) => keepKeyOnButton(event.nativeEvent)}>
              <RatingStars rating={track.rating} onRate={(stars) => onRate(track.path, stars)} />
            </div>
          </div>
        </div>
      }
      action={
        <div className={styles.actions} onKeyDown={(event) => keepKeyOnButton(event.nativeEvent)}>
          <button
            type="button"
            className="ghost"
            aria-label={`Back to sorting ${name}`}
            title="Moves the file to the incoming folder. Sort it again before the next rekordbox export, or rekordbox loses its cues."
            onClick={(event) => {
              focusCard(event.currentTarget)
              onBackToSorting(track.path)
            }}
          >
            Back to sorting
          </button>
          <button
            type="button"
            className="ghost"
            aria-label={`Delete ${name}`}
            onClick={(event) => {
              focusCard(event.currentTarget)
              onDelete(track.path)
            }}
          >
            Delete
          </button>
        </div>
      }
    />
  )
})

/** One genre's tracks with its own filter and pages. `topFilter` only tells it when to go back to page 1. */
const GenreCard = memo(function GenreCard({ genre, entries, topFilter, setStatus, onDelete, onRate, onBackToSorting }: RowActions & { genre: string; entries: Entry[]; topFilter: string }) {
  const [filter, setFilter] = useState('')
  const [page, setPage] = useState(0)
  useEffect(() => setPage(0), [filter, topFilter])

  const query = filter.trim().toLowerCase()
  const shown = entries.filter((entry) => entry.text.includes(query))
  const pageCount = Math.max(1, Math.ceil(shown.length / PAGE_SIZE))
  // Deleting the last track of the last page moves back one page.
  const current = Math.min(page, pageCount - 1)

  return (
    <article className={`card ${styles.genreCard}`}>
      <header>
        <div>
          <h3 tabIndex={onMac ? undefined : -1}>{genre}</h3>
          <p>
            {shown.length === entries.length ? '' : `${shown.length} of `}
            {entries.length} track{entries.length === 1 ? '' : 's'}
          </p>
        </div>
        <input value={filter} onChange={(event) => setFilter(event.target.value)} placeholder={`Filter ${genre}`} aria-label={`Filter ${genre}`} />
        <nav className="pager" aria-label={`${genre} pages`}>
          <button type="button" aria-label={`Previous page of ${genre}`} disabled={current <= 0} onClick={() => setPage(current - 1)}>
            ◀
          </button>
          <span>
            {current + 1} / {pageCount}
          </span>
          <button type="button" aria-label={`Next page of ${genre}`} disabled={current >= pageCount - 1} onClick={() => setPage(current + 1)}>
            ▶
          </button>
        </nav>
      </header>
      {shown.length === 0 && <p className="empty-note">No track matches the filter.</p>}
      <ul>
        {shown.slice(current * PAGE_SIZE, (current + 1) * PAGE_SIZE).map((entry) => (
          <LibraryRow key={entry.track.path} entry={entry} setStatus={setStatus} onDelete={onDelete} onRate={onRate} onBackToSorting={onBackToSorting} />
        ))}
      </ul>
    </article>
  )
})

function groupByGenre(entries: Entry[], genre: string, year: string, query: string) {
  const groups = new Map<string, Entry[]>()
  for (const entry of entries) {
    if ((genre && entry.genre !== genre) || (year && entry.year !== year) || !entry.text.includes(query)) continue
    const group = groups.get(entry.genre)
    if (group) group.push(entry)
    else groups.set(entry.genre, [entry])
  }
  return groups
}

/** Every sorted MP3 in the library, one card per genre folder. Incoming tracks are on Sort. */
export function LibraryPage({ hasYears, incomingName, tracks, setStatus, onDelete, onRate, onBackToSorting }: Props) {
  const [filter, setFilter] = useState('')
  const [genre, setGenre] = useState('')
  const [year, setYear] = useState('')

  // Stable, so a status message or playback change in App does not redraw every row.
  const onDeleteRef = useRef(onDelete)
  onDeleteRef.current = onDelete
  const deleteTrack = useCallback((path: string) => onDeleteRef.current(path), [])
  const onRateRef = useRef(onRate)
  onRateRef.current = onRate
  const rateTrack = useCallback((path: string, stars: number) => onRateRef.current(path, stars), [])
  const onBackRef = useRef(onBackToSorting)
  onBackRef.current = onBackToSorting
  const backToSorting = useCallback((path: string) => onBackRef.current(path), [])

  const entries = useMemo(() => (tracks ?? []).filter((entry) => !isIncoming(entry.location, incomingName)).map((entry) => withFolders(entry, hasYears)), [tracks, hasYears, incomingName])
  const genres = useMemo(() => [...new Set(entries.map((entry) => entry.genre))], [entries])
  const years = useMemo(() => [...new Set(entries.map((entry) => entry.year).filter(Boolean))].sort().reverse(), [entries])

  // Deferred: the text field stays responsive while the list catches up.
  const query = useDeferredValue(filter.trim().toLowerCase())
  const byGenre = useMemo(() => groupByGenre(entries, genre, year, query), [entries, genre, year, query])

  return (
    <section className="page">
      <div className="page-head">
        <h2>Library</h2>
        <p>
          {tracks === null
            ? 'Reading the library…'
            : `${entries.length} sorted MP3${entries.length === 1 ? '' : 's'}, grouped by genre. Preview plays a track and draws its waveform; ${onMac ? 'click' : 'tap'} the waveform to jump. Delete moves a track to _BACKUP_ORGANIZE/_TRASH (${onMac ? '⌘Z' : 'Undo'} restores). ${onMac ? 'Click' : 'Tap'} the stars to rate a track (${onMac ? '⌘Z' : 'Undo'} takes it back). Tracks already in rekordbox keep the rating they have there.`}
        </p>
      </div>
      <div className={styles.filters}>
        <input value={filter} onChange={(event) => setFilter(event.target.value)} placeholder="Filter all genres by artist, title, album or file name" aria-label="Filter library" />
        <select value={genre} onChange={(event) => setGenre(event.target.value)} aria-label="Genre">
          <option value="">All genres</option>
          {/* A picked genre or year stays listed even after its last track is gone. */}
          {(genre && !genres.includes(genre) ? [...genres, genre] : genres).map((name) => (
            <option key={name}>{name}</option>
          ))}
        </select>
        {hasYears && (
          <select value={year} onChange={(event) => setYear(event.target.value)} aria-label="Year">
            <option value="">All years</option>
            {(year && !years.includes(year) ? [...years, year] : years).map((name) => (
              <option key={name}>{name}</option>
            ))}
          </select>
        )}
      </div>
      {tracks && byGenre.size === 0 && <p className="empty-note">{entries.length ? 'No track matches the filter.' : 'No sorted MP3s in the library yet.'}</p>}
      {[...byGenre].map(([name, group]) => (
        <GenreCard key={name} genre={name} entries={group} topFilter={`${year}/${query}`} setStatus={setStatus} onDelete={deleteTrack} onRate={rateTrack} onBackToSorting={backToSorting} />
      ))}
    </section>
  )
}
