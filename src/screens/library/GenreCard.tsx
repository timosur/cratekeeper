import { memo, useEffect, useState } from 'react'
import { onMac } from '../../shared/backend'
import { LibraryRow, type RowActions } from './LibraryRow'
import { PAGE_SIZE, type Entry } from './libraryViews'
import { useStable } from './useStable'
import styles from './library.module.css'

export type CardActions = Omit<RowActions, 'onPlay'> & {
  /** Starts a queue from the list a card shows at that moment. */
  onPlayList: (shown: Entry[], path: string) => void
  /** The queue's playing track, if any. */
  playingPath: string | null
}

/** One genre's tracks, or the newest ones, with its own filter and pages. `topFilter` only tells it when to go back to page 1. */
export const GenreCard = memo(function GenreCard({ title, entries, topFilter, showGenre = false, playingPath, onPlayList, ...actions }: CardActions & { title: string; entries: Entry[]; topFilter: string; showGenre?: boolean }) {
  const [filter, setFilter] = useState('')
  const [page, setPage] = useState(0)
  useEffect(() => setPage(0), [filter, topFilter])

  const query = filter.trim().toLowerCase()
  const shown = entries.filter((entry) => entry.text.includes(query))
  const pageCount = Math.max(1, Math.ceil(shown.length / PAGE_SIZE))
  // Deleting the last track of the last page moves back one page.
  const current = Math.min(page, pageCount - 1)
  const play = useStable((path: string) => onPlayList(shown, path))

  return (
    <article className={`card ${styles.genreCard}`}>
      <header>
        <div>
          <h3 tabIndex={onMac ? undefined : -1}>{title}</h3>
          <p>
            {shown.length === entries.length ? '' : `${shown.length} of `}
            {entries.length} track{entries.length === 1 ? '' : 's'}
          </p>
        </div>
        <input value={filter} onChange={(event) => setFilter(event.target.value)} placeholder={`Filter ${title}`} aria-label={`Filter ${title}`} />
        <nav className="pager" aria-label={`${title} pages`}>
          <button type="button" aria-label={`Previous page of ${title}`} disabled={current <= 0} onClick={() => setPage(current - 1)}>
            ◀
          </button>
          <span>
            {current + 1} / {pageCount}
          </span>
          <button type="button" aria-label={`Next page of ${title}`} disabled={current >= pageCount - 1} onClick={() => setPage(current + 1)}>
            ▶
          </button>
        </nav>
      </header>
      {shown.length === 0 && <p className="empty-note">No track matches the filter.</p>}
      <ul>
        {shown.slice(current * PAGE_SIZE, (current + 1) * PAGE_SIZE).map((entry) => (
          <LibraryRow key={entry.track.path} entry={entry} showGenre={showGenre} playing={playingPath === entry.track.path} onPlay={play} {...actions} />
        ))}
      </ul>
    </article>
  )
})
