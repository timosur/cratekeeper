import { useCallback, useRef } from 'react'

/** Stable, so a status message or playback change in App does not redraw every row. */
export function useStable<A extends unknown[]>(fn: (...args: A) => void) {
  const ref = useRef(fn)
  ref.current = fn
  return useCallback((...args: A) => ref.current(...args), [])
}
