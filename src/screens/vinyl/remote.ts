// What Add vinyl needs because a second device and the Mac's own tools are involved. Without JSX, so
// that the tests, which Node runs as it is, can use it.

import { createElement, type ReactNode } from 'react'
import { call, fileUrl, onEvent, onMac } from '../../shared/backend.ts'
import type { Waveform } from '../../shared/waveform.ts'
import { draftMatches, type Draft } from './drafts.ts'

/** A recording a phone started and has not stopped, as `vinyl_record_state` lists it. */
export type Recording = { recording: number; root: string; id: string; track: number; position: string; title: string; seconds: number; level: number; running: boolean }

/** The index of the track a recording was started for, or -1 if it is no longer in the draft. */
function trackOf({ track, position, title }: Recording, draft: Draft) {
  const same = draft.tracks.flatMap((other, index) => (other.position === position && other.title === title ? [index] : []))
  return same.includes(track) ? track : (same[0] ?? -1)
}

/** The recordings as the panel of one track sees them: its own, one without a track, and another one that runs. */
export function recordingsFor(all: Recording[], root: string, draft: Draft, track: number) {
  const here = all.filter((one) => one.root === root && one.id === draft.id)
  const mine = here.find((one) => trackOf(one, draft) === track)
  const orphan = here.find((one) => trackOf(one, draft) < 0)
  return { mine, orphan, elsewhere: all.find((one) => one.running && one !== mine && one !== orphan) }
}

/** Asks twice a second what phones are recording. Stopping it leaves the recording running. */
export function watchRecordings(show: (all: Recording[]) => void, everyMs = 500) {
  let timer: ReturnType<typeof setTimeout> | undefined
  let over = false
  const ask = async () => {
    try {
      const all = await call<Recording[]>('vinyl_record_state')
      if (!over) show(all)
    } catch {
      // Asked again below; the page says by itself when the Mac can't be reached.
    }
    if (!over) timer = setTimeout(() => void ask(), everyMs)
  }
  void ask()
  return () => {
    over = true
    clearTimeout(timer)
  }
}

/** What the cutting player loads. A phone gets peaks and length from the Mac, so it streams the file. */
export async function cutAudio(source: string): Promise<{ url: string; peaks?: number[][]; duration?: number }> {
  const url = fileUrl(source)
  if (onMac) return { url }
  const { bands, seconds } = await call<Waveform>('track_waveform', { path: source })
  // The highest of the three bands of each column.
  const columns = Array.from({ length: bands.length / 3 }, (_, i) => Math.max(...bands.slice(i * 3, i * 3 + 3)))
  const highest = columns.reduce((a, b) => Math.max(a, b), 1)
  return { url, peaks: [columns.map((column) => column / highest)], duration: seconds }
}

/** Without a token: the field for it on the Mac, where the Keychain is; a phone says where to go. */
export function TokenPrompt({ field }: { field: ReactNode }) {
  return onMac ? field : createElement('p', { className: 'empty-note' }, 'Enter the Discogs token on the Mac under Add vinyl.')
}

/** Calls `reload` when a phone changed a draft of this library, when a phone's page comes back, and at a return to the window: another program may have changed one. */
export function followDrafts(libraryId: string, reload: () => void) {
  const listening = [
    onEvent<string>('phone-drafts', (changed) => {
      if (changed === libraryId) reload()
    }),
    onEvent('phone-reread', () => reload()),
  ]
  if (onMac) window.addEventListener('focus', reload)
  return () => {
    if (onMac) window.removeEventListener('focus', reload)
    listening.forEach((started) => void started.then((stop) => stop()))
  }
}

/**
 * The drafts the list shows: those that match the filter, and the open one in any case, also once
 * another device finished or deleted it, so its editor keeps what is being typed until it is closed.
 */
export function listedDrafts(drafts: Draft[], filter: string, open: Draft | null) {
  const shown = drafts.filter((draft) => draft.id === open?.id || draftMatches(draft, filter))
  return open && !drafts.some((draft) => draft.id === open.id) ? [...shown, open] : shown
}
