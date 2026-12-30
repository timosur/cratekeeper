// The rules of auto mix: whether, when, how long and how fast one track blends into the next. No audio.

const BLEND_BEATS = [64, 32, 16, 8]
/** Always allowed, however short an intro or outro is. */
const SAFE_BEATS = 16
/** The longest blend, and its share of the shorter track, when intro and outro aren't both known. */
const GUESSED_BEATS = 32
const GUESSED_SHARE = 0.08
const FADE_SECONDS = 8
const MAX_RATE_CHANGE = 0.06
const MIN_LENGTH = 60
export const MAX_LENGTH = 15 * 60
/** A grid is steady when no beat is further than this from an even one. */
const GRID_TOLERANCE = 0.02

export type Beat = { seconds: number; bar: boolean }

/** rekordbox's beats of a track; the rest are indexes into them, null when it has no phrases. */
export type Grid = {
  beats: Beat[]
  /** The first beat after the intro. */
  intro_end?: number | null
  /** The outro's first beat and the one after its last. */
  outro?: [start: number, end: number] | null
}

export type Side = { grid: Grid | null; length: number }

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
  /** On the beat: over how many, the tempo that is heard and the next track's own, in BPM. */
  matched?: { beats: number; heard: number; own: number }
}

/** Why two tracks don't blend. */
export type NoBlend = 'short' | 'long' | 'late'

/** When a beat comes, also the one after the last. */
const time = (beats: Beat[], i: number) => beats[i]?.seconds ?? (i === beats.length && i > 1 ? 2 * beats[i - 1]!.seconds - beats[i - 2]!.seconds : undefined)

/** Beats a second over `beats` beats from `first`; null when the grid or the audio ends first, or they aren't even. */
function tempo(grid: Beat[], length: number, first: number, beats: number) {
  const start = grid[first]?.seconds
  const end = time(grid, first + beats)
  if (start === undefined || end === undefined || end > length) return null
  const beat = (end - start) / beats
  const steady = grid.slice(first, first + beats + 1).every(({ seconds }, i) => Math.abs(seconds - start - i * beat) <= GRID_TOLERANCE)
  return steady ? 1 / beat : null
}

/** Whether the music leaves room for a blend this long. */
function allowed(beats: number, seconds: number, outro: number | null, intro: number | null, shorter: number) {
  if (beats <= SAFE_BEATS) return true
  if ((outro !== null && beats > outro) || (intro !== null && beats > intro)) return false
  return (outro !== null && intro !== null) || (beats <= GUESSED_BEATS && seconds <= GUESSED_SHARE * shorter)
}

/** Where an outro that is long enough begins, or after `at` in step with its phrases; without one the last bar that leaves room. */
function blendStart({ beats, outro }: Grid, length: number, at: number, blend: number) {
  const fits = (beat: Beat, i: number, end: number) => beat.bar && beat.seconds >= at && i + blend <= end && time(beats, i + blend)! <= length
  if (!outro || outro[1] - outro[0] < blend) return beats.findLastIndex((beat, i) => fits(beat, i, beats.length))
  const [start, end] = outro
  const step = Math.min(blend, SAFE_BEATS)
  return beats.findIndex((beat, i) => i >= start && (i - start) % step === 0 && fits(beat, i, end))
}

function beatmatch(playing: Side & { rate: number; at: number }, next: Side, beats: number): Plan | null {
  if (!playing.grid || !next.grid) return null
  const { beats: grid, outro } = playing.grid
  const { beats: nextGrid, intro_end: introEnd } = next.grid
  const out = blendStart(playing.grid, playing.length, playing.at, beats)
  const into = nextGrid.findIndex((beat) => beat.bar && beat.seconds >= 0)
  if (out < 0 || into < 0) return null
  const ours = tempo(grid, playing.length, out, beats)
  const theirs = tempo(nextGrid, next.length, into, beats)
  if (!ours || !theirs) return null
  const heard = ours * playing.rate
  const rate = heard / theirs
  if (Math.abs(rate - 1) > MAX_RATE_CHANGE + 1e-9) return null
  const seconds = beats / heard
  if (!allowed(beats, seconds, outro ? outro[1] - outro[0] : null, introEnd == null ? null : Math.max(0, introEnd - into), Math.min(playing.length, next.length))) return null
  return { kind: 'beats', from: grid[out]!.seconds, entry: nextGrid[into]!.seconds, rate, seconds, matched: { beats, heard: heard * 60, own: theirs * 60 } }
}

/**
 * How `playing`, now at `at` and heard at `rate`, passes into `next`, or why it doesn't blend.
 * Places are seconds of the track, `seconds` is heard time.
 */
export function plan(playing: Side & { rate: number; at: number }, next: Side): Plan | NoBlend {
  const lengths = [playing.length, next.length]
  if (Math.min(...lengths) < MIN_LENGTH) return 'short'
  if (Math.max(...lengths) > MAX_LENGTH) return 'long'
  for (const beats of BLEND_BEATS) {
    const matched = beatmatch(playing, next, beats)
    if (matched) return matched
  }
  const last = playing.length - FADE_SECONDS * playing.rate
  const outro = playing.grid?.outro && playing.grid.beats[playing.grid.outro[0]]?.seconds
  const from = outro != null && outro >= playing.at ? Math.min(outro, last) : last
  return from < playing.at ? 'late' : { kind: 'fade', from, entry: 0, rate: 1, seconds: FADE_SECONDS }
}

/** The volume of both tracks at `part` (0 to 1) of a blend, with equal power. */
export const gains = (part: number) => ({ out: Math.cos((part * Math.PI) / 2), in: Math.sin((part * Math.PI) / 2) })
