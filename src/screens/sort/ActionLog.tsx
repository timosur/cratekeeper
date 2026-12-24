import type { ActionEntry } from '../../shared/tracks'

/** Sort screen: what happened last. */
export function ActionLog({ actionLog }: { actionLog: ActionEntry[] }) {
  return (
    <div className="move-box">
      <h3 className="section-label">Recent actions</h3>
      {actionLog.length === 0 && <p className="changelog-empty">Nothing moved yet.</p>}
      {actionLog.length > 0 && (
        <ul className="changelog-list">
          {actionLog.slice(0, 8).map((entry) => (
            <li key={entry.id}>
              <span className="log-label">{entry.label}</span>
              <span className="log-main">
                {entry.trackName && entry.detail
                  ? `${entry.trackName} (${entry.detail})`
                  : entry.trackName || entry.detail || '-'}
              </span>
            </li>
          ))}
        </ul>
      )}
    </div>
  )
}
