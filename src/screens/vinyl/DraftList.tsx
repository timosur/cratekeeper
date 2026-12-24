import { useState, type ReactNode } from 'react'
import { draftMatches, missingCount, type Draft } from './drafts'
import styles from './DraftList.module.css'

type Props = { drafts: Draft[]; openId: string | null; onOpen: (id: string | null) => void; renderEditor: (draft: Draft) => ReactNode }

/** Releases that are not finished yet; one can be open in the editor. */
export function DraftList({ drafts, openId, onOpen, renderEditor }: Props) {
  const [draftFilter, setDraftFilter] = useState('')
  const shownDrafts = drafts.filter((draft) => draftMatches(draft, draftFilter))
  return (
    <div className={styles.drafts}>
      <h3>Drafts{drafts.length > 0 && ` (${shownDrafts.length === drafts.length ? drafts.length : `${shownDrafts.length} of ${drafts.length}`})`}</h3>
      {drafts.length > 0 && (
        <input
          value={draftFilter}
          onChange={(event) => setDraftFilter(event.target.value)}
          placeholder="Filter drafts by ID, artist, release, label, catalog number or track"
          aria-label="Filter drafts"
        />
      )}
      {drafts.length === 0 && <p className="empty-note">No drafts. A release stays here until every track has a snippet.</p>}
      {drafts.length > 0 && shownDrafts.length === 0 && <p className="empty-note">No draft matches the filter.</p>}
      <ul>
        {shownDrafts.map((draft) => (
          <li key={draft.id}>
            <button type="button" className={draft.id === openId ? styles.active : undefined} onClick={() => onOpen(draft.id === openId ? null : draft.id)}>
              <code>{draft.id}</code>
              <span>
                {draft.artist} - {draft.title}
              </span>
              <em>{missingCount(draft) ? `${missingCount(draft)} of ${draft.tracks.length} need a snippet` : 'ready to finish'}</em>
            </button>
            {/* Opens right under its row: with many drafts, an editor below the list is off screen. */}
            {draft.id === openId && renderEditor(draft)}
          </li>
        ))}
      </ul>
    </div>
  )
}
