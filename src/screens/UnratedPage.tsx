import { rateUnrated } from '../library/libraryActions'
import type { LibraryContext } from '../library/libraryContext'
import { RatingStars } from '../shared/RatingStars'
import { TrackRow } from '../shared/TrackRow'
import { formatDuration, LIBRARIES } from '../shared/tracks'

/** Sorted MP3s without stars, one at a time. */
export function UnratedPage({ ctx }: { ctx: LibraryContext }) {
  const { setStatus } = ctx
  const { unrated, unratedChecked, unratedCopy, unratedPos, setUnratedIndex } = ctx.data
  const { label } = LIBRARIES[ctx.libraryId]
  return (
    <section className="dupes-page">
      <div className="dupes-head">
        <h2>Missing ratings</h2>
        <p>
          {!unratedChecked
            ? 'Checking ratings…'
            : unrated.length
            ? `${unrated.length} sorted ${label} MP3${unrated.length > 1 ? 's have' : ' has'} no star rating. Listen and click the stars or press 1–5; the next track follows (⌘Z takes a rating back).`
            : `No missing ratings. Every sorted ${label} MP3 has stars.`}
        </p>
      </div>
      {unratedCopy && (
        <article className="dupe-card">
          <header>
            <div>
              <h3>{unratedCopy.track.title || unratedCopy.track.file_name}</h3>
              <p>{unratedCopy.track.artist || 'Unknown artist'}</p>
            </div>
            <nav className="dupe-pager" aria-label="Unrated tracks">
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
                <div className="dupe-info">
                  <div className="dupe-where">
                    <strong>{unratedCopy.genre}</strong>
                    {unratedCopy.year && <span>{unratedCopy.year}</span>}
                  </div>
                  <div className="dupe-facts">
                    <span>{unratedCopy.track.bpm || '---'} BPM</span>
                    <span>{unratedCopy.track.musical_key || '--'}</span>
                    <span>{formatDuration(unratedCopy.track.duration_seconds)}</span>
                  </div>
                </div>
              }
              action={<RatingStars rating={0} onRate={(stars) => void rateUnrated(ctx, stars)} />}
            />
          </ul>
        </article>
      )}
    </section>
  )
}
