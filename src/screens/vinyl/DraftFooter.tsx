import { useState } from 'react'
import { missingCount, type Draft } from './drafts'
import vinyl from './vinyl.module.css'

type Props = { draft: Draft; busy: string; saving: boolean; onDelete: () => void; onFinish: () => void }

/** Deletes the draft after asking, or finishes it once every track has a snippet. */
export function DraftFooter({ draft, busy, saving, onDelete, onFinish }: Props) {
  const [confirmDelete, setConfirmDelete] = useState(false)
  const missing = missingCount(draft)
  return (
    <footer className={vinyl.draftActions}>
      {confirmDelete ? (
        <>
          <span>Delete draft {draft.id} and its snippets?</span>
          <button type="button" onClick={() => onDelete()}>
            Delete
          </button>
          <button type="button" className="ghost" onClick={() => setConfirmDelete(false)}>
            Keep
          </button>
        </>
      ) : (
        <button type="button" className="ghost" onClick={() => setConfirmDelete(true)}>
          Delete draft
        </button>
      )}
      <span className={vinyl.spacer} />
      {missing > 0 && <span className={vinyl.missing}>{missing} track{missing === 1 ? '' : 's'} still need a snippet</span>}
      <button type="button" className="primary" disabled={missing > 0 || draft.tracks.length === 0 || !!busy || saving} onClick={() => onFinish()}>
        {busy === 'Writing MP3s…' ? busy : 'Finish'}
      </button>
    </footer>
  )
}
