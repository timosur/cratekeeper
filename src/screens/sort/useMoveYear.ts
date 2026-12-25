import { call, onEvent, onMac, openLink } from '../../shared/backend.ts'
import { useEffect, useState } from 'react'
import type { LibraryContext } from '../../library/libraryContext'
import type { TrackInfo } from '../../shared/tracks'

type ReleaseMatch = { title: string; artist: string; year: string; score: string }

/** Google, for what MusicBrainz can't answer. iOS blocks a page opened after a wait, so a phone gets a link to tap. */
export async function searchInstead(url: string, reason: string, offer: (url: string) => void, say: (message: string) => void) {
  if (onMac) {
    await openLink(url)
    say(`${reason} Opened Google search.`)
  } else {
    offer(url)
    say(`${reason} Tap Search Google.`)
  }
}

/** The year typed or looked up for the selected track; both are dropped with the next track. */
export function useMoveYear(ctx: LibraryContext, track: TrackInfo | undefined) {
  const [manualYear, setManualYear] = useState<string | undefined>()
  const [releaseMatches, setReleaseMatches] = useState<ReleaseMatch[]>([])
  const [isLookingUp, setIsLookingUp] = useState(false)
  const [searchUrl, setSearchUrl] = useState('')
  const path = track?.path

  useEffect(() => {
    setReleaseMatches([])
    setSearchUrl('')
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
      const url = `https://www.google.com/search?q=${encodeURIComponent(`${name} release year`)}`
      await searchInstead(url, reason, setSearchUrl, (message) => setStatus(message, 'sort'))
    }
    setReleaseMatches([])
    setSearchUrl('')
    // MusicBrainz needs both tags; without them Google is the only useful search.
    if (!artist || !title) {
      await googleFallback('No artist or title tag for MusicBrainz.')
      return
    }
    setIsLookingUp(true)
    const unlisten = await onEvent<string>('release-lookup-progress', (payload) => setStatus(payload, 'sort'))
    try {
      const matches = await call<ReleaseMatch[]>('lookup_release_year', { request: { artist, title } })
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

  return { manualYear, setManualYear, releaseMatches, searchUrl, isLookingUp, lookUp }
}
