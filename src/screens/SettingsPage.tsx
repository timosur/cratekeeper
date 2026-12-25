import { useEffect, useSyncExternalStore, type ReactNode } from 'react'
import { getPhone, pairPhone, subscribePhone, turnPhone, unpairPhones, watchPhone } from '../library/phone'
import { LIBRARIES, type LibraryId } from '../shared/tracks'
import styles from './SettingsPage.module.css'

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

function PhonePart() {
  const { on, url, phones, code, message, busy } = useSyncExternalStore(subscribePhone, getPhone)
  useEffect(() => watchPhone(window), [])
  return (
    <>
      <header>
        <div>
          <h3>Phone</h3>
          <p>{on ? 'Works while Cratekeeper is open and the Mac is awake.' : 'Lets paired phones on your network or VPN reach Cratekeeper, for both libraries.'}</p>
          <code className="settings-path">{on ? (url ?? 'No network connection') : 'Off'}</code>
        </div>
        <button type="button" aria-label={on ? 'Turn off phone access' : 'Turn on phone access'} onClick={() => void turnPhone(!on)} disabled={busy}>
          {on ? 'Turn off' : 'Turn on'}
        </button>
      </header>
      <header>
        <div>
          <p>{phones === 1 ? '1 paired phone' : `${phones} paired phones`}</p>
          <div role="status">
            {code && (
              <p>
                Enter this code on the phone within 5 minutes: <code className="settings-path">{code}</code>
              </p>
            )}
            {message && <p>{message}</p>}
          </div>
        </div>
        <div className={styles.actions}>
          <button type="button" onClick={() => void pairPhone()} disabled={!on || busy}>
            Pair a phone
          </button>
          <button type="button" onClick={() => void unpairPhones()} disabled={phones === 0}>
            Unpair all
          </button>
        </div>
      </header>
    </>
  )
}

export function SettingsPage({ libraryId, root, notice, isLoading, backupFolder, backingUp, onPickRoot, onPickBackupFolder }: Props) {
  const { label, hasYears } = LIBRARIES[libraryId]
  return (
    <section className="page">
      <div className="page-head">
        <h2>Settings</h2>
      </div>
      {notice}
      <article className="card settings-card">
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
        <PhonePart />
      </article>
    </section>
  )
}
