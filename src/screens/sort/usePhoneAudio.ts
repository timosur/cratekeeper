import { useEffect, useState } from 'react'
import { call, onMac } from '../../shared/backend'
import { createAudioRecovery, type AudioProblem } from './audioRecovery'
import { element, phoneElement } from './phoneElement'

/** The phone's audio element, and what is wrong with its audio. Nothing of it on the Mac. */
export function usePhoneAudio(path: string | undefined) {
  const [media] = useState(() => (onMac ? undefined : phoneElement()))
  const [problem, setProblem] = useState<AudioProblem>(null)
  const [recovery] = useState(() =>
    createAudioRecovery({
      // The path starts with the library's made-up folder.
      reachable: () => {
        const library = element?.dataset.library ?? ''
        return call('check_library_root', { library, root: `/${library}` })
      },
      load: () => element?.load(),
      show: setProblem,
    }),
  )

  useEffect(() => {
    if (!media) return
    recovery.reset()
    media.dataset.library = path?.split('/')[1] ?? ''
    // While the queue plays on the element, Sort must not empty it.
    if (path || media.dataset.queue) return
    media.removeAttribute('src')
    media.load()
  }, [media, path, recovery])

  useEffect(() => {
    if (!media) return
    // The queue's own recovery handles the element while it plays there.
    const failed = () => {
      if (!media.getAttribute('src') || media.dataset.queue) return
      const network = media.error?.code === MediaError.MEDIA_ERR_NETWORK
      void recovery.failed({ network, at: media.currentTime, playing: !media.paused })
    }
    const loaded = () => {
      if (media.dataset.queue) return
      const from = recovery.loaded()
      if (!from) return
      media.currentTime = from.at
      if (from.playing) void media.play().catch(() => undefined)
    }
    const played = () => {
      if (!media.paused && !media.seeking) recovery.played(media.currentTime)
    }
    media.addEventListener('error', failed)
    media.addEventListener('loadedmetadata', loaded)
    media.addEventListener('timeupdate', played)
    return () => {
      media.removeEventListener('error', failed)
      media.removeEventListener('loadedmetadata', loaded)
      media.removeEventListener('timeupdate', played)
    }
  }, [media, recovery])

  return { media, problem, reloadAudio: recovery.retry }
}
