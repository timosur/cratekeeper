import { TrackRow, type SetStatus } from '../../shared/TrackRow'
import type { DraftTrack, Tools } from './drafts'
import vinyl from './vinyl.module.css'

function SnippetCell({ hasSnippet, saving, canCut, onCut }: { hasSnippet: boolean; saving: boolean; canCut: boolean; onCut: () => void }) {
  if (saving) return <span className={vinyl.times}>Saving…</span>
  if (!hasSnippet) return <span className={vinyl.missing}>missing</span>
  return (
    <button type="button" className="ghost" title="Keep only a part of this audio" disabled={!canCut} onClick={onCut}>
      Cut
    </button>
  )
}

type Props = {
  track: DraftTrack
  index: number
  /** The draft's folder, which holds the snippets. */
  dir: string
  tools: Tools | null
  /** This track's snippet is being saved. */
  saving: boolean
  /** Some track's snippet is being saved. */
  locked: boolean
  panelOpen: boolean
  panelHasAudio: boolean
  setStatus: SetStatus
  onEdit: (field: 'position' | 'artist' | 'title', value: string) => void
  onSave: () => void
  onOpen: (mode: 'find' | 'record' | 'cut', source?: string) => void
  onRemove: () => void
}

/** One track of a draft: its editable fields, how to get a snippet, and the snippet's player. */
export function DraftTrackRow({ track, index, dir, tools, saving, locked, panelOpen, panelHasAudio, setStatus, onEdit, onSave, onOpen, onRemove }: Props) {
  const canSnippet = !!tools?.ffmpeg
  return (
    <>
      <tr className={!track.snippet ? vinyl.missingRow : undefined}>
        {(['position', 'artist', 'title'] as const).map((field) => (
          <td key={field}>
            <input
              value={track[field]}
              aria-label={`${field} of track ${index + 1}`}
              onChange={(event) => onEdit(field, event.target.value)}
              onBlur={onSave}
            />
          </td>
        ))}
        <td className={vinyl.rating} aria-label={track.rating ? `${track.rating} stars` : 'Not rated'}>
          {'★'.repeat(track.rating ?? 0)}
        </td>
        <td>
          <SnippetCell
            hasSnippet={!!track.snippet}
            saving={saving}
            canCut={canSnippet && !locked}
            onCut={() => onOpen('cut', `${dir}/${track.snippet}`)}
          />
        </td>
        <td className={vinyl.trackActions}>
            Find
          </button>
          <button type="button" disabled={!canSnippet || locked} onClick={() => onOpen('record')}>
            Record
          </button>
          <button
            type="button"
            className="ghost"
            aria-label={`Remove track ${track.position}`}
            // Panels and saves refer to tracks by index.
            disabled={panelOpen || locked}
            onClick={onRemove}
          >
            ✕
          </button>
        </td>
      </tr>
      {track.snippet && (
        <tr key={track.snippet}>
          <td colSpan={6}>
            {/* Recording and cutting have their own audio; nothing else may play over it. */}
            <ul className={vinyl.player} inert={panelHasAudio}>
              <TrackRow path={`${dir}/${track.snippet}`} label={`${track.artist} - ${track.title}`} setStatus={setStatus} />
            </ul>
          </td>
        </tr>
      )}
    </>
  )
}
