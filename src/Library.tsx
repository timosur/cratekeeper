import { useEffect, useState } from 'react'
import { TrackRow } from './TrackRow'

/** `location` is the folder below the root: "Genre/Year" or the incoming folder. */
export type LibraryTrack = {
  location: string
  track: { path: string; file_name: string; title?: string; artist?: string; album?: string; bpm?: string; musical_key?: string; rating: number }
}

type Entry = LibraryTrack & { genre: string; year: string; text: string }
type Props = { tracks: LibraryTrack[] | null; onDelete: (path: string) => void }

const PAGE_SIZE = 10

const withFolders = (entry: LibraryTrack): Entry => {
  const [genre, year = ''] = entry.location.split('/')
  const { file_name, artist, title, album } = entry.track
  return {
    ...entry,
    genre: genre || 'Library root',
    year: /^\d{4}$/.test(year) ? year : '',
    text: [entry.location, file_name, artist, title, album].join(' ').toLowerCase(),
  }
}

/** One genre's tracks with its own filter and pages. `topFilter` only tells it when to go back to page 1. */
function GenreCard({ genre, entries, topFilter, onDelete }: { genre: string; entries: Entry[]; topFilter: string; onDelete: (path: string) => void }) {
  const [filter, setFilter] = useState('')
  const [page, setPage] = useState(0)
  useEffect(() => setPage(0), [filter, topFilter])

  const query = filter.trim().toLowerCase()
  const shown = entries.filter((entry) => entry.text.includes(query))
  const pageCount = Math.max(1, Math.ceil(shown.length / PAGE_SIZE))
  // Deleting the last track of the last page moves back one page.
  const current = Math.min(page, pageCount - 1)

  return (
    <article className="dupe-card library-card">
      <header>
        <div>
          <h3>{genre}</h3>
          <p>
            {shown.length === entries.length ? '' : `${shown.length} of `}
            {entries.length} track{entries.length === 1 ? '' : 's'}
          </p>
        </div>
        <input value={filter} onChange={(event) => setFilter(event.target.value)} placeholder={`Filter ${genre}`} aria-label={`Filter ${genre}`} />
        <nav className="dupe-pager" aria-label={`${genre} pages`}>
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
      {shown.length === 0 && <p className="vinyl-empty">No track matches the filter.</p>}
      <ul>
        {shown.slice(current * PAGE_SIZE, (current + 1) * PAGE_SIZE).map(({ track, year }) => {
          const name = track.title || track.file_name
          return (
            <TrackRow
              key={track.path}
              path={track.path}
              label={name}
              info={
                <div className="dupe-info">
                  <div className="library-name" title={track.file_name}>
                    <strong>{name}</strong>
                    <span>{track.artist || 'Unknown artist'}</span>
                  </div>
                  <div className="dupe-facts">
                    {year && <span>{year}</span>}
                    <span>{track.bpm || '---'} BPM</span>
                    <span>{track.musical_key || '--'}</span>
                    <span className="stars-readonly" aria-label={`${track.rating} of 5 stars`}>
                      {'★'.repeat(track.rating)}
                      <span>{'★'.repeat(5 - track.rating)}</span>
                    </span>
                  </div>
                </div>
              }
              action={
                <button type="button" className="ghost" aria-label={`Delete ${name}`} onClick={() => onDelete(track.path)}>
                  Delete
                </button>
              }
            />
          )
        })}
      </ul>
    </article>
  )
}

/** Every MP3 in the library, one card per genre folder. */
export function LibraryPage({ tracks, onDelete }: Props) {
  const [filter, setFilter] = useState('')
  const [genre, setGenre] = useState('')
  const [year, setYear] = useState('')

  const entries = (tracks ?? []).map(withFolders)
  const genres = [...new Set(entries.map((entry) => entry.genre))]
  const years = [...new Set(entries.map((entry) => entry.year).filter(Boolean))].sort().reverse()

  const query = filter.trim().toLowerCase()
  const byGenre = new Map<string, Entry[]>()
  for (const entry of entries) {
    if ((genre && entry.genre !== genre) || (year && entry.year !== year) || !entry.text.includes(query)) continue
    const group = byGenre.get(entry.genre)
    if (group) group.push(entry)
    else byGenre.set(entry.genre, [entry])
  }

  return (
    <section className="vinyl-page">
      <div className="dupes-head">
        <h2>Library</h2>
        <p>
          {tracks === null
            ? 'Reading the library…'
            : `${tracks.length} MP3${tracks.length === 1 ? '' : 's'}, grouped by genre. Click a waveform to play from there. Delete moves a track to _BACKUP_ORGANIZE/_TRASH (⌘Z restores).`}
        </p>
      </div>
      <div className="library-filters">
        <input value={filter} onChange={(event) => setFilter(event.target.value)} placeholder="Filter all genres by artist, title, album or file name" aria-label="Filter library" />
        <select value={genre} onChange={(event) => setGenre(event.target.value)} aria-label="Genre">
          <option value="">All genres</option>
          {/* A picked genre or year stays listed even after its last track is gone. */}
          {(genre && !genres.includes(genre) ? [...genres, genre] : genres).map((name) => (
            <option key={name}>{name}</option>
          ))}
        </select>
        <select value={year} onChange={(event) => setYear(event.target.value)} aria-label="Year">
          <option value="">All years</option>
          {(year && !years.includes(year) ? [...years, year] : years).map((name) => (
            <option key={name}>{name}</option>
          ))}
        </select>
      </div>
      {tracks && byGenre.size === 0 && <p className="vinyl-empty">{tracks.length ? 'No track matches the filter.' : 'No MP3s in the library yet.'}</p>}
      {[...byGenre].map(([name, group]) => (
        <GenreCard key={name} genre={name} entries={group} topFilter={`${year}/${query}`} onDelete={onDelete} />
      ))}
    </section>
  )
}
