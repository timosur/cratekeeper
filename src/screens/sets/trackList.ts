// A set's track list as it is shown, and which of its tracks the library has. No React, so it can be tested on its own.
import type { libraryIndex } from '../music/match.ts'
import { stem } from './suggest.ts'

/** A line as entered: `time` in seconds and `stamp` as written when it starts with one. */
export type Line = { time?: number; stamp?: string; artist?: string; title: string }

// "3. [12:30] Bicep - Glue": a number, then m:ss or h:mm:ss, bracketed or not.
const TIME = String.raw`(\d{1,3}:[0-5]\d(?::[0-5]\d)?)`
const PREFIX = new RegExp(String.raw`^(?:\d{1,3}[.)]\s+)?(?:(?:\[${TIME}\]|\(${TIME}\)|${TIME})(?=\s|$))?\s*`)

function parseLine(text: string): Line {
  const [prefix, square, round, bare] = PREFIX.exec(text)!
  const stamp = square ?? round ?? bare
  const rest = text.slice(prefix.length)
  // A hyphen, en or em dash with spaces around it.
  const at = rest.search(/ [-–—] /)
  return {
    ...(stamp && { stamp, time: stamp.split(':').reduce((total, part) => total * 60 + Number(part), 0) }),
    ...(at > 0 && { artist: rest.slice(0, at).trim() }),
    title: at > 0 ? rest.slice(at + 3).trim() : rest,
  }
}

/** Every line that isn't blank; one that can't be read is shown as its text. */
export const parseTrackList = (text: string) =>
  text
    .split(/\r?\n|\r/)
    .map((line) => line.trim())
    .filter(Boolean)
    .map(parseLine)

/** The index of the last line whose time is not after `seconds`, or -1. */
export function playingLine(lines: Line[], seconds: number) {
  // A seek by fraction can land a hair before the time it aimed at.
  return lines.findLastIndex((line) => line.time !== undefined && line.time <= seconds + 0.01)
}

/** `duration` is missing when the set's length could not be read. */
export const canJump = ({ time }: Line, duration?: number) => time !== undefined && (!duration || time <= duration)

/** The lines with the folder and path of their library track; `find` is null while the library isn't read. */
export function trackRows(lines: Line[], find: ReturnType<typeof libraryIndex> | null) {
  return lines.map((line) => {
    if (!find || !line.artist || !line.title) return { line }
    const found = find({ title: line.title, artists: line.artist })
    return { line, folder: found ? found.folder : 'Not in library', path: found?.path }
  })
}

/** What "Save as playlist" saves: each matched track once, in the order played, and of how many tracks. */
export function matchedTracks(rows: { path?: string }[]) {
  const matched = rows.flatMap((row) => row.path ?? [])
  const paths = [...new Set(matched)]
  return { paths, of: paths.length + rows.length - matched.length }
}

/** A playlist named after the set, within what a playlist name allows. */
export const playlistName = (fileName: string) => Array.from(stem(fileName).replace(/[/\\]/g, '-')).slice(0, 100).join('').trim()
