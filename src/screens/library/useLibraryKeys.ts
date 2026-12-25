import { useEffect } from 'react'
import { getPlayer } from '../../library/player'
import { useSpaceToggle } from '../vinyl/useSpaceToggle'

/** Space plays or pauses the queue while Library is shown; ⌘→ and ⌘← (Ctrl on other systems) go to the next and previous track. */
export function useLibraryKeys() {
  useSpaceToggle(() => getPlayer().togglePlay())
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      const tag = (event.target as HTMLElement | null)?.tagName
      if (!(event.metaKey || event.ctrlKey) || tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return
      if (event.key !== 'ArrowRight' && event.key !== 'ArrowLeft') return
      event.preventDefault()
      const player = getPlayer()
      if (event.key === 'ArrowRight') player.next()
      else player.previous()
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [])
}
