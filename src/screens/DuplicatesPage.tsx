import { useRef } from 'react'
import { onMac } from '../shared/backend'
import { keepDuplicate } from '../library/libraryActions'
import type { LibraryContext } from '../library/libraryContext'
import { TrackRow } from '../shared/TrackRow'
import { duplicatesIntro, folderOf, formatDuration, LIBRARIES } from '../shared/tracks'
import styles from './DuplicatesPage.module.css'

/** Tracks that are in the library more than once, one group at a time. */
export function DuplicatesPage({ ctx, dupeIndex, setDupeIndex }: { ctx: LibraryContext; dupeIndex: number; setDupeIndex: (update: (index: number) => number) => void }) {
  const { libraryId, setStatus } = ctx
  const { duplicates, duplicatesCheck, genres } = ctx.data
  const { label, hasYears } = LIBRARIES[libraryId]
  const dupeGroup = duplicates[Math.min(dupeIndex, duplicates.length - 1)]
  const dupeFirst = dupeGroup?.[0]
  const headingRef = useRef<HTMLHeadingElement>(null)
  // The phone: the next duplicate follows, so the focus goes to the title.
  const focusTitle = () => {
    if (!onMac) headingRef.current?.focus({ preventScroll: true })
  }
  return (
    <section className="page">
      <div className="page-head">
        <h2>Duplicates</h2>
        <p>{duplicatesIntro(duplicatesCheck, duplicates.length, label, onMac)}</p>
      </div>
      {dupeGroup && dupeFirst && (
        <article className="card">
          <header>
            <div>
              <h3 ref={headingRef} tabIndex={onMac ? undefined : -1}>
                {dupeFirst.track.title || dupeFirst.track.file_name}
              </h3>
              <p>{dupeFirst.track.artist || 'Unknown artist'}</p>
            </div>
            <nav className="pager" aria-label="Duplicates">
              <button type="button" aria-label="Previous duplicate" disabled={dupeIndex <= 0} onClick={() => setDupeIndex((idx) => Math.max(idx - 1, 0))}>
                ◀
              </button>
              <span>
                {Math.min(dupeIndex, duplicates.length - 1) + 1} / {duplicates.length}
              </span>
              <button
                type="button"
                aria-label="Next duplicate"
                disabled={dupeIndex >= duplicates.length - 1}
                onClick={() => setDupeIndex((idx) => Math.min(idx + 1, duplicates.length - 1))}
              >
                ▶
              </button>
            </nav>
          </header>
          <ul>
            {dupeGroup.map((copy) => {
              // Copies in one folder differ only by file name.
              const name = `${folderOf(copy.genre, copy.year)}/${copy.track.file_name}`
              const keepName = `Keep ${name}`
              return (
                <TrackRow
                  setStatus={setStatus}
                  key={copy.track.path}
                  path={copy.track.path}
                  label={name}
                  info={
                  <div className="track-info">
                    <div className="track-where">
                      <strong>{copy.genre}</strong>
                      {copy.year && <span>{copy.year}</span>}
                    </div>
                    <span className={styles.file} title={copy.track.file_name}>
                      {copy.track.file_name}
                    </span>
                    <div className="track-facts">
                      <span>{copy.track.bpm || '---'} BPM</span>
                      <span>{copy.track.musical_key || '--'}</span>
                      <span>{formatDuration(copy.track.duration_seconds)}</span>
                      <span>{copy.track.bitrate_kbps ? `${copy.track.bitrate_kbps} kbps` : '-'}</span>
                      <span className="stars-readonly" aria-label={`${copy.track.rating} of 5 stars`}>
                        {'★'.repeat(copy.track.rating)}
                        <span>{'★'.repeat(5 - copy.track.rating)}</span>
                      </span>
                    </div>
                  </div>
                  }
                  action={
                    <button type="button" className={`primary ${styles.keep}`} title={keepName} aria-label={keepName}
                      onClick={() => {
                        focusTitle()
                        void keepDuplicate(ctx, dupeGroup, copy)
                      }}
                    >
                      Keep {copy.genre}
                    </button>
                  }
                />
              )
            })}
          </ul>
          <footer className="card-footer">
            <span>None of these genres?</span>
            <select
              aria-label="Move to another genre"
              title={`Keeps the highest-bitrate copy, moves it to this genre${hasYears ? ' (same year)' : ''} and trashes the others`}
              value=""
              onChange={(event) => {
                const best = [...dupeGroup].sort((a, b) => (b.track.bitrate_kbps ?? 0) - (a.track.bitrate_kbps ?? 0))[0]
                if (best && event.target.value) void keepDuplicate(ctx, dupeGroup, best, event.target.value)
              }}
            >
              <option value="">Move to…</option>
              {genres
                .filter((genre) => !dupeGroup.some((copy) => copy.genre === genre))
                .map((genre) => (
                  <option key={genre} value={genre}>
                    {genre}
                  </option>
                ))}
            </select>
          </footer>
        </article>
      )}
    </section>
  )
}
