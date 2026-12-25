// Which playlist tracks the library already has. No React or Tauri in here, so it can be tested on its own.
// A wrong "In library" makes the user skip a track, so nothing is fuzzy.

import { artistNames, isIncoming } from '../../shared/tracks.ts'

type Tags = { file_name: string; title?: string; artist?: string; path?: string }

// Store versions of the same recording, in brackets or after a dash.
const SAME_VERSION = /[([]\s*(?:original mix|extended mix|radio edit|(?:feat|ft|featuring)\b[^)\]]*)\s*[)\]]|\s[-–—]\s+(?:original mix|extended mix|radio edit)\s*$/gi

/** Lower case, Latin letters without accents, everything but letters and digits as one space. */
const plain = (text: string) =>
  text
    .normalize('NFD')
    // Only after Latin letters: elsewhere a mark can make it another word.
    .replace(/(?<=\p{Script=Latin}\p{M}*)\p{M}/gu, '')
    .toLowerCase()
    .replace(/[^\p{L}\p{M}\p{N}]+/gu, ' ')
    .trim()

/** The title without what a store adds to the same recording. */
export const withoutVersion = (title: string) => title.replace(SAME_VERSION, ' ').replace(/\s+/g, ' ').trim()

// Shops sell the extended version of a remix under its own name.
const titleKey = (title: string) => plain(withoutVersion(title)).replace(/(?<=^| )extended remix(?= |$)/g, 'remix')

/** Whether one of the artists is in `artist` as whole words. */
function byOneOf(artists: string, artist: string) {
  const text = ` ${plain(artist)} `
  return artistNames(artists).some((name) => plain(name) && text.includes(` ${plain(name)} `))
}

/** Whether a shop's result is the playlist's track. */
export function sameTrack(track: { title: string; artists: string }, result: { title: string; artist: string }) {
  const key = titleKey(track.title)
  return !!key && key === titleKey(result.title) && byOneOf(track.artists, result.artist)
}

/** The folder the library has a playlist track in, if it has it. */
export function libraryFolders(library: { location: string; track: Tags }[], incoming: Tags[], incomingName: string) {
  const find = libraryIndex(library, incoming, incomingName)
  return (track: { title: string; artists: string }) => find(track)?.folder
}

/** The library's track a title and artists stand for: its folder and path. */
export function libraryIndex(library: { location: string; track: Tags }[], incoming: Tags[], incomingName: string) {
  // Incoming MP3s come from `incoming`, which is current and lists every format.
  const listed = library.filter((entry) => !isIncoming(entry.location, incomingName))
  // The first match is shown, so files directly in the library folder (location '') come last.
  const files = [
    ...listed.filter((entry) => entry.location),
    ...incoming.map((track) => ({ location: incomingName, track })),
    ...listed.filter((entry) => !entry.location).map(({ track }) => ({ location: 'no genre folder', track })),
  ]
  const byTitle = new Map<string, { artist: string; folder: string; path?: string }[]>()
  for (const { location, track } of files) {
    const key = titleKey(track.title ?? '')
    if (!key || track.file_name.startsWith('[VINYL ')) continue
    const found = byTitle.get(key) ?? []
    found.push({ artist: track.artist ?? '', folder: location, path: track.path })
    byTitle.set(key, found)
  }
  return ({ title, artists }: { title: string; artists: string }) => byTitle.get(titleKey(title))?.find(({ artist }) => byOneOf(artists, artist))
}

/** Says that tracks may be missing from the list. */
export function missingNote(capped: boolean, total: number | null) {
  if (!capped) return null
  if (total === null) return 'Showing the first 100 tracks. If the playlist is longer, put the rest in a second playlist.'
  if (total <= 100) return null
  return `Showing the first 100 of ${total} tracks. Spotify's public page has no more; put the rest in a second playlist.`
}
