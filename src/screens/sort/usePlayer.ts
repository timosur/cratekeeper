import { call, fileUrl } from '../../shared/backend.ts'
import { useEffect, useRef, useState, type RefObject } from 'react'
import WaveSurfer from 'wavesurfer.js'
import type { SetStatus } from '../../library/libraryContext'
import type { Page, TrackInfo } from '../../shared/tracks'
import { drawBands, type Waveform } from '../../shared/waveform'
import { getPlayer } from '../../library/player'
import { usePhoneAudio } from './usePhoneAudio'

/** The Sort screen's player: loads the selected track and plays it while that screen is shown. */
export function usePlayer(selectedTrack: TrackInfo | undefined, pageRef: RefObject<Page>, setStatus: SetStatus) {
  const waveRef = useRef<HTMLDivElement | null>(null)
  const wsRef = useRef<WaveSurfer | null>(null)
  const bandsCanvasRef = useRef<HTMLCanvasElement | null>(null)
  const playedRef = useRef<HTMLDivElement | null>(null)
  const [bands, setBands] = useState<Uint8Array | null>(null)
  const [isPlaying, setIsPlaying] = useState(false)
  const [audioReady, setAudioReady] = useState(false)
  // Set while the track still loads, so it does not start by itself.
  const heldRef = useRef(false)
  const selectedPath = selectedTrack?.path
  const { media, problem, reloadAudio } = usePhoneAudio(selectedPath)

  useEffect(() => {
    heldRef.current = false
    if (!waveRef.current || !selectedTrack) {
      wsRef.current?.destroy()
      wsRef.current = null
      setAudioReady(false)
      return
    }

    const src = fileUrl(selectedTrack.path)
    setAudioReady(false)
    setStatus(`Loading audio: ${selectedTrack.file_name}`, 'sort')

    const ws = WaveSurfer.create({
      container: waveRef.current,
      height: 140,
      // The 3-band canvas underneath draws the waveform; wavesurfer only plays, seeks and shows the cursor.
      waveColor: 'transparent',
      progressColor: 'transparent',
      cursorColor: 'var(--ink)',
      cursorWidth: 2,
      url: src,
      // The phone streams the file: with peaks of its own, wavesurfer doesn't fetch all of it.
      ...(media && { media, peaks: [[0]] }),
    })

    ws.on('timeupdate', (time) => {
      const duration = ws.getDuration()
      if (playedRef.current) playedRef.current.style.width = duration ? `${(time / duration) * 100}%` : '0'
    })

    // Clicking the waveform seeks there and plays, like the rows on the other screens.
    ws.on('interaction', () => void ws.play())
    ws.on('play', () => {
      setIsPlaying(true)
      // Only one thing plays at a time: the queue pauses and its bar hides.
      getPlayer().giveWay()
      // While Sort sounds, the media keys control it instead of the queue.
      getPlayer().holdKeys({ play: () => void ws.play(), pause: () => ws.pause() })
    })
    const releaseKeys = () => getPlayer().holdKeys(null)
    ws.on('pause', () => {
      setIsPlaying(false)
      releaseKeys()
    })
    ws.on('finish', () => {
      setIsPlaying(false)
      releaseKeys()
    })
    ws.on('ready', () => {
      setAudioReady(true)
      // Sort stays mounted behind the other screens; it must not start playing there.
      // A phone only plays by itself once the user has started the player.
      const autoplay = pageRef.current === 'sort' && !heldRef.current && (!media || !!media.dataset.started)
      setStatus(`Loaded: ${selectedTrack.file_name}${autoplay ? ' (autoplay)' : ''}`, 'sort')
      if (!autoplay) return
      void Promise.resolve(ws.play()).catch((error) => {
        setStatus(`Loaded: ${selectedTrack.file_name}. Autoplay blocked: ${String(error)}`, 'sort')
      })
    })
    ws.on('error', (message) => {
      setAudioReady(false)
      // The phone says so under the player.
      if (media) return
      setStatus(
        `Playback failed for ${selectedTrack.file_name}. Check tauri asset protocol scope and file format. ${String(message)}`,
        'sort',
      )
    })

    wsRef.current = ws
    setIsPlaying(false)

    return () => {
      ws.destroy()
      // wavesurfer leaves an element it was given playing.
      media?.pause()
      getPlayer().holdKeys(null)
      wsRef.current = null
      setAudioReady(false)
    }
    // oxlint-disable-next-line react/exhaustive-deps -- a rescan makes new track objects; only another file may restart playback
  }, [selectedTrack?.path])

  // The other way round: the queue starting from its bar or the lock screen pauses Sort.
  useEffect(() => {
    const queue = getPlayer().media
    const pause = () => wsRef.current?.pause()
    queue.addEventListener('play', pause)
    return () => queue.removeEventListener('play', pause)
  }, [])

  useEffect(() => {
    setBands(null)
    if (playedRef.current) playedRef.current.style.width = '0'
    if (!selectedPath) return
    let current = true
    call<Waveform>('track_waveform', { path: selectedPath })
      .then((found) => current && setBands(Uint8Array.from(found.bands)))
      .catch((error) => current && setStatus(String(error), 'sort'))
    return () => {
      current = false
    }
  }, [selectedPath, setStatus])

  useEffect(() => {
    const canvas = bandsCanvasRef.current
    if (!canvas) return
    const draw = () => drawBands(canvas, bands ?? new Uint8Array())
    draw()
    const observer = new ResizeObserver(draw)
    observer.observe(canvas)
    return () => observer.disconnect()
  }, [bands])

  return {
    waveRef,
    bandsCanvasRef,
    playedRef,
    isPlaying,
    audioReady,
    problem,
    reloadAudio,
    toggle: () => void wsRef.current?.playPause(),
    skip: (seconds: number) => wsRef.current?.skip(seconds),
    pause: () => wsRef.current?.pause(),
    /** Pauses and cancels the autoplay; the track can still be played by hand. */
    hold: () => {
      heldRef.current = true
      wsRef.current?.pause()
    },
  }
}

export type Player = ReturnType<typeof usePlayer>
