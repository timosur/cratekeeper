import { convertFileSrc, invoke } from '@tauri-apps/api/core'
import { listen } from '@tauri-apps/api/event'
import { openUrl } from '@tauri-apps/plugin-opener'
import { Fragment, useCallback, useEffect, useRef, useState } from 'react'
import WaveSurfer from 'wavesurfer.js'
import RegionsPlugin, { type Region } from 'wavesurfer.js/dist/plugins/regions.esm.js'
import type { StickerRecord, StickerTrack } from './sticker'
import { TrackRow, type SetStatus } from '../../shared/TrackRow'
import { drawLevels } from '../../shared/waveform'

type Video = { url: string; title: string; channel: string; duration_seconds?: number | null }
// rating/bpm/key come from the vinyl-manager import and are written at Finish.
type DraftTrack = { position: string; artist: string; title: string; snippet?: string | null; rating?: number | null; bpm?: number | null; key?: string | null }
type Draft = {
  id: string
  discogs_id?: number | null
  discogs_url: string
  artist: string
  title: string
  label: string
  catno: string
  year: string
  format: string
  styles: string
  notes: string
  cover_url: string
  videos: Video[]
  tracks: DraftTrack[]
}
type DiscogsResult = { id: number; title: string; label: string; catno: string; year: string; format: string; thumb: string }
type AudioInput = { index: number; name: string }

const TOKEN_REJECTED = 'Discogs rejected the token.'
const DISCOGS_RELEASE_URL = /discogs\.com\/(?:[a-z]{2}\/)?release\/(\d+)/i
const REGION_COLOUR = 'rgba(47, 155, 255, 0.25)'

const clock = (seconds?: number | null) => {
  if (seconds == null || !Number.isFinite(seconds)) return ''
  const s = Math.max(0, seconds)
  return `${Math.floor(s / 60)}:${(s % 60).toFixed(1).padStart(4, '0')}`
}
const missingCount = (draft: Draft) => draft.tracks.filter((track) => !track.snippet).length

