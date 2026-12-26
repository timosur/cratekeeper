import { useState, type ReactNode } from 'react'
import { missingCount, ofNeedSnippet, type Draft } from './drafts'
import { listedDrafts } from './remote'
import styles from './DraftList.module.css'

type Props = { drafts: Draft[]; open: Draft | null; onOpen: (draft: Draft | null) => void; renderEditor: (draft: Draft) => ReactNode }

/** Releases that are not finished yet; one can be open in the editor. */
export function DraftList({ drafts, open, onOpen, renderEditor }: Props) {
  const [draftFilter, setDraftFilter] = useState('')
  const openId = open?.id
  const shown = listedDrafts(drafts, draftFilter, open)
  // The open one may be gone: another device finished or deleted it.
  const shownCount = shown.filter((draft) => drafts.includes(draft)).length
  return (
    <div className={styles.drafts}>
      <h3>Drafts{drafts.length > 0 && ` (${shownCount === drafts.length ? drafts.length : `${shownCount} of ${drafts.length}`})`}</h3>
      {drafts.length > 0 && (
        <input
          value={draftFilter}
          onChange={(event) => setDraftFilter(event.target.value)}
          placeholder="Filter drafts by ID, artist, release, label, catalog number or track"
          aria-label="Filter drafts"
        />
      )}
      {drafts.length === 0 && <p className="empty-note">No drafts. A release stays here until every track has a snippet.</p>}
      {drafts.length > 0 && shown.length === 0 && <p className="empty-note">No draft matches the filter.</p>}
      <ul>
        {shown.map((draft) => (
          <li key={draft.id}>
            <button type="button" className={draft.id === openId ? styles.active : undefined} onClick={() => onOpen(draft.id === openId ? null : draft)}>
              <code>{draft.id}</code>
              <span>
                {draft.artist} - {draft.title}
              </span>
              <em>{missingCount(draft) ? ofNeedSnippet(missingCount(draft), draft.tracks.length) : 'ready to finish'}</em>
            </button>
            {/* Opens right under its row: with many drafts, an editor below the list is off screen. */}
            {draft.id === openId && renderEditor(draft)}
          </li>
        ))}
      </ul>
    </div>
  )
}
