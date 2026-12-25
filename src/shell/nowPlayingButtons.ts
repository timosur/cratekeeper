// What the now-playing bar shows and what its buttons do, without React so it can be tested on its own.
import type { Player, PlayerState } from '../library/player.ts'

/** The bar is there while a queue exists, whichever screen is shown. */
export const showsBar = (state: PlayerState) => state.queue !== null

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
