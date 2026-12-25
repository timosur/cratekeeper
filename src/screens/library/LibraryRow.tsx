import { memo } from 'react'
import { onMac } from '../../shared/backend'
import { CoverCell } from '../../shared/CoverCell'
import { keepKeyOnButton } from '../../shared/keys'
import { RatingStars } from '../../shared/RatingStars'
import type { SetStatus } from '../../shared/TrackRow'
import { QueueRow } from './QueueRow'
import { rowLabel, type Entry } from './libraryViews'
import styles from './library.module.css'

/** What a row does; the same for every row, and stable so that a status message does not redraw them. */
export type RowActions = {
  setStatus: SetStatus
  onDelete: (path: string) => void
  onRate: (path: string, stars: number) => void
  onBackToSorting: (path: string) => void
  /** Starts a queue from the list the row is in. */
  onPlay: (path: string) => void
  /** Names of the playlists the row can add to. */
  playlistNames: string[]
  onAdd: (name: string, path: string) => void
}

/** On the phone the tapped row is about to leave the list, so its card's title takes the focus. */
const focusCard = (button: Element) => {
  if (!onMac) button.closest('article')?.querySelector('h3')?.focus({ preventScroll: true })
}

/** The track's cover and details: name, artist, then year or genre, BPM, key and stars. */
export function TrackInfo({ entry: { track, year, genre }, showGenre, onRate }: { entry: Entry; showGenre: boolean; onRate?: RowActions['onRate'] }) {
  const name = track.title || track.file_name
  return (
    <div className={styles.withCover}>
      <CoverCell path={track.path} />
      <div className="track-info">
        <div className={styles.name} title={track.file_name}>
          <strong>{name}</strong>
          <span>{track.artist || 'Unknown artist'}</span>
        </div>
        <div className="track-facts">
          {showGenre && <span>{genre}</span>}
          {year && <span>{year}</span>}
          <span>{track.bpm || '---'} BPM</span>
          <span>{track.musical_key || '--'}</span>
          {onRate && (
            <div className={styles.rating} onKeyDown={(event) => keepKeyOnButton(event.nativeEvent)}>
              <RatingStars rating={track.rating} onRate={(stars) => onRate(track.path, stars)} />
            </div>
          )}
        </div>
      </div>
    </div>
  )
}

export const LibraryRow = memo(function LibraryRow({ entry, showGenre = false, playing, onDelete, onRate, onBackToSorting, onPlay, playlistNames, onAdd }: RowActions & { entry: Entry; showGenre?: boolean; playing: boolean }) {
  const { track } = entry
  const name = track.title || track.file_name
  return (
    <QueueRow
      label={rowLabel(entry)}
      playing={playing}
      onPlay={() => onPlay(track.path)}
      info={<TrackInfo entry={entry} showGenre={showGenre} onRate={onRate} />}
      action={
        <div className={styles.actions} onKeyDown={(event) => keepKeyOnButton(event.nativeEvent)}>
          <select
            value=""
            aria-label={`Add ${name} to playlist`}
            disabled={!playlistNames.length}
            title={playlistNames.length ? undefined : 'Make a playlist in the Playlists view first.'}
            onChange={(event) => onAdd(event.target.value, track.path)}
          >
            <option value="">Add to playlist</option>
            {playlistNames.map((playlist) => (
              <option key={playlist}>{playlist}</option>
            ))}
          </select>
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
