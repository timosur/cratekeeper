import { useSyncExternalStore } from 'react'
import { isExporting, subscribeExport } from '../library/libraryActions'
import { onMac } from '../shared/backend'
import { keepKeyOnButton } from '../shared/keys'
import { ThemeButton } from './ThemeButton'
import { LIBRARIES, type LibraryId } from '../shared/tracks'
import styles from './Topbar.module.css'

// Jog-wheel ring with level bars sorted low to high; the bars pump while a track plays.
function Logo({ live }: { live: boolean }) {
  return (
    <svg className={live ? `${styles.logo} ${styles.live}` : styles.logo} viewBox="0 0 64 64" width="26" height="26" aria-hidden="true">
      <circle cx="32" cy="32" r="27" fill="none" style={{ stroke: 'var(--logo-ring)' }} strokeWidth="5" />
      <path d="M32 5 A27 27 0 0 1 59 32" fill="none" style={{ stroke: 'var(--deck-blue)' }} strokeWidth="5" strokeLinecap="round" />
      {[14, 20, 26, 32].map((height, idx) => (
        <rect key={height} x={19 + idx * 7} y={45 - height} width="5" height={height} rx="1.5" style={{ fill: 'var(--deck-blue)' }} />
      ))}
    </svg>
  )
}

type Props = {
  libraryId: LibraryId
  /** The library folder is open. */
  open: boolean
  /** A track is playing. */
  live: boolean
  isLoading: boolean
  backingUp: boolean
  backupFolder: string
  onSwitch: (next: LibraryId) => void
  onRescan: () => void
  onExportXml: () => void
  onBackUp: () => void
  onExportDb: () => void
  /** Only on the phone; the window has Undo on Sort and ⌘Z. */
  canUndo: boolean
  onUndo: () => void
}

function LibrarySwitch({ libraryId, onSwitch }: Pick<Props, 'libraryId' | 'onSwitch'>) {
  return (
    <div className={styles.librarySwitch} role="group" aria-label="Library" onKeyDown={(event) => keepKeyOnButton(event.nativeEvent)}>
      {(Object.keys(LIBRARIES) as LibraryId[]).map((id) => (
        <button key={id} type="button" aria-pressed={id === libraryId} onClick={() => onSwitch(id)}>
          {LIBRARIES[id].label}
        </button>
      ))}
    </div>
  )
}

export function Topbar({ libraryId, open, live, isLoading, backingUp, backupFolder, onSwitch, onRescan, onExportXml, onBackUp, onExportDb, canUndo, onUndo }: Props) {
  const { label } = LIBRARIES[libraryId]
  const exporting = useSyncExternalStore(subscribeExport, isExporting)
  if (!onMac)
    return (
      <header className={styles.topbar}>
        <LibrarySwitch libraryId={libraryId} onSwitch={onSwitch} />
        <button type="button" className={styles.undo} disabled={!canUndo} onClick={onUndo}>
          Undo
        </button>
      </header>
    )
  return (
    <header className={styles.topbar}>
      <div className={styles.brand}>
        <Logo live={live} />
        <h1>Cratekeeper</h1>
      </div>
      <LibrarySwitch libraryId={libraryId} onSwitch={onSwitch} />
      <div className={styles.actions}>
        <ThemeButton />
        <button type="button" className="ghost" onClick={onRescan} disabled={isLoading}>
          Rescan
        </button>
        <button type="button" className="ghost" onClick={onExportXml} disabled={!open || exporting} title={`Export ${label} for rekordbox's XML import`}>
          Export XML
        </button>
        <button
          type="button"
          className={`primary ${styles.backupButton}`}
          onClick={onBackUp}
          disabled={!open || backingUp}
          aria-busy={backingUp}
          title={backupFolder ? `Copy new and changed ${label} files to ${backupFolder}` : `Choose a backup folder and copy ${label} to it`}
        >
          <svg viewBox="0 0 16 16" aria-hidden="true">
            <path d={backingUp ? 'M8 2.5A5.5 5.5 0 1 1 2.5 8' : 'M8 10V2.5M5 5.5l3-3 3 3M2.5 9.5v4h11v-4'} />
          </svg>
          {backingUp ? 'Backing up…' : 'Back up'}
        </button>
        <button
          type="button"
          className="primary"
          onClick={onExportDb}
          disabled={!open || exporting}
          title={`Writes ${label}. Close rekordbox first; reload the library in rbxport afterwards`}
        >
          Write to Rekordbox DB
        </button>
      </div>
    </header>
  )
}
