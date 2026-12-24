import type { ActionEntry } from '../../shared/tracks'
import sort from './sort.module.css'
import styles from './ActionLog.module.css'

/** Sort screen: what happened last. */
export function ActionLog({ actionLog }: { actionLog: ActionEntry[] }) {
  return (
    <div className={sort.section}>
      <h3 className={sort.sectionLabel}>Recent actions</h3>
      {actionLog.length === 0 && <p className={styles.empty}>Nothing moved yet.</p>}
      {actionLog.length > 0 && (
        <ul className={styles.list}>
          {actionLog.slice(0, 8).map((entry) => (
            <li key={entry.id}>
              <span className={styles.label}>{entry.label}</span>
              <span className={styles.main}>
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
