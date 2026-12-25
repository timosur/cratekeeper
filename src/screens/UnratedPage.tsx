import { useRef } from 'react'
import { onMac } from '../shared/backend'
import { moveBackToSorting, rateUnrated } from '../library/libraryActions'
import type { LibraryContext } from '../library/libraryContext'
import { keepKeyOnButton } from '../shared/keys'
import { RatingStars } from '../shared/RatingStars'
import { TrackRow } from '../shared/TrackRow'
import { formatDuration, LIBRARIES } from '../shared/tracks'

/** Sorted MP3s without stars, one at a time. */
export function UnratedPage({ ctx }: { ctx: LibraryContext }) {
  const { setStatus } = ctx
  const { unrated, unratedChecked, unratedCopy, unratedPos, setUnratedIndex } = ctx.data
  const { label } = LIBRARIES[ctx.libraryId]
  const headingRef = useRef<HTMLHeadingElement>(null)
  // The phone: the next track follows, so the focus goes to the title.
  const focusTitle = () => {
    if (!onMac) headingRef.current?.focus({ preventScroll: true })
  }
  return (
    <section className="page">
      <div className="page-head">
        <h2>Missing ratings</h2>
        <p>
          {!unratedChecked
            ? 'Checking ratings…'
            : unrated.length
            ? `${unrated.length} sorted ${label} MP3${unrated.length > 1 ? 's have' : ' has'} no star rating. Listen and ${onMac ? 'click the stars or press 1–5' : 'tap the stars'}; the next track follows (${onMac ? '⌘Z' : 'Undo'} takes a rating back).`
            : `No missing ratings. Every sorted ${label} MP3 has stars.`}
        </p>
      </div>
      {unratedCopy && (
        <article className="card">
          <header>
            <div>
              <h3 ref={headingRef} tabIndex={onMac ? undefined : -1}>
                {unratedCopy.track.title || unratedCopy.track.file_name}
              </h3>
              <p>{unratedCopy.track.artist || 'Unknown artist'}</p>
            </div>
            <nav className="pager" aria-label="Unrated tracks">
              <button type="button" aria-label="Previous unrated track" disabled={unratedPos <= 0} onClick={() => setUnratedIndex(unratedPos - 1)}>
                ◀
              </button>
              <span>
                {unratedPos + 1} / {unrated.length}
              </span>
              <button
                type="button"
                aria-label="Next unrated track"
                disabled={unratedPos >= unrated.length - 1}
                onClick={() => setUnratedIndex(unratedPos + 1)}
              >
                ▶
              </button>
            </nav>
          </header>
          <ul>
            <TrackRow
              setStatus={setStatus}
              key={unratedCopy.track.path}
              path={unratedCopy.track.path}
              label={unratedCopy.track.title || unratedCopy.track.file_name}
              info={
                <div className="track-info">
                  <div className="track-where">
                    <strong>{unratedCopy.genre}</strong>
                    {unratedCopy.year && <span>{unratedCopy.year}</span>}
                  </div>
                  <div className="track-facts">
                    <span>{unratedCopy.track.bpm || '---'} BPM</span>
                    <span>{unratedCopy.track.musical_key || '--'}</span>
                    <span>{formatDuration(unratedCopy.track.duration_seconds)}</span>
                  </div>
                </div>
              }
              action={
                <RatingStars
                  rating={0}
                  onRate={(stars) => {
                    focusTitle()
                    void rateUnrated(ctx, stars)
                  }}
                />
              }
            />
          </ul>
          <footer className="card-footer" onKeyDown={(event) => keepKeyOnButton(event.nativeEvent)}>
            <span>Wrong genre?</span>
            <button
              type="button"
              title="Moves the file to the incoming folder. Sort it again before the next rekordbox export, or rekordbox loses its cues."
              onClick={() => {
                focusTitle()
                void moveBackToSorting(ctx, unratedCopy.track.path)
              }}
            >
              Back to sorting
            </button>
          </footer>
        </article>
      )}
    </section>
  )
}
