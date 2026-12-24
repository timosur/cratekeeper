import type { ReactNode } from 'react'
import { LIBRARIES, type LibraryId } from '../shared/tracks'

type Props = {
  libraryId: LibraryId
  root: string
  /** Why the last picked folder could not be opened. */
  notice: ReactNode
  isLoading: boolean
  backupFolder: string
  backingUp: boolean
  onPickRoot: () => void
  onPickBackupFolder: () => void
}

export function SettingsPage({ libraryId, root, notice, isLoading, backupFolder, backingUp, onPickRoot, onPickBackupFolder }: Props) {
  const { label, hasYears } = LIBRARIES[libraryId]
  return (
    <section className="dupes-page">
      <div className="dupes-head">
        <h2>Settings</h2>
      </div>
      {notice}
      <article className="dupe-card settings-card">
        <header>
          <div>
            <h3>{label} folder</h3>
            <p>
              Holds your {hasYears ? 'Genre/Year' : 'genre'} folders and the incoming folder, <code>00 New</code> or <code>00_NEW_IN</code>.
            </p>
            <code className="settings-path">{root || 'Not set'}</code>
          </div>
          <button type="button" aria-label={`Choose ${label} folder`} onClick={onPickRoot} disabled={isLoading}>
            Choose…
          </button>
        </header>
        <header>
          <div>
            <h3>Backup folder</h3>
            <p>A folder on your NAS, used for both libraries; each gets its own backup in it. Connect the file share in Finder first (⌘K).</p>
            <code className="settings-path">{backupFolder || 'Not set'}</code>
          </div>
          <button type="button" aria-label="Choose backup folder" onClick={onPickBackupFolder} disabled={backingUp}>
            Choose…
          </button>
        </header>
      </article>
    </section>
  )
}
