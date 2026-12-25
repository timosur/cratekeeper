import { onMac } from '../../shared/backend'
import { keepKeyOnButton } from '../../shared/keys'
import sort from './sort.module.css'
import styles from './Actions.module.css'

type Props = {
  otherLabel: string
  canUndo: boolean
  hasTrack: boolean
  onUndo: () => void
  onMoveAcross: () => void
  onDelete: () => void
}

/** Sort screen: what to do with the selected track besides sorting it. */
export function Actions({ otherLabel, canUndo, hasTrack, onUndo, onMoveAcross, onDelete }: Props) {
  return (
    <div className={sort.section}>
      <h3 className={sort.sectionLabel}>Actions</h3>
      <div className={styles.actions} onKeyDown={(event) => keepKeyOnButton(event.nativeEvent)}>
        {/* The phone has Undo in its top bar. */}
        {onMac && (
          <button type="button" onClick={onUndo} disabled={!canUndo}>
            <svg viewBox="0 0 16 16" aria-hidden="true">
              <path d="M6 3 2.5 6.5 6 10M3 6.5h6.5a4 4 0 0 1 0 8H7" />
            </svg>
            Undo <kbd>⌘Z</kbd>
          </button>
        )}
        <button type="button" onClick={onMoveAcross} disabled={!hasTrack} title={`Moves the file to ${otherLabel}'s incoming folder`}>
          <svg viewBox="0 0 16 16" aria-hidden="true">
            <path d="M2.5 8h10M9 4.5 12.5 8 9 11.5" />
          </svg>
          To {otherLabel}
        </button>
        {/* The phone has Trash at the bottom. */}
        {onMac && (
          <button type="button" className="danger" onClick={onDelete} disabled={!hasTrack} title="Moves the file to _BACKUP_ORGANIZE/_TRASH">
            <svg viewBox="0 0 16 16" aria-hidden="true">
              <path d="M2.5 4h11M6 4V2.5h4V4M4 4l.7 9.5h6.6L12 4M6.8 6.5v4.5M9.2 6.5v4.5" />
            </svg>
            Delete <kbd>Del</kbd>
          </button>
        )}
      </div>
    </div>
  )
}
