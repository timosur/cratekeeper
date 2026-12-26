// Types and rules of vinyl drafts. No React or Tauri in here, so it can be tested on its own.

// rating/bpm/key come from the vinyl-manager import and are written at Finish.
export type DraftTrack = { position: string; artist: string; title: string; snippet?: string | null; rating?: number | null; bpm?: number | null; key?: string | null }
export type Draft = {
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
  tracks: DraftTrack[]
  /** Goes up with every change on any device; absent in drafts written before it. */
  revision?: number
  /** When it was made, tells it from a deleted draft whose ID it got; absent in drafts written before it. */
  created?: number
}
export type Tools = { ffmpeg: boolean }

const DISCOGS_RELEASE_URL = /discogs\.com\/(?:[a-z]{2}\/)?release\/(\d+)/i

/** The release a pasted Discogs URL points to. */
export function releaseIdFromUrl(query: string) {
  const id = query.match(DISCOGS_RELEASE_URL)?.[1]
  return id === undefined ? undefined : Number(id)
}

export const clock = (seconds?: number | null) => {
  if (seconds == null || !Number.isFinite(seconds)) return ''
  const s = Math.max(0, seconds)
  return `${Math.floor(s / 60)}:${(s % 60).toFixed(1).padStart(4, '0')}`
}

export const missingCount = (draft: Draft) => draft.tracks.filter((track) => !track.snippet).length

export const stillNeedSnippet = (missing: number) => (missing === 1 ? '1 track still needs a snippet' : `${missing} tracks still need a snippet`)

export const ofNeedSnippet = (missing: number, total: number) => `${missing} of ${total} ${missing === 1 ? 'needs' : 'need'} a snippet`

/** Whether the filter text is in the draft's ID, release or tracks. */
export function draftMatches(draft: Draft, filter: string) {
  const query = filter.trim().toLowerCase()
  return (
    !query ||
    [draft.id, draft.artist, draft.title, draft.label, draft.catno, ...draft.tracks.flatMap((t) => [t.artist, t.title])]
      .join(' ')
      .toLowerCase()
      .includes(query)
  )
}
