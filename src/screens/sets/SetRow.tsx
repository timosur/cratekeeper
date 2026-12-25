import { useState } from 'react'
import { onMac } from '../../shared/backend'
import { keepKeyOnButton } from '../../shared/keys'
import { RatingStars } from '../../shared/RatingStars'
import { formatDuration } from '../../shared/tracks'
import type { libraryIndex } from '../music/match'
import { QueueRow } from '../library/QueueRow'
import { continuesText } from './positions'
import { SetForm } from './SetForm'
import { rowActions, setDate, setName, type SetDetails, type SetEntry } from './setViews'
import styles from './sets.module.css'
import { TrackLines } from './TrackLines'

export type SetRowActions = {
  /** The path of the set being saved, if any. */
  saving: string | null
  onPlay: (set: SetEntry) => void
  onRate: (path: string, stars: number) => void
  onDelete: (path: string) => void
  onSave: (path: string, details: SetDetails) => void
  /** Opens the form of one filed set, or with null closes it. */
  onEdit: (path: string | null) => void
  /** Finds a track list line in the library; null while it isn't read. */
  find: ReturnType<typeof libraryIndex> | null
  onSavePlaylist?: (name: string, paths: string[], of: number) => void
}

/** One set; a set to file has its form open, a filed one opens it with "Edit". */
export function SetRow({ set, continuesAt, playing, editing, saving, onPlay, onRate, onDelete, onSave, onEdit, find, onSavePlaylist }: SetRowActions & { set: SetEntry; continuesAt?: number; playing: boolean; editing: boolean }) {
  const { track, filed } = set
  const [listed, setListed] = useState(false)
  const hasList = !!set.track_list.trim()
  const can = rowActions(set, onMac)
  const name = filed ? setName(set) : track.file_name
  const facts = filed ? [setDate(set), track.album, track.genre, track.artist, formatDuration(track.duration_seconds)] : [formatDuration(track.duration_seconds), `${Math.round(track.size_bytes / 1e6)} MB`]
  return (
    <>
      <QueueRow
        label={name}
        playing={playing}
        onPlay={() => onPlay(set)}
        info={
          <div className="track-info">
            <strong className={styles.name} title={track.file_name}>
              {name}
            </strong>
            <div className="track-facts">
              {facts.filter(Boolean).map((fact, index) => (
                <span key={index}>{fact}</span>
              ))}
              {continuesAt !== undefined && <span>{continuesText(continuesAt)}</span>}
              {can.rate && (
                <div onKeyDown={(event) => keepKeyOnButton(event.nativeEvent)}>
                  <RatingStars rating={track.rating} onRate={(stars) => onRate(track.path, stars)} />
                </div>
              )}
            </div>
            {!can.rate && <p className={styles.note}>Only MP3 can be filed. Convert this file to MP3 first.</p>}
          </div>
        }
        action={
          <div className={styles.actions} onKeyDown={(event) => keepKeyOnButton(event.nativeEvent)}>
            {hasList && (
              <button type="button" className="ghost" aria-label={`Track list of ${name}`} aria-expanded={listed} onClick={() => setListed(!listed)}>
                Track list
              </button>
            )}
            {filed && can.file && (
              <button type="button" className="ghost" aria-label={`Edit ${name}`} aria-expanded={editing} onClick={() => onEdit(editing ? null : track.path)}>
                Edit
              </button>
            )}
            {can.delete && (
              <button type="button" className="ghost" aria-label={`Delete ${name}`} onClick={() => onDelete(track.path)}>
                Delete
              </button>
            )}
          </div>
        }
      />
      {listed && hasList && (
        <li className={styles.formRow}>
          <TrackLines set={set} find={find} onSavePlaylist={onSavePlaylist} />
        </li>
      )}
      {can.file && (!filed || editing) && (
        <li className={styles.formRow}>
          <SetForm
            set={set}
            busy={saving !== null}
            saving={saving === track.path}
            onSave={(details) => onSave(track.path, details)}
            onCancel={filed ? () => onEdit(null) : undefined}
          />
        </li>
      )}
    </>
  )
}
