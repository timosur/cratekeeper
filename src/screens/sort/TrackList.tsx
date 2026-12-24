import { formatDuration, type ActionEntry, type SortMode, type TrackInfo } from '../../shared/tracks'
import sort from './sort.module.css'
import styles from './TrackList.module.css'

export type TrackListState = {
  search: string
  setSearch: (search: string) => void
  sortMode: SortMode
  setSortMode: (mode: SortMode) => void
  /** The incoming tracks that match the search, in order. */
  tracks: TrackInfo[]
}

type Props = TrackListState & {
  selectedIndex: number
  setSelectedIndex: (index: number) => void
  recentActionByTrack: Map<string, ActionEntry>
}

/** Sort screen: the incoming tracks. */
export function TrackList({ search, setSearch, sortMode, setSortMode, tracks, selectedIndex, setSelectedIndex, recentActionByTrack }: Props) {
  return (
    <aside className={styles.panel}>
      <div className={styles.controls}>
        <input
          value={search}
          onChange={(event) => {
            setSearch(event.target.value)
            setSelectedIndex(0)
          }}
          placeholder="Filter tracks (name/tag)"
        />
        <select value={sortMode} onChange={(event) => setSortMode(event.target.value as SortMode)}>
          <option value="name">Name</option>
          <option value="genre">Genre</option>
          <option value="created">Newest added</option>
          <option value="modified">Newest modified</option>
        </select>
      </div>
      <div className={styles.count}>
        <span>Incoming</span>
        <strong>{tracks.length}</strong>
      </div>
      <ul className={styles.list}>
        {tracks.map((track, idx) => (
          // oxlint-disable-next-line jsx-a11y/click-events-have-key-events, jsx-a11y/no-noninteractive-element-interactions -- N and P select tracks by keyboard
          <li
            key={track.path}
            className={idx === selectedIndex ? styles.selected : undefined}
            onClick={() => setSelectedIndex(idx)}
          >
            <div className={styles.text}>
              <strong>{track.title || track.file_name}</strong>
              <span>{track.artist || 'Unknown artist'}</span>
            </div>
            <div className={styles.readout}>
              {track.year && /^\d{4}$/.test(track.year) && <span>{track.year}</span>}
              <span>{formatDuration(track.duration_seconds)}</span>
            </div>
            {recentActionByTrack.get(track.path) && (
              <span className={sort.actionBadge}>{recentActionByTrack.get(track.path)?.label}</span>
            )}
          </li>
        ))}
      </ul>
    </aside>
  )
}
