import type { View } from './libraryViews'
import styles from './library.module.css'

const VIEWS: [View, string][] = [
  ['genre', 'By genre'],
  ['recent', 'Recently added'],
  ['playlists', 'Playlists'],
]

type Props = {
  view: View
  onView: (view: View) => void
  filter: string
  onFilter: (filter: string) => void
  genre: string
  onGenre: (genre: string) => void
  year: string
  onYear: (year: string) => void
  genres: string[]
  years: string[]
  hasYears: boolean
  onShuffleAll: () => void
  canShuffle: boolean
}

/** The view switch, the text filter, and for By genre the genre and year pickers and "Shuffle all". */
export function LibraryFilters({ view, onView, filter, onFilter, genre, onGenre, year, onYear, genres, years, hasYears, onShuffleAll, canShuffle }: Props) {
  return (
    <div className={styles.filters}>
      <div className={styles.views} role="group" aria-label="View">
        {VIEWS.map(([id, name]) => (
          <button key={id} type="button" className="ghost" aria-pressed={view === id} onClick={() => onView(id)}>
            {name}
          </button>
        ))}
      </div>
      {view !== 'playlists' && <input value={filter} onChange={(event) => onFilter(event.target.value)} placeholder="Filter all genres by artist, title, album or file name" aria-label="Filter library" />}
      {view === 'genre' && (
        <>
          <select value={genre} onChange={(event) => onGenre(event.target.value)} aria-label="Genre">
            <option value="">All genres</option>
            {/* A picked genre or year stays listed even after its last track is gone. */}
            {(genre && !genres.includes(genre) ? [...genres, genre] : genres).map((name) => (
              <option key={name}>{name}</option>
            ))}
          </select>
          {hasYears && (
            <select value={year} onChange={(event) => onYear(event.target.value)} aria-label="Year">
              <option value="">All years</option>
              {(year && !years.includes(year) ? [...years, year] : years).map((name) => (
                <option key={name}>{name}</option>
              ))}
            </select>
          )}
          <button type="button" className="ghost" disabled={!canShuffle} onClick={onShuffleAll}>
            Shuffle all
          </button>
        </>
      )}
    </div>
  )
}
