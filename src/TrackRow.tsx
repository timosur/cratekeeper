import { convertFileSrc, invoke } from '@tauri-apps/api/core'
import { useEffect, useRef, useState, type ReactNode } from 'react'
import { drawBands } from './waveform'

// Paging quickly through a genre must not decode dozens of tracks at once.
const MAX_DECODES = 3
let decoding = 0
const waiting: (() => void)[] = []

async function loadWaveform(path: string, wanted: () => boolean) {
  if (decoding < MAX_DECODES) decoding++
  else await new Promise<void>((resolve) => waiting.push(resolve)) // takes over the finished decode's slot
  try {
    return wanted() ? Uint8Array.from(await invoke<number[]>('track_waveform', { path })) : new Uint8Array()
  } finally {
    const next = waiting.shift()
    if (next) next()
    else decoding--
  }
}

// One library track (Library, Duplicates, Unrated): play/pause, its details, and a 3-band overview to click-seek.
export function TrackRow({ path, label, info, action }: { path: string; label: string; info: ReactNode; action: ReactNode }) {
  const rowRef = useRef<HTMLLIElement | null>(null)
  const [seen, setSeen] = useState(false)
  const canvasRef = useRef<HTMLCanvasElement | null>(null)
  const audioRef = useRef<HTMLAudioElement | null>(null)
  const playedRef = useRef<HTMLDivElement | null>(null)
  const [bands, setBands] = useState<Uint8Array | null>(null)
  const [playing, setPlaying] = useState(false)

  // Decoding a whole track is slow, so a row waits until it has been on screen for a moment.
  useEffect(() => {
    const row = rowRef.current
    if (!row) return
    let timer = 0
    const observer = new IntersectionObserver(([entry]) => {
      window.clearTimeout(timer)
      if (!entry.isIntersecting) return
      timer = window.setTimeout(() => {
        observer.disconnect()
        setSeen(true)
      }, 150)
    })
    observer.observe(row)
    return () => {
      window.clearTimeout(timer)
      observer.disconnect()
    }
  }, [])

  useEffect(() => {
    if (!seen) return
    let current = true
    setBands(null)
    loadWaveform(path, () => current)
      .then((data) => current && setBands(data))
      .catch(() => current && setBands(new Uint8Array()))
    return () => {
      current = false
    }
  }, [path, seen])

  useEffect(() => {
    const canvas = canvasRef.current
    if (!canvas) return
    const draw = () => drawBands(canvas, bands ?? new Uint8Array())
    draw()
    const observer = new ResizeObserver(draw)
    observer.observe(canvas)
    return () => observer.disconnect()
  }, [bands])

  return (
    <li ref={rowRef}>
      <button
        type="button"
        className="primary dupe-play"
        aria-label={`${playing ? 'Pause' : 'Play'} ${label}`}
        onClick={() => {
          const audio = audioRef.current
          if (audio) void (audio.paused ? audio.play() : audio.pause())
        }}
      >
        {playing ? '❚❚' : '▶'}
      </button>
      {info}
      <div
        className="wave dupe-wave"
        onClick={(event) => {
          const audio = audioRef.current
          if (!audio || !audio.duration) return
          const box = event.currentTarget.getBoundingClientRect()
          audio.currentTime = ((event.clientX - box.left) / box.width) * audio.duration
          void audio.play()
        }}
      >
        <canvas ref={canvasRef} />
        <div ref={playedRef} className="wave-played" />
      </div>
      {action}
      <audio
        ref={audioRef}
        preload={seen ? 'metadata' : 'none'}
        src={convertFileSrc(path)}
        onTimeUpdate={(event) => {
          const audio = event.currentTarget
          if (playedRef.current) playedRef.current.style.width = audio.duration ? `${(audio.currentTime / audio.duration) * 100}%` : '0'
        }}
        onPlay={(event) => {
          setPlaying(true)
          document.querySelectorAll('audio').forEach((audio) => audio !== event.currentTarget && audio.pause())
        }}
        onPause={() => setPlaying(false)}
        onEnded={() => setPlaying(false)}
      />
    </li>
  )
}
