// For the phone's Sort screen. No React, so it can be tested on its own.

/**
 * One file action at a time: while one runs, `show` locks the buttons and a second one does nothing.
 * Resolves to whether the action ran.
 */
export function oneAtATime(show: (busy: boolean) => void) {
  let busy = false
  return async (action: () => Promise<unknown>) => {
    if (busy) return false
    busy = true
    show(true)
    try {
      await action()
      return true
    } finally {
      busy = false
      show(false)
    }
  }
}
