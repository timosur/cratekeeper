import { onMac } from '../shared/backend'
import { keepKeyOnButton } from '../shared/keys'
import { LIBRARIES, type LibraryId } from '../shared/tracks'
import type { RootProblem } from '../library/useLibraryRoot'
import styles from './RootNotice.module.css'

type Props = {
  libraryId: LibraryId
  /** The folder that stays open meanwhile, if any. */
  root: string
  problem: RootProblem
  isLoading: boolean
  onCreateIncoming: (problem: RootProblem) => void
  onPickRoot: () => void
  onDismiss: () => void
  onSwitch: (next: LibraryId) => void
}

/** Why a folder can't be opened as the library, and the ways out. */
export function RootNotice({ libraryId, root, problem, isLoading, onCreateIncoming, onPickRoot, onDismiss, onSwitch }: Props) {
  const { label, other } = LIBRARIES[libraryId]
  // The folders are only chosen on the Mac.
  if (!onMac) return <p role="alert">{problem.message}</p>
  return (
    <article className="card settings-card" role="alert">
      <header>
        <div>
          <h3>
            {problem.status === 'missing'
              ? `The ${label} folder does not exist`
              : problem.status === 'no_incoming'
                ? `${label} has no incoming folder`
                : `This folder can't be used for ${label}`}
          </h3>
          <p>
            {problem.status === 'missing'
              ? 'Choose another folder, or connect the disk it is on and rescan.'
              : problem.status === 'no_incoming'
                ? 'New tracks wait in a folder called 00 New until you sort them. Create it in this folder?'
                : problem.message}
          </p>
          <code className="settings-path">{problem.root}</code>
        </div>
        <div className={styles.actions} onKeyDown={(event) => keepKeyOnButton(event.nativeEvent)}>
          {problem.status === 'no_incoming' && (
            <button type="button" className="primary" onClick={() => onCreateIncoming(problem)} disabled={isLoading}>
              Create 00 New
            </button>
          )}
          <button type="button" onClick={onPickRoot} disabled={isLoading}>
            Choose folder…
          </button>
          {root ? (
            <button type="button" className="ghost" onClick={onDismiss}>
              Keep current folder
            </button>
          ) : (
            <button type="button" className="ghost" onClick={() => onSwitch(other)}>
              Switch to {LIBRARIES[other].label}
            </button>
          )}
        </div>
      </header>
    </article>
  )
}
