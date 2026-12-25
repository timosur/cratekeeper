// The rules of auto mix: whether, when, how long and how fast one track blends into the next. No audio.

const BLEND_BEATS = [16, 8]
const FADE_SECONDS = 8
const MAX_RATE_CHANGE = 0.06
const MIN_LENGTH = 60
export const MAX_LENGTH = 15 * 60
/** A grid is steady when no beat is further than this from an even one. */
const GRID_TOLERANCE = 0.02

export type Beat = { seconds: number; bar: boolean }

export type Side = { beats: Beat[] | null; length: number }

export type Plan = {
  kind: 'beats' | 'fade'
  /** Where in the playing track the blend starts. */
  from: number
  /** Where in the next track it starts. */
  entry: number
  /** The rate of the next track. */
  rate: number
  /** How long the blend is heard. */
  seconds: number
}

/** Beats a second over `beats` beats from `first`; null when the grid or the audio ends first, or they aren't even. */
function tempo({ beats: grid, length }: Side, first: number, beats: number) {
  const start = grid?.[first]?.seconds
  const end = grid?.[first + beats]?.seconds
  if (start === undefined || end === undefined || end > length) return null
  const beat = (end - start) / beats
  const steady = grid!.slice(first, first + beats + 1).every(({ seconds }, i) => Math.abs(seconds - start - i * beat) <= GRID_TOLERANCE)
  return steady ? 1 / beat : null
}

function beatmatch(playing: Side & { rate: number; at: number }, next: Side, beats: number): Plan | null {
  const grid = playing.beats
  if (!grid || !next.beats) return null
  const out = grid.findLastIndex((beat, i) => beat.bar && i + beats < grid.length && grid[i + beats]!.seconds <= playing.length)
  const into = next.beats.findIndex((beat) => beat.bar && beat.seconds >= 0)
  if (out < 0 || into < 0 || grid[out]!.seconds < playing.at) return null
  const ours = tempo(playing, out, beats)
  const theirs = tempo(next, into, beats)
  if (!ours || !theirs) return null
  const heard = ours * playing.rate
  const rate = heard / theirs
  if (Math.abs(rate - 1) > MAX_RATE_CHANGE + 1e-9) return null
  return { kind: 'beats', from: grid[out]!.seconds, entry: next.beats[into]!.seconds, rate, seconds: beats / heard }
}

/**
 * How `playing`, now at `at` and heard at `rate`, passes into `next`; null when it doesn't blend.
 * Places are seconds of the track, `seconds` is heard time.
 */
export function plan(playing: Side & { rate: number; at: number }, next: Side): Plan | null {
  if ([playing, next].some(({ length }) => length < MIN_LENGTH || length > MAX_LENGTH)) return null
  for (const beats of BLEND_BEATS) {
    const matched = beatmatch(playing, next, beats)
    if (matched) return matched
  }
  const from = playing.length - FADE_SECONDS * playing.rate
  return from < playing.at ? null : { kind: 'fade', from, entry: 0, rate: 1, seconds: FADE_SECONDS }
}

/** The volume of both tracks at `part` (0 to 1) of a blend, with equal power. */
export const gains = (part: number) => ({ out: Math.cos((part * Math.PI) / 2), in: Math.sin((part * Math.PI) / 2) })
