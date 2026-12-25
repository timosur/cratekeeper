import { useRef, useState } from 'react'
import { onMac } from '../../shared/backend.ts'
import { CutPanel } from './CutPanel'
import { DraftFooter } from './DraftFooter'
import type { Tools } from './drafts'
import { DraftTrackRow } from './DraftTrackRow'
import { RecordPanel } from './RecordPanel'
import { recordingsFor, type Recording } from './remote'
import { useDraft, type DraftOptions } from './useDraft'
import { useSpaceToggle } from './useSpaceToggle'
import vinyl from './vinyl.module.css'

type Panel = { track: number; mode: 'find' | 'record' | 'cut'; source?: string }

/** An open draft: its tracks, the panel that gets a track's audio, and finishing it. */
export function DraftEditor({ tools, recording, ...options }: DraftOptions & { tools: Tools | null; recording?: Recording }) {
  const { root, setStatus, fail } = options
  const { draft, busy, saving, persist, editTrack, saveSnippet, finish, remove } = useDraft(options)
  // A recording found running opens at its track, where "Stop" is.
  const [panel, setPanel] = useState<Panel | null>(() => {
    if (!recording) return null
    const track = draft.tracks.findIndex((_, index) => recordingsFor([recording], root, draft, index).mine)
    return { track: Math.max(track, 0), mode: 'record' }
  })
  const tableRef = useRef<HTMLTableElement>(null)
  const lastPlayedRef = useRef<HTMLAudioElement | null>(null)
  const dir = `${root}/_VINYL/drafts/${draft.id}`
  const panelHasAudio = panel?.mode === 'record' || panel?.mode === 'cut' || !!panel?.source

  // Space continues the snippet played last, or starts the first one.
  useSpaceToggle(() => {
    const last = lastPlayedRef.current
    const audio = last?.isConnected ? last : tableRef.current?.querySelector('audio')
    if (audio) void (audio.paused ? audio.play() : audio.pause())
  }, !panelHasAudio)

  const openPanel = (next: Panel) => {
    lastPlayedRef.current?.pause()
    setPanel(next)
  }

  const save = async (track: number, source: string, start?: number, end?: number) => {
    if (await saveSnippet(track, source, start, end)) setPanel(null)
  }

  const saveWhole = (track: number, source: string) => {
    setPanel(null)
    void save(track, source)
  }

  return (
    <article className={vinyl.record}>
      <header>
        {draft.cover_url ? <img src={draft.cover_url} alt="" /> : <span className={vinyl.thumb} />}
        <div>
          <h3>
            <code>{draft.id}</code> {draft.artist} - {draft.title}
          </h3>
          <p>{[draft.label, draft.catno, draft.year, draft.format].filter(Boolean).join(' · ')}</p>
        </div>
      </header>

      <table ref={tableRef} className={vinyl.tracks} onPlayCapture={(event) => (lastPlayedRef.current = event.target as HTMLAudioElement)}>
        <thead>
          <tr>
            <th>Pos.</th>
            <th>Artist</th>
            <th>Title</th>
            <th>Rating</th>
            <th>Snippet</th>
            <th aria-label="Actions" />
          </tr>
        </thead>
        <tbody>
          {draft.tracks.map((track, index) => (
            <DraftTrackRow
              key={index}
              track={track}
              index={index}
              dir={dir}
              tools={tools}
              saving={saving === index}
              locked={saving !== null}
              panelOpen={!!panel}
              panelHasAudio={panelHasAudio}
              setStatus={setStatus}
              onEdit={(field, value) => editTrack(index, field, value)}
              onSave={() => void persist()}
              onOpen={(mode, source) => openPanel({ track: index, mode, source })}
              onRemove={() => void persist((d) => ({ ...d, tracks: d.tracks.filter((_, i) => i !== index) }))}
            />
          ))}
        </tbody>
      </table>
      <button
        type="button"
        className="ghost"
        onClick={() => void persist((d) => ({ ...d, tracks: [...d.tracks, { position: '', artist: d.artist, title: '', snippet: null }] }))}
      >
        + Add track
      </button>

      {panel?.mode === 'find' && (
          key={panel.track}
          root={root}
          draft={draft}
          track={panel.track}
          fail={fail}
          source={panel.source}
          saving={saving !== null}
          onLoaded={(source) => openPanel({ ...panel, source })}
          onSave={(source, start, end) => void save(panel.track, source, start, end)}
          onBack={() => setPanel({ ...panel, source: undefined })}
          onRecord={() => openPanel({ ...panel, mode: 'record' })}
          onClose={() => setPanel(null)}
        />
      )}
      {panel?.mode === 'record' && (
        <RecordPanel
          // A phone's panel looks after one track; the Mac's stays, with what it records.
          key={onMac ? 'mac' : panel.track}
          root={root}
          draft={draft}
          track={panel.track}
          fail={fail}
          onRecorded={(source) => saveWhole(panel.track, source)}
          onClose={() => setPanel(null)}
        />
      )}
      {panel?.mode === 'cut' && panel.source && (
        <CutPanel
          source={panel.source}
          label={`${draft.tracks[panel.track]?.position} ${draft.tracks[panel.track]?.title}`}
          busy={saving === null ? '' : 'Cutting…'}
          onSave={(start, end) => void save(panel.track, panel.source!, start, end)}
          onClose={() => setPanel(null)}
        />
      )}

      <DraftFooter draft={draft} busy={busy} saving={saving !== null} onDelete={() => void remove()} onFinish={() => void finish()} />
    </article>
  )
}
