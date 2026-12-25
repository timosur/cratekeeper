import { call } from '../../shared/backend.ts'
import { useState } from 'react'
import type { SetStatus } from '../../shared/TrackRow'
import { draftSaver } from './draftSaver'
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
  const [saver] = useState(() => draftSaver(root, initial, { show: setDraft, changed: onChanged, fail }))
  const { persist } = saver

  const editTrack = (index: number, field: 'position' | 'artist' | 'title', value: string) =>
    saver.change((d) => ({ ...d, tracks: d.tracks.map((t, i) => (i === index ? { ...t, [field]: value } : t)) }))

  // Without an end the whole audio is kept. Resolves to true once the snippet is saved.
  const saveSnippet = async (track: number, source: string, start = 0, end: number | null = null) => {
    setSaving(track)
    try {
      const saved = await saver.cut(track, source, start, end)
      setStatus(`Snippet saved for ${saved.tracks[track]?.position}${end === null ? '' : `: ${clock(end - start)} long`}.`)
      return true
    } catch (error) {
      fail(error)
      return false
    } finally {
      setSaving(null)
    }
  }

  const finish = async () => {
    setBusy('Writing MP3s…')
    try {
      // Behind the saves under way, so the MP3s carry the last edit; a failed one is tried again first.
      const written = await saver.afterSaves(() => call<string[]>('vinyl_finish', { root, id: draft.id, created: draft.created ?? 0 }))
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
      await saver.after(() => call('vinyl_delete_draft', { root, id: draft.id, created: draft.created ?? 0 }))
      setStatus(`Draft ${draft.id} deleted.`)
      await onClosed(false)
    } catch (error) {
      fail(error)
    }
  }

  return { draft, busy, saving, persist, editTrack, saveSnippet, finish, remove }
}
