// Playing a set and remembering how far it was played on this device, without React so it can be tested on its own.
import type { Player } from '../../library/player.ts'
import { current } from '../../library/queue.ts'
import { relativePath } from '../../library/playlists.ts'
import { readPositions, remember, type Store } from '../../library/sets.ts'
import { setName, type SetEntry } from './setViews.ts'
import { playingLine, type Line } from './trackList.ts'
import { formatDuration, inSets } from '../../shared/tracks.ts'

/** Played this close to its end, a set starts from the beginning next time. */
const FINISHED = 30
/** Seconds of audio between two writes: with up to 0.25 s between `timeupdate`s, at most 5 apart. */
const EVERY = 4.75

/** Writes how far the player's set was played, while it plays and on pause; returns how to stop. */
export function keepPositions(player: Player, root: string, storage: Store) {
  const media = player.element
  let written = { rel: '', at: 0 }
  const write = (always: boolean) => {
    const path = player.loadedPath()
    // Without a length the element is still loading and at 0:00, which is not where the set is.
    if (!path || !inSets(root, path) || !(media.duration > 0)) return
    const rel = relativePath(root, path)
    const at = media.currentTime
    if (media.duration - at <= FINISHED) return remember(storage, rel)
    if (!always && rel === written.rel && Math.abs(at - written.at) < EVERY) return
    written = { rel, at }
    remember(storage, rel, at)
  }
  const played = () => !media.paused && !media.seeking && write(false)
  const stopped = () => write(true)
  media.addEventListener('timeupdate', played)
  media.addEventListener('pause', stopped)
  media.addEventListener('ended', stopped)
  return () => {
    media.removeEventListener('timeupdate', played)
    media.removeEventListener('pause', stopped)
    media.removeEventListener('ended', stopped)
  }
}

export const continuesText = (seconds?: number) => (seconds === undefined ? '' : `Continues at ${formatDuration(seconds)}`)

/** A queue of one, so nothing follows the set. Without an end auto mix never decodes it: hours of audio need gigabytes. */
function startSet(player: Player, set: SetEntry, startAt?: number) {
  const { path, artist } = set.track
  const name = setName(set)
  player.start([{ path, label: name, artist, title: name, startAt, length: Infinity }], 0)
}

/** A click on a track list line: seeks when the set is loaded, else starts it there. */
export function playFrom(player: Player, set: SetEntry, seconds: number) {
  const { duration } = player.element
  if (player.loadedPath() === set.track.path && duration > 0) {
    player.seek(seconds / duration)
    player.showBar()
  } else startSet(player, set, seconds)
}

/** Which line of a set's track list is playing, or -1 when the set isn't loaded. */
export const markedLine = (player: Player, path: string, lines: Line[]) => (player.loadedPath() === path && player.element.duration > 0 ? playingLine(lines, player.element.currentTime) : -1)

/** Calls `changed` whenever `markedLine` may answer differently; returns how to stop. */
export function followPlayback(player: Player, changed: () => void) {
  const events = ['timeupdate', 'seeked', 'loadedmetadata']
  events.forEach((event) => player.element.addEventListener(event, changed))
  const unsubscribe = player.subscribe(changed)
  return () => {
    events.forEach((event) => player.element.removeEventListener(event, changed))
    unsubscribe()
  }
}

/** A set's "Play", from where it was left. */
export function playSet(player: Player, set: SetEntry, root: string, storage: Store) {
  const { path } = set.track
  const { queue } = player.getState()
  if (queue && current(queue).path === path) return player.togglePlay()
  startSet(player, set, readPositions(storage)[relativePath(root, path)])
}
