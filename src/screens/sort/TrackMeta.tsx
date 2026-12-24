import { formatDuration, type TrackInfo } from '../../shared/tracks'

/** Sort screen: every tag of the selected track. */
export function TrackMeta({ track }: { track: TrackInfo | undefined }) {
  return (
    <aside className="panel meta-panel">
      <h3 className="section-label">Track info</h3>
      {!track && <p className="meta-empty">No track loaded.</p>}
      {track && (
        <>
          <div className="meta-grid">
            <div>Title</div>
            <div>{track.title || '-'}</div>
            <div>Artist</div>
            <div>{track.artist || '-'}</div>
            <div>Album</div>
            <div>{track.album || '-'}</div>
            <div>Genre</div>
            <div>{track.genre || '-'}</div>
            <div>BPM</div>
            <div>{track.bpm || '-'}</div>
            <div>Key</div>
            <div>{track.musical_key || '-'}</div>
            <div>Length</div>
            <div>{formatDuration(track.duration_seconds)}</div>
            <div>Bitrate</div>
            <div>{track.bitrate_kbps ? `${track.bitrate_kbps} kbps` : '-'}</div>
            <div>Rating</div>
            <div className="stars-readonly" aria-label={`${track.rating} of 5 stars`}>
              {'★'.repeat(track.rating)}
              <span>{'★'.repeat(5 - track.rating)}</span>
            </div>
            <div>Tag Year</div>
            <div>{track.year || '-'}</div>
            <div>File</div>
            <div className="path">{track.path}</div>
          </div>
          <h4 className="section-label">All tags · {track.tags.length}</h4>
          <ul className="tag-list">
            {track.tags.map((tag) => (
              <li key={`${tag.key}-${tag.value}`}>
                <strong>{tag.key}</strong>: {tag.value}
              </li>
            ))}
          </ul>
        </>
      )}
    </aside>
  )
}
