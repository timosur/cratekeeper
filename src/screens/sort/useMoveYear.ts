import { invoke } from '@tauri-apps/api/core'
import { listen } from '@tauri-apps/api/event'
import { openUrl } from '@tauri-apps/plugin-opener'
import { useEffect, useState } from 'react'
import type { LibraryContext } from '../../library/libraryContext'
import type { TrackInfo } from '../../shared/tracks'

type ReleaseMatch = { title: string; artist: string; year: string; score: string }

/** The year typed or looked up for the selected track; both are dropped with the next track. */
export function useMoveYear(ctx: LibraryContext, track: TrackInfo | undefined) {
  const [manualYear, setManualYear] = useState<string | undefined>()
  const [releaseMatches, setReleaseMatches] = useState<ReleaseMatch[]>([])
  const [isLookingUp, setIsLookingUp] = useState(false)
  const path = track?.path

  useEffect(() => {
    setReleaseMatches([])
    setManualYear(undefined)
  }, [path])

  const lookUp = async () => {
    if (!track) return
    const { setStatus, mountedRef } = ctx
    const artist = track.artist?.trim() || ''
    const title = track.title?.trim() || ''
    const googleFallback = async (reason: string) => {
      if (!mountedRef.current) return
      const name = [artist, title || track.file_name.replace(/\.[^.]+$/, '')].filter(Boolean).join(' - ')
      await openUrl(`https://www.google.com/search?q=${encodeURIComponent(`${name} release year`)}`)
      setStatus(`${reason} Opened Google search.`, 'sort')
    }
    setReleaseMatches([])
    // MusicBrainz needs both tags; without them Google is the only useful search.
    if (!artist || !title) {
      await googleFallback('No artist or title tag for MusicBrainz.')
      return
    }
    setIsLookingUp(true)
    const unlisten = await listen<string>('release-lookup-progress', (event) => setStatus(event.payload, 'sort'))
    try {
      const matches = await invoke<ReleaseMatch[]>('lookup_release_year', { request: { artist, title } })
      setReleaseMatches(matches)
      if (matches.length) setStatus(`Found ${matches.length} MusicBrainz matches. Choose one.`, 'sort')
      else await googleFallback('No dated MusicBrainz matches found.')
    } catch (error) {
      await googleFallback(`MusicBrainz lookup failed (${String(error)}).`)
    } finally {
      unlisten()
      setIsLookingUp(false)
    }
  }

  return { manualYear, setManualYear, releaseMatches, isLookingUp, lookUp }
}
