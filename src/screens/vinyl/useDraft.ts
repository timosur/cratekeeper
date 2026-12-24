import { invoke } from '@tauri-apps/api/core'
import { useState } from 'react'
import type { SetStatus } from '../../shared/TrackRow'
import { clock, type Draft } from './drafts'

export type DraftOptions = {
  root: string
  initial: Draft
  setStatus: SetStatus
  fail: (error: unknown) => void
  onChanged: (draft: Draft) => void
  onFinishFailed: (message: string) => void
  onClosed: (finished: boolean) => void | Promise<void>
}

/** The open draft and what can be done with it. */
export function useDraft({ root, initial, setStatus, fail, onChanged, onFinishFailed, onClosed }: DraftOptions) {
  const [draft, setDraft] = useState(initial)
  const [busy, setBusy] = useState('')
  // Index of the track whose snippet is being saved.
  const [saving, setSaving] = useState<number | null>(null)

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

  // Without an end the whole audio is kept. Resolves to true once the snippet is saved.
  const saveSnippet = async (track: number, source: string, start = 0, end: number | null = null) => {
    setSaving(track)
    try {
      const saved = await invoke<Draft>('vinyl_cut', { root, id: draft.id, track, source, start, end })
      // Only the snippet: the user may be typing in another field while a long track is saved.
      setDraft((d) => ({ ...d, tracks: d.tracks.map((t, i) => (i === track ? { ...t, snippet: saved.tracks[track]?.snippet } : t)) }))
      onChanged(saved)
      setStatus(`Snippet saved for ${saved.tracks[track]?.position}${end === null ? '' : `: ${clock(end - start)} long`}.`)
      return true
    } catch (error) {
      fail(end === null ? `${String(error)} The audio is still in ${source}` : error)
      return false
    } finally {
      setSaving(null)
    }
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

  return { draft, busy, saving, persist, editTrack, saveSnippet, finish, remove }
}
