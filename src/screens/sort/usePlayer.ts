import { convertFileSrc, invoke } from '@tauri-apps/api/core'
import { useEffect, useRef, useState, type RefObject } from 'react'
import WaveSurfer from 'wavesurfer.js'
import type { SetStatus } from '../../library/libraryContext'
import type { Page, TrackInfo } from '../../shared/tracks'
import { drawBands } from '../../shared/waveform'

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

  useEffect(() => {
    heldRef.current = false
    if (!waveRef.current || !selectedTrack) {
      wsRef.current?.destroy()
      wsRef.current = null
      setAudioReady(false)
      return
    }

    const src = convertFileSrc(selectedTrack.path)
    setAudioReady(false)
    setStatus(`Loading audio: ${selectedTrack.file_name}`, 'sort')

    const ws = WaveSurfer.create({
      container: waveRef.current,
      height: 140,
      // The 3-band canvas underneath draws the waveform; wavesurfer only plays, seeks and shows the cursor.
      waveColor: 'transparent',
      progressColor: 'transparent',
      cursorColor: '#ffffff',
      cursorWidth: 2,
      url: src,
    })

    ws.on('timeupdate', (time) => {
      const duration = ws.getDuration()
      if (playedRef.current) playedRef.current.style.width = duration ? `${(time / duration) * 100}%` : '0'
    })

    ws.on('play', () => setIsPlaying(true))
    ws.on('pause', () => setIsPlaying(false))
    ws.on('finish', () => setIsPlaying(false))
    ws.on('ready', () => {
      setAudioReady(true)
      // Sort stays mounted behind the other screens; it must not start playing there.
      const autoplay = pageRef.current === 'sort' && !heldRef.current
      setStatus(`Loaded: ${selectedTrack.file_name}${autoplay ? ' (autoplay)' : ''}`, 'sort')
      if (!autoplay) return
      void Promise.resolve(ws.play()).catch((error) => {
        setStatus(`Loaded: ${selectedTrack.file_name}. Autoplay blocked: ${String(error)}`, 'sort')
      })
    })
    ws.on('error', (message) => {
      setAudioReady(false)
      setStatus(
        `Playback failed for ${selectedTrack.file_name}. Check tauri asset protocol scope and file format. ${String(message)}`,
        'sort',
      )
    })

    wsRef.current = ws
    setIsPlaying(false)

    return () => {
      ws.destroy()
      wsRef.current = null
      setAudioReady(false)
    }
    // oxlint-disable-next-line react/exhaustive-deps -- a rescan makes new track objects; only another file may restart playback
  }, [selectedTrack?.path])

  useEffect(() => {
    setBands(null)
    if (playedRef.current) playedRef.current.style.width = '0'
    if (!selectedPath) return
    let current = true
    invoke<number[]>('track_waveform', { path: selectedPath })
      .then((data) => current && setBands(Uint8Array.from(data)))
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

  // Lets go of the file, so it can be moved away.
  const unload = () => {
    wsRef.current?.pause()
    wsRef.current?.destroy()
    wsRef.current = null
    setIsPlaying(false)
    setAudioReady(false)
  }

  return {
    waveRef,
    bandsCanvasRef,
    playedRef,
    isPlaying,
    audioReady,
    toggle: () => void wsRef.current?.playPause(),
    skip: (seconds: number) => wsRef.current?.skip(seconds),
    pause: () => wsRef.current?.pause(),
    /** Pauses and cancels the autoplay; the track can still be played by hand. */
    hold: () => {
      heldRef.current = true
      wsRef.current?.pause()
    },
    unload,
  }
}

export type Player = ReturnType<typeof usePlayer>
