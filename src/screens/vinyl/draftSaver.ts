import { call } from '../../shared/backend.ts'
import type { Draft } from './drafts'

/** The draft on screen is not the stored one, so the list has to be read again. */
const GONE = 'This draft no longer exists.'

export const isOutdated = (error: unknown) =>
  ['This draft was changed on another device. Open it again.', GONE].some((reason) => String(error).startsWith(reason))

type Listeners = { show: (draft: Draft) => void; changed: (saved: Draft) => void; fail: (error: unknown) => void }

/**
 * Holds the open draft and writes it. Saves and cuts run one after the other, so each builds on the
 * revision before it and one device never conflicts with itself.
 */
export function draftSaver(root: string, initial: Draft, { show, changed, fail }: Listeners) {
  let draft = initial
  let revision = initial.revision ?? 0
  // As the Mac has it, after this device's last change.
  let stored = initial
  let failed = false
  let last: Promise<unknown> = Promise.resolve()

  const after = <T>(work: () => Promise<T>) => {
    const run = last.then(work)
    last = run.catch(() => {})
    return run
  }

  const change = (update: (old: Draft) => Draft) => {
    draft = update(draft)
    show(draft)
  }

  const saved = (next: Draft) => {
    // Further ahead means another device changed it too: keep the old number, so the next save is refused.
    if (next.revision === revision + 1) {
      revision = next.revision
      stored = next
    }
    changed(next)
  }

  const save = async () => {
    try {
      saved(await call<Draft>('vinyl_save_draft', { root, draft: { ...draft, revision } }))
      failed = false
    } catch (error) {
      failed = true
      throw error
    }
  }

  const persist = (update: (old: Draft) => Draft = (old) => old) => {
    change(update)
    return after(save).catch(fail)
  }

  /** `work` after the saves under way; if the last one failed, only once a new save worked, or it would miss what was typed. */
  const afterSaves = <T>(work: () => Promise<T>) =>
    after(async () => {
      if (failed) await save()
      return work()
    })

  /** Without an end the whole audio is kept; if that fails, the message says where the audio still is. */
  const cut = (track: number, source: string, start: number, end: number | null) =>
    after(async () => {
      try {
        // Its position as this device last saved it, so the Mac can tell whether it is still the same track.
        const position = stored.tracks[track]?.position
        if (position === undefined) throw 'That track is no longer in the draft.'
        const next = await call<Draft>('vinyl_cut', { request: { root, id: draft.id, created: draft.created ?? 0, track, position, source, start, end } })
        // Only the snippet: the user may be typing in another field while a long track is saved.
        change((old) => ({ ...old, tracks: old.tracks.map((t, i) => (i === track ? { ...t, snippet: next.tracks[track]?.snippet } : t)) }))
        saved(next)
        return next
      } catch (error) {
        // A part was cut from audio the panel still shows; a draft that is gone has its audio in the trash.
        if (end !== null || String(error) === GONE) throw error
        throw `${String(error)} The audio is still in ${source}; Finish moves it to the trash.`
      }
    })

  return { change, after, afterSaves, persist, cut }
}
