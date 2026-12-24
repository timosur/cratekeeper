import { useEffect, useRef } from 'react'

/** Space plays/pauses while the calling component is mounted and `enabled`. */
export function useSpaceToggle(toggle: () => void, enabled = true) {
  const toggleRef = useRef(toggle)
  useEffect(() => {
    toggleRef.current = toggle
  })

  useEffect(() => {
    if (!enabled) return
    const onKeyDown = (event: KeyboardEvent) => {
      const tag = (event.target as HTMLElement | null)?.tagName
      if (event.key !== ' ' || tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return
      // Capture phase + stop: the app's own Space handler would pause it again on this screen.
      event.preventDefault()
      event.stopImmediatePropagation()
      if (!event.repeat) toggleRef.current()
    }
    window.addEventListener('keydown', onKeyDown, true)
    return () => window.removeEventListener('keydown', onKeyDown, true)
  }, [enabled])
}
