// What the now-playing bar shows and what its buttons do, without React so it can be tested on its own.
import type { Player, PlayerState, Upcoming } from '../library/player.ts'
import { formatDuration } from '../shared/tracks.ts'

/** The bar is there while a queue exists, unless the user or another player hid it. */
export const showsBar = (state: PlayerState) => state.queue !== null && !state.barHidden

export function barButtons(player: Pick<Player, 'previous' | 'togglePlay' | 'next' | 'toggleShuffle' | 'toggleAutoMix'>, state: PlayerState) {
  return [
    { name: 'Previous', primary: false, pressed: undefined, click: () => player.previous() },
    { name: state.playing ? 'Pause' : 'Play', primary: true, pressed: undefined, click: () => player.togglePlay() },
    { name: 'Next', primary: false, pressed: undefined, click: () => player.next() },
    { name: 'Shuffle', primary: false, pressed: state.shuffle, click: () => player.toggleShuffle() },
    // Only the Mac offers it: elsewhere the state has no choice to show.
    ...(state.autoMix === undefined ? [] : [{ name: 'Auto mix', primary: false, pressed: state.autoMix, click: () => player.toggleAutoMix() }]),
  ]
}

const NO_BLEND = {
  short: 'a track is under a minute',
  long: 'a track is over 15 minutes',
  late: 'not enough of this track left',
  unloaded: "the next track couldn't be loaded in time",
}

/** What auto mix does next, with the playing track at `at` seconds. In two parts, so a long name can be cut. */
export function upcomingText({ track, blend }: Upcoming, at: number) {
  if (blend === 'now') return { name: 'Blending into this track', how: '' }
  const name = `Next: ${track?.artist && track.title ? `${track.artist} - ${track.title}` : track?.title || track?.label}`
  if (typeof blend === 'string') return { name, how: ` · no blend, ${NO_BLEND[blend]}` }
  const { matched, from, seconds } = blend.plan
  const [heard, own] = [Math.round(matched?.heard ?? 0), Math.round(matched?.own ?? 0)]
  const kind = matched ? `on the beat, ${matched.beats} beats · ${own === heard ? `${own} BPM` : `${own} BPM played at ${heard}`}` : `crossfade, ${seconds} s`
  return { name, how: ` · ${kind} · in ${formatDuration(Math.max(1, (from - at) / blend.rate))}` }
}

/** Where on the waveform the coming blend is, in percent of the track. */
export function blendMark(upcoming: Upcoming | null, duration: number) {
  if (!upcoming || typeof upcoming.blend === 'string' || !duration) return null
  const { plan, rate } = upcoming.blend
  return { kind: plan.kind, left: `${(plan.from / duration) * 100}%`, width: `${((plan.seconds * rate) / duration) * 100}%` }
}