/** Space plays/pauses while the calling component is mounted and `enabled`. */
function useSpaceToggle(toggle: () => void, enabled = true) {
  const toggleRef = useRef(toggle)
  useEffect(() => {
    toggleRef.current = toggle
  })

  useEffect(() => {
    if (!enabled) return
    const onKeyDown = (event: KeyboardEvent) => {
      const tag = (event.target as HTMLElement | null)?.tagName
      if (event.key !== ' ' || tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return
      // Capture phase + stop: the app's own Space handler would pause it again on this screen.
      event.preventDefault()
      event.stopImmediatePropagation()
      if (!event.repeat) toggleRef.current()
    }
    window.addEventListener('keydown', onKeyDown, true)
    return () => window.removeEventListener('keydown', onKeyDown, true)
  }, [enabled])
}

/** Table row under a track: starts playing at once, with the same waveform and controls as the Library rows. */
function PlayerRow({ path, label, setStatus }: { path: string; label: string; setStatus: SetStatus }) {
  const listRef = useRef<HTMLUListElement>(null)
  useSpaceToggle(() => {
    const audio = listRef.current?.querySelector('audio')
    if (audio) void (audio.paused ? audio.play() : audio.pause())
  })
  return (
    <tr>
      <td colSpan={5}>
        <ul ref={listRef} className="vinyl-player">
          <TrackRow onDemand opened path={path} label={label} setStatus={setStatus} />
        </ul>
      </td>
    </tr>
  )
}

interface VinylRecord extends StickerRecord {
  catno: string
  year: string
  tracks: (StickerTrack & { location: string })[]
}

type CollectionProps = { root: string; setStatus: SetStatus; onAdd: () => void; onPrint: () => void; onChanged: () => void }

/** Finished vinyls: the [VINYL …] MP3s in the library, grouped by record ID. */
export function VinylCollection({ root, setStatus, onAdd, onPrint, onChanged }: CollectionProps) {
  const [records, setRecords] = useState<VinylRecord[] | null>(null)
  const [filter, setFilter] = useState('')
  const [confirmId, setConfirmId] = useState<string | null>(null)
  const [playing, setPlaying] = useState<string | null>(null)

  const load = useCallback(async () => {
    try {
      setRecords(await invoke<VinylRecord[]>('vinyl_records', { root }))
    } catch (error) {
      setStatus(String(error))
    }
  }, [root, setStatus])

  useEffect(() => {
    if (root) void load()
    return () => setPlaying(null)
  }, [root, load])

  const remove = async (record: VinylRecord) => {
    setPlaying(null)
    try {
      const moved = await invoke<number>('vinyl_delete_record', { root, id: record.id })
      setStatus(`${record.id} deleted: ${moved} track${moved === 1 ? '' : 's'} moved to _BACKUP_ORGANIZE/_TRASH.`)
      setConfirmId(null)
      await load()
      onChanged()
    } catch (error) {
      setStatus(String(error))
    }
  }

  const query = filter.trim().toLowerCase()
  const shown = (records ?? []).filter(
    (record) =>
      !query ||
      [record.id, record.release, record.label, record.catno, record.year, ...record.tracks.flatMap((t) => [t.artist, t.title])]
        .join(' ')
        .toLowerCase()
        .includes(query),
  )
  const trackCount = (records ?? []).reduce((sum, record) => sum + record.tracks.length, 0)

  return (
    <section className="vinyl-page">
      <div className="vinyl-collection-head">
        <div className="dupes-head">
          <h2>Vinyls</h2>
          <p>
            {records === null
              ? 'Reading the library…'
              : `${records.length} record${records.length === 1 ? '' : 's'}, ${trackCount} track${trackCount === 1 ? '' : 's'}. Each record is its [VINYL …] MP3s in the library.`}
          </p>
        </div>
        <div className="sticker-actions">
          <button type="button" onClick={onPrint}>
            Print stickers
          </button>
          <button type="button" className="primary" onClick={onAdd}>
            Add vinyl
          </button>
        </div>
      </div>
      <input value={filter} onChange={(event) => (setFilter(event.target.value), setPlaying(null))} placeholder="Filter by ID, release, label, catalog number, artist or title" aria-label="Filter vinyls" />
      {records && shown.length === 0 && <p className="vinyl-empty">{records.length ? 'No record matches the filter.' : 'No vinyls yet. Add one with Add vinyl.'}</p>}
      {shown.map((record) => (
        <article key={record.id} className="vinyl-draft">
          <header>
            <div>
              <h3>
                <code>{record.id}</code> {record.release || 'Unknown release'}
              </h3>
              <p>{[record.label, record.catno, record.year].filter(Boolean).join(' · ')}</p>
            </div>
            <span className="vinyl-spacer" />
            {confirmId === record.id ? (
              <>
                <span>
                  Move {record.tracks.length} track{record.tracks.length === 1 ? '' : 's'} to the trash?
                </span>
                <button type="button" onClick={() => void remove(record)}>
                  Delete
                </button>
                <button type="button" className="ghost" onClick={() => setConfirmId(null)}>
                  Keep
                </button>
              </>
            ) : (
              <button type="button" className="ghost" onClick={() => setConfirmId(record.id)}>
                Delete record
              </button>
            )}
          </header>
          <table className="vinyl-tracks">
            <tbody>
              {record.tracks.map((track) => (
                <Fragment key={track.path}>
                  <tr>
                    <td>{track.position}</td>
                    <td>
                      {track.artist} - {track.title}
                    </td>
                    <td className="vinyl-location">{track.location}</td>
                    <td aria-label={`${track.stars} stars`}>{'★'.repeat(track.stars)}</td>
                    <td>
                      <button type="button" className="ghost" onClick={() => setPlaying(playing === track.path ? null : track.path)}>
                        {playing === track.path ? 'Close' : '▶ Play'}
                      </button>
                    </td>
                  </tr>
                  {playing === track.path && <PlayerRow path={track.path} label={`${track.artist} - ${track.title}`} setStatus={setStatus} />}
                </Fragment>
              ))}
            </tbody>
          </table>
        </article>
      ))}
    </section>
  )
}

type Props = { libraryId: string; otherRootKey: string; root: string; setStatus: SetStatus; onDraftCount: (count: number) => void; onFinished: () => void; onFinishFailed: (message: string) => void }

// oxlint-disable-next-line max-lines-per-function -- to be split up; do not add to it
export function VinylPage({ libraryId, otherRootKey, root, setStatus, onDraftCount, onFinished, onFinishFailed }: Props) {
  const [tools, setTools] = useState<Tools | null>(null)
  const [hasToken, setHasToken] = useState<boolean | null>(null)
  const [tokenInput, setTokenInput] = useState('')
  const [query, setQuery] = useState('')
  const [results, setResults] = useState<DiscogsResult[]>([])
  const [busy, setBusy] = useState('')
  const [duplicate, setDuplicate] = useState<{ discogsId: number; existingId: string } | null>(null)
  const [drafts, setDrafts] = useState<Draft[]>([])
  const [openId, setOpenId] = useState<string | null>(null)
  const [draftFilter, setDraftFilter] = useState('')

  const fail = useCallback((error: unknown) => {
    const message = String(error)
    if (message.includes(TOKEN_REJECTED)) setHasToken(false)
    setStatus(message)
  }, [setStatus])

  const loadDrafts = useCallback(async () => {
    try {
      const found = await invoke<Draft[]>('vinyl_list_drafts', { root })
      setDrafts(found)
      onDraftCount(found.length)
    } catch (error) {
      fail(error)
    }
  }, [root, fail, onDraftCount])

  useEffect(() => {
    void invoke<Tools>('vinyl_tools').then(setTools)
    void invoke<boolean>('vinyl_has_token').then(setHasToken)
  }, [])

  useEffect(() => {
    if (root) void loadDrafts()
  }, [root, loadDrafts])

  const saveToken = async () => {
    try {
      await invoke('vinyl_set_token', { token: tokenInput })
      setTokenInput('')
      setHasToken(true)
      setStatus('Discogs token saved in the Keychain.')
    } catch (error) {
      fail(error)
    }
  }

  const createDraft = async (discogsId: number, allowDuplicate = false) => {
    setBusy('Loading release from Discogs…')
    setDuplicate(null)
    try {
      const created = await invoke<{ draft?: Draft | null; existing_id?: string | null }>('vinyl_create_draft', {
        library: libraryId,
        root,
        otherRoot: localStorage.getItem(otherRootKey),
        discogsId,
        allowDuplicate,
      })
      if (created.existing_id) {
        setDuplicate({ discogsId, existingId: created.existing_id })
      } else if (created.draft) {
        await loadDrafts()
        setOpenId(created.draft.id)
        setResults([])
        setQuery('')
        setStatus(`Draft ${created.draft.id} created: ${created.draft.artist} - ${created.draft.title}`)
      }
    } catch (error) {
      fail(error)
    } finally {
      setBusy('')
    }
  }

  const search = async () => {
    const releaseId = query.match(DISCOGS_RELEASE_URL)?.[1]
    if (releaseId) return createDraft(Number(releaseId))
    setBusy('Searching Discogs…')
    setDuplicate(null)
    try {
      const found = await invoke<DiscogsResult[]>('vinyl_search', { query })
      setResults(found)
      setStatus(found.length ? `${found.length} Discogs releases found. Pick one.` : 'Nothing found on Discogs.')
    } catch (error) {
      fail(error)
    } finally {
      setBusy('')
    }
  }

  const draftQuery = draftFilter.trim().toLowerCase()
  const shownDrafts = drafts.filter(
    (draft) =>
      !draftQuery ||
      [draft.id, draft.artist, draft.title, draft.label, draft.catno, ...draft.tracks.flatMap((t) => [t.artist, t.title])]
        .join(' ')
        .toLowerCase()
        .includes(draftQuery),
  )

  return (
    <section className="vinyl-page">
      <div className="dupes-head">
        <h2>Add vinyl</h2>
        <p>Find the release on Discogs, give every track a snippet, then finish it into the incoming folder.</p>
      </div>

      {missingTools.length > 0 && (
        <p className="vinyl-notice" role="alert">
          {missingTools.join(' and ')} {missingTools.length > 1 ? 'are' : 'is'} missing. Snippets need it: run{' '}
          <code>brew install {missingTools.join(' ')}</code> in Terminal, then reopen this screen.
        </p>
      )}

      {hasToken === false && (
        <form
          className="vinyl-token"
          onSubmit={(event) => {
            event.preventDefault()
            void saveToken()
          }}
        >
          <p>
            Add vinyl needs a Discogs personal access token. Create one under{' '}
            <a href="https://www.discogs.com/settings/developers" onClick={(event) => (event.preventDefault(), void openUrl('https://www.discogs.com/settings/developers'))}>
              Discogs → Settings → Developers
            </a>{' '}
            and paste it here. It is kept in the macOS Keychain.
          </p>
          <input type="password" value={tokenInput} onChange={(event) => setTokenInput(event.target.value)} placeholder="Discogs token" aria-label="Discogs token" />
          <button type="submit" className="primary" disabled={!tokenInput.trim()}>
            Save token
          </button>
        </form>
      )}

      {hasToken && (
        <form
          className="vinyl-search"
          onSubmit={(event) => {
            event.preventDefault()
            void search()
          }}
        >
          <input
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            placeholder="Artist, title, catalog number, barcode or Discogs release URL"
            aria-label="Search Discogs"
          />
          <button type="submit" className="primary" disabled={!query.trim() || !!busy}>
            {busy || 'Search'}
          </button>
        </form>
      )}

      {duplicate && (
        <p className="vinyl-notice" role="alert">
          This release is already in your libraries or drafts as <strong>{duplicate.existingId}</strong>.{' '}
          <button type="button" onClick={() => void createDraft(duplicate.discogsId, true)}>
            Add another copy
          </button>{' '}
          <button type="button" className="ghost" onClick={() => setDuplicate(null)}>
            Cancel
          </button>
        </p>
      )}

      {results.length > 0 && (
        <ul className="vinyl-results">
          {results.map((result) => (
            <li key={result.id}>
              {result.thumb ? <img src={result.thumb} alt="" /> : <span className="vinyl-thumb" />}
              <div>
                <strong>{result.title}</strong>
                <span>{[result.label, result.catno, result.year, result.format].filter(Boolean).join(' · ')}</span>
              </div>
              <button type="button" disabled={!!busy} onClick={() => void createDraft(result.id)}>
                Add
              </button>
            </li>
          ))}
        </ul>
      )}

      <div className="vinyl-drafts">
        <h3>Drafts{drafts.length > 0 && ` (${shownDrafts.length === drafts.length ? drafts.length : `${shownDrafts.length} of ${drafts.length}`})`}</h3>
        {drafts.length > 0 && (
          <input
            value={draftFilter}
            onChange={(event) => setDraftFilter(event.target.value)}
            placeholder="Filter drafts by ID, artist, release, label, catalog number or track"
            aria-label="Filter drafts"
          />
        )}
        {drafts.length === 0 && <p className="vinyl-empty">No drafts. A release stays here until every track has a snippet.</p>}
        {drafts.length > 0 && shownDrafts.length === 0 && <p className="vinyl-empty">No draft matches the filter.</p>}
        <ul>
          {shownDrafts.map((draft) => (
            <li key={draft.id}>
              <button type="button" className={draft.id === openId ? 'active' : ''} onClick={() => setOpenId(draft.id === openId ? null : draft.id)}>
                <code>{draft.id}</code>
                <span>
                  {draft.artist} - {draft.title}
                </span>
                <em>{missingCount(draft) ? `${missingCount(draft)} of ${draft.tracks.length} need a snippet` : 'ready to finish'}</em>
              </button>
              {/* Opens right under its row: with many drafts, an editor below the list is off screen. */}
              {draft.id === openId && (
                <DraftEditor
                  key={draft.id}
                  root={root}
                  initial={draft}
                  tools={tools}
                  setStatus={setStatus}
                  fail={fail}
                  onChanged={(changed) => setDrafts((all) => all.map((d) => (d.id === changed.id ? changed : d)))}
                  onFinishFailed={onFinishFailed}
                  onClosed={async (finished) => {
                    setOpenId(null)
                    await loadDrafts()
                    if (finished) onFinished()
                  }}
                />
              )}
            </li>
          ))}
        </ul>
      </div>

    </section>
  )
}

type EditorProps = {
  root: string
  initial: Draft
  tools: Tools | null
  setStatus: SetStatus
  fail: (error: unknown) => void
  onChanged: (draft: Draft) => void
  onFinishFailed: (message: string) => void
  onClosed: (finished: boolean) => void | Promise<void>
}

type Panel = { track: number; mode: 'find' | 'record' | 'cut'; source?: string }

function SnippetCell({ hasSnippet, saving, canCut, onCut }: { hasSnippet: boolean; saving: boolean; canCut: boolean; onCut: () => void }) {
  if (saving) return <span className="vinyl-times">Saving…</span>
  if (!hasSnippet) return <span className="vinyl-missing">missing</span>
  return (
    <button type="button" className="ghost" title="Keep only a part of this audio" disabled={!canCut} onClick={onCut}>
      Cut
    </button>
  )
}

type FooterProps = { draft: Draft; busy: string; saving: boolean; onDelete: () => void; onFinish: () => void }

function DraftFooter({ draft, busy, saving, onDelete, onFinish }: FooterProps) {
  const [confirmDelete, setConfirmDelete] = useState(false)
  const missing = missingCount(draft)
  return (
    <footer className="vinyl-draft-actions">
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
      <span className="vinyl-spacer" />
      {missing > 0 && <span className="vinyl-missing">{missing} track{missing === 1 ? '' : 's'} still need a snippet</span>}
      <button type="button" className="primary" disabled={missing > 0 || draft.tracks.length === 0 || !!busy || saving} onClick={() => onFinish()}>
        {busy === 'Writing MP3s…' ? busy : 'Finish'}
      </button>
    </footer>
  )
}

// oxlint-disable-next-line max-lines-per-function -- to be split up; do not add to it
function DraftEditor({ root, initial, tools, setStatus, fail, onChanged, onFinishFailed, onClosed }: EditorProps) {
  const [draft, setDraft] = useState(initial)
  const [panel, setPanel] = useState<Panel | null>(null)
  const [busy, setBusy] = useState('')
  const [saving, setSaving] = useState<number | null>(null)
  const tableRef = useRef<HTMLTableElement>(null)
  const lastPlayedRef = useRef<HTMLAudioElement | null>(null)
  const dir = `${root}/_VINYL/drafts/${draft.id}`
  const canSnippet = !!tools?.ffmpeg
  const panelHasAudio = panel?.mode === 'record' || panel?.mode === 'cut'

  // Space continues the snippet played last, or starts the first one.
  useSpaceToggle(() => {
    const last = lastPlayedRef.current
    const audio = last?.isConnected ? last : tableRef.current?.querySelector('audio')
    if (audio) void (audio.paused ? audio.play() : audio.pause())
  }, !panelHasAudio)

  const persist = async (next: Draft) => {
    setDraft(next)
    try {
      const saved = await invoke<Draft>('vinyl_save_draft', { root, draft: next })
      onChanged(saved)
    } catch (error) {
      fail(error)
    }
  }

  const editTrack = (index: number, field: 'position' | 'artist' | 'title', value: string) =>
    setDraft((d) => ({ ...d, tracks: d.tracks.map((t, i) => (i === index ? { ...t, [field]: value } : t)) }))

  const openPanel = (next: Panel) => {
    lastPlayedRef.current?.pause()
    setPanel(next)
  }

  // Without an end the whole audio is kept.
  const save = async (track: number, source: string, start = 0, end: number | null = null) => {
    setSaving(track)
    try {
      const saved = await invoke<Draft>('vinyl_cut', { root, id: draft.id, track, source, start, end })
      // Only the snippet: the user may be typing in another field while a long track is saved.
      setDraft((d) => ({ ...d, tracks: d.tracks.map((t, i) => (i === track ? { ...t, snippet: saved.tracks[track]?.snippet } : t)) }))
      onChanged(saved)
      setStatus(`Snippet saved for ${saved.tracks[track]?.position}${end === null ? '' : `: ${clock(end - start)} long`}.`)
      setPanel(null)
    } catch (error) {
      fail(end === null ? `${String(error)} The audio is still in ${source}` : error)
    } finally {
      setSaving(null)
    }
  }

  const saveWhole = (track: number, source: string) => {
    setPanel(null)
    void save(track, source)
  }

  const finish = async () => {
    setBusy('Writing MP3s…')
    try {
      const written = await invoke<string[]>('vinyl_finish', { root, id: draft.id })
      setStatus(`${draft.id} finished: ${written.length} vinyl track${written.length === 1 ? '' : 's'} added to the incoming folder.`)
      await onClosed(true)
    } catch (error) {
      fail(error)
      onFinishFailed(String(error))
    } finally {
      setBusy('')
    }
  }

  const remove = async () => {
    try {
      await invoke('vinyl_delete_draft', { root, id: draft.id })
      setStatus(`Draft ${draft.id} deleted.`)
      await onClosed(false)
    } catch (error) {
      fail(error)
    }
  }

  return (
    <article className="vinyl-draft">
      <header>
        {draft.cover_url ? <img src={draft.cover_url} alt="" /> : <span className="vinyl-thumb" />}
        <div>
          <h3>
            <code>{draft.id}</code> {draft.artist} - {draft.title}
          </h3>
          <p>{[draft.label, draft.catno, draft.year, draft.format].filter(Boolean).join(' · ')}</p>
        </div>
      </header>

      <table ref={tableRef} className="vinyl-tracks" onPlayCapture={(event) => (lastPlayedRef.current = event.target as HTMLAudioElement)}>
        <thead>
          <tr>
            <th>Pos.</th>
            <th>Artist</th>
            <th>Title</th>
            <th>Snippet</th>
            <th aria-label="Actions" />
          </tr>
        </thead>
        <tbody>
          {draft.tracks.map((track, index) => (
            <Fragment key={index}>
              <tr className={!track.snippet ? 'missing' : undefined}>
                {(['position', 'artist', 'title'] as const).map((field) => (
                  <td key={field}>
                    <input
                      value={track[field]}
                      aria-label={`${field} of track ${index + 1}`}
                      onChange={(event) => editTrack(index, field, event.target.value)}
                      onBlur={() => void persist(draft)}
                    />
                  </td>
                ))}
                <td>
                  <SnippetCell
                    hasSnippet={!!track.snippet}
                    saving={saving === index}
                    canCut={canSnippet && saving === null}
                    onCut={() => openPanel({ track: index, mode: 'cut', source: `${dir}/${track.snippet}` })}
                  />
                </td>
                <td className="vinyl-actions">
                    Find
                  </button>
                  <button type="button" disabled={!canSnippet || saving !== null} onClick={() => openPanel({ track: index, mode: 'record' })}>
                    Record
                  </button>
                  <button
                    type="button"
                    className="ghost"
                    aria-label={`Remove track ${track.position}`}
                    // Panels and saves refer to tracks by index.
                    disabled={!!panel || saving !== null}
                    onClick={() => void persist({ ...draft, tracks: draft.tracks.filter((_, i) => i !== index) })}
                  >
                    ✕
                  </button>
                </td>
              </tr>
              {track.snippet && (
                <tr key={track.snippet}>
                  <td colSpan={5}>
                    {/* Recording and cutting have their own audio; nothing else may play over it. */}
                    <ul className="vinyl-player" inert={panelHasAudio}>
                      <TrackRow path={`${dir}/${track.snippet}`} label={`${track.artist} - ${track.title}`} setStatus={setStatus} />
                    </ul>
                  </td>
                </tr>
              )}
            </Fragment>
          ))}
        </tbody>
      </table>
      <button
        type="button"
        className="ghost"
        onClick={() => void persist({ ...draft, tracks: [...draft.tracks, { position: '', artist: draft.artist, title: '', snippet: null }] })}
      >
        + Add track
      </button>

      {panel?.mode === 'find' && (
          key={panel.track}
          root={root}
          draft={draft}
          track={panel.track}
          fail={fail}
          onLoaded={(source) => saveWhole(panel.track, source)}
          onRecord={() => openPanel({ ...panel, mode: 'record' })}
          onClose={() => setPanel(null)}
        />
      )}
      {panel?.mode === 'record' && (
        <RecordPanel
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

type FindProps = {
  root: string
  draft: Draft
  track: number
  fail: (error: unknown) => void
  onLoaded: (source: string) => void
  onRecord: () => void
  onClose: () => void
}

type RecordProps = {
  root: string
  draft: Draft
  track: number
  fail: (error: unknown) => void
  onRecorded: (source: string) => void
  onClose: () => void
}

function RecordPanel({ root, draft, track, fail, onRecorded, onClose }: RecordProps) {
  const current = draft.tracks[track]
  const [inputs, setInputs] = useState<AudioInput[]>([])
  const [input, setInput] = useState<number | null>(null)
  const [recording, setRecording] = useState(false)
  const [level, setLevel] = useState(-100)
  const recordingRef = useRef(false)
  const levelsRef = useRef<number[]>([])
  const waveRef = useRef<HTMLCanvasElement>(null)

  useEffect(() => {
    invoke<AudioInput[]>('vinyl_audio_inputs')
      .then((found) => {
        setInputs(found)
        setInput(found[0]?.index ?? null)
      })
      .catch(fail)
    const unlisten = listen<number>('vinyl-record-level', (event) => {
      setLevel(event.payload)
      levelsRef.current.push(event.payload)
      if (waveRef.current) drawLevels(waveRef.current, levelsRef.current)
    })
    return () => {
      void unlisten.then((stop) => stop())
      // Leaving mid-recording must not leave ffmpeg running.
      if (recordingRef.current) void invoke('vinyl_record_stop').catch(() => {})
    }
    // oxlint-disable-next-line react/exhaustive-deps -- a re-run would stop the recording
  }, [])

  const start = async () => {
    if (input == null) return
    levelsRef.current = []
    try {
      await invoke('vinyl_record_start', { root, id: draft.id, input })
      recordingRef.current = true
      setRecording(true)
    } catch (error) {
      fail(error)
    }
  }

  const stop = async () => {
    recordingRef.current = false
    setRecording(false)
    setLevel(-100)
    try {
      onRecorded(await invoke<string>('vinyl_record_stop'))
    } catch (error) {
      fail(error)
    }
  }

  if (!current) return null
  const meter = Math.min(1, Math.max(0, (level + 60) / 60))
  return (
    <section className="vinyl-panel" aria-label={`Record ${current.position}`}>
      <header>
        <h4>
          Record {current.position} {current.title}
        </h4>
        <button type="button" className="ghost" disabled={recording} onClick={onClose}>
          Close
        </button>
      </header>
      <div className="vinyl-record">
        <select aria-label="Audio input" value={input ?? ''} disabled={recording} onChange={(event) => setInput(Number(event.target.value))}>
          {inputs.map((option) => (
            <option key={option.index} value={option.index}>
              {option.name}
            </option>
          ))}
        </select>
        <div className="vinyl-meter" role="meter" aria-label="Input level" aria-valuemin={-60} aria-valuemax={0} aria-valuenow={Math.round(level)}>
          <span style={{ width: `${meter * 100}%` }} className={level > -1 ? 'clip' : undefined} />
        </div>
        {recording ? (
          <button type="button" className="primary" onClick={() => void stop()}>
            ■ Stop
          </button>
        ) : (
          <button type="button" className="primary" disabled={input == null} onClick={() => void start()}>
            ● Record
          </button>
        )}
      </div>
      {recording && <canvas ref={waveRef} className="vinyl-live" aria-hidden="true" />}
      <p className="vinyl-empty">Play the record, stop when you have enough, and the whole recording is saved. You can cut it afterwards.</p>
    </section>
  )
}

type CutProps = { source: string; label: string; busy: string; onSave: (start: number, end: number) => void; onClose: () => void }

function CutPanel({ source, label, busy, onSave, onClose }: CutProps) {
  const waveRef = useRef<HTMLDivElement>(null)
  const wsRef = useRef<WaveSurfer | null>(null)
  const regionRef = useRef<Region | null>(null)
  const [selection, setSelection] = useState<{ start: number; end: number } | null>(null)
  const [playing, setPlaying] = useState(false)

  useEffect(() => {
    if (!waveRef.current) return
    const regions = RegionsPlugin.create()
    const ws = WaveSurfer.create({
      container: waveRef.current,
      height: 120,
      waveColor: '#6c7480',
      progressColor: '#2f9bff',
      cursorColor: '#ffffff',
      url: convertFileSrc(source),
      plugins: [regions],
    })
    const track = (region: Region) => {
      regionRef.current = region
      setSelection({ start: region.start, end: region.end })
    }
    regions.enableDragSelection({ color: REGION_COLOUR })
    regions.on('region-created', (region) => {
      // One selection at a time: dragging a new one replaces the old.
      regions.getRegions().forEach((other) => other !== region && other.remove())
      track(region)
    })
    regions.on('region-updated', track)
    ws.on('play', () => setPlaying(true))
    ws.on('pause', () => setPlaying(false))
    wsRef.current = ws
    return () => ws.destroy()
  }, [source])

  // With a selection, play always starts there, wherever it was moved to, and stops at its end.
  const toggle = () => {
    const ws = wsRef.current
    if (!ws) return
    if (ws.isPlaying()) ws.pause()
    else if (regionRef.current) regionRef.current.play(true)
    else void ws.play()
  }

  useSpaceToggle(toggle)

  return (
    <section className="vinyl-panel" aria-label={`Cut ${label}`}>
      <header>
        <h4>Cut {label}</h4>
        <button type="button" className="ghost" onClick={onClose}>
          Close
        </button>
      </header>
      <div ref={waveRef} className="vinyl-wave" />
      <div className="vinyl-record">
        <button type="button" title="Plays the selection, or everything without one (Space)" onClick={toggle}>
          {playing ? 'Pause' : 'Play'}
        </button>
        <span className="vinyl-times">
          {selection ? `${clock(selection.start)} – ${clock(selection.end)} (${clock(selection.end - selection.start)})` : 'Drag on the waveform to select'}
        </span>
        <span className="vinyl-spacer" />
        <button type="button" className="primary" disabled={!selection || !!busy} onClick={() => selection && onSave(selection.start, selection.end)}>
          {busy || 'Save snippet'}
        </button>
      </div>
    </section>
  )
}
