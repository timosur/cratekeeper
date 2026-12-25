export let element: HTMLAudioElement | undefined

/** One for all tracks and libraries: iOS only lets an element the user has started play again by itself. */
export function phoneElement() {
  if (!element) {
    const audio = new Audio()
    audio.preload = 'metadata'
    audio.addEventListener('play', () => (audio.dataset.started = 'yes'), { once: true })
    element = audio
  }
  return element
}
