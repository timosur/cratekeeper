import { useCallback, useMemo, useSyncExternalStore } from 'react'
import { getPlayer } from '../../library/player'
import { onMac } from '../../shared/backend'
import { keepKeyOnButton } from '../../shared/keys'
import type { libraryIndex } from '../music/match'
import { followPlayback, markedLine, playFrom } from './positions'
import type { SetEntry } from './setViews'
import { canJump, matchedTracks, parseTrackList, playlistName, trackRows } from './trackList'
import styles from './sets.module.css'

type Props = {
  set: SetEntry
  find: ReturnType<typeof libraryIndex> | null
  /** Missing while the playlists aren't read. */
  onSavePlaylist?: (name: string, paths: string[], of: number) => void
}

/** A set's track list under its row: each line jumps there and says where the library has the track. */
export function TrackLines({ set, find, onSavePlaylist }: Props) {
  const player = getPlayer()
  const rows = useMemo(() => trackRows(parseTrackList(set.track_list), find), [set.track_list, find])
  // Only a change of the marked line draws the list again, not every `timeupdate`.
  const marked = useSyncExternalStore(
    useCallback((changed: () => void) => followPlayback(player, changed), [player]),
    () => markedLine(player, set.track.path, rows.map((row) => row.line)),
  )
  const { paths, of } = matchedTracks(rows)

  return (
    <div onKeyDown={(event) => keepKeyOnButton(event.nativeEvent)}>
      <ol className={styles.lines}>
        {rows.map(({ line, folder }, index) => {
          const text = [line.artist, line.title].filter(Boolean).join(' – ')
          return (
            <li key={index} aria-current={index === marked || undefined}>
              {line.time === undefined ? (
                <span className={styles.line}>{text}</span>
              ) : (
                <button type="button" className={`ghost ${styles.line}`} disabled={!canJump(line, set.track.duration_seconds)} onClick={() => playFrom(player, set, line.time!)}>
                  <span className={styles.stamp}>{line.stamp}</span>
                  {text}
                </button>
              )}
              {folder && <span className={styles.folder}>{folder}</span>}
            </li>
          )
        })}
      </ol>
      {onMac && (
        <button type="button" className="ghost" disabled={!paths.length || !onSavePlaylist} onClick={() => onSavePlaylist?.(playlistName(set.track.file_name), paths, of)}>
          Save as playlist
        </button>
      )}
    </div>
  )
}
