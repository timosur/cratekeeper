// Enter and Space press the focused button instead of reaching the screen's hotkeys, which move tracks.
export const keepKeyOnButton = (event: KeyboardEvent) => {
  if (event.key === 'Enter' || event.key === ' ') event.stopPropagation()
}
