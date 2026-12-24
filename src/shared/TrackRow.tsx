import { convertFileSrc, invoke } from '@tauri-apps/api/core'
import { useEffect, useRef, useState, type ReactNode } from 'react'
import { drawBands } from './waveform'
import styles from './TrackRow.module.css'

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

export type SetStatus = (message: string | ((current: string) => string)) => void

// One library track (Library, Duplicates, Unrated): play/pause, its details, and a 3-band overview to click-seek.
// With `onDemand` the player and waveform only exist once the user asks for a preview, for lists with many rows.
// `opened` starts that preview right away.
type Props = { path: string; label: string; info?: ReactNode; action?: ReactNode; setStatus: SetStatus; onDemand?: boolean; opened?: boolean }

export function TrackRow({ path, label, info, action, setStatus, onDemand = false, opened = false }: Props) {
  const rowRef = useRef<HTMLLIElement | null>(null)
  const [seen, setSeen] = useState(opened)
  const active = seen || !onDemand
  const canvasRef = useRef<HTMLCanvasElement | null>(null)
  const audioRef = useRef<HTMLAudioElement | null>(null)
  const playedRef = useRef<HTMLDivElement | null>(null)
  const [bands, setBands] = useState<Uint8Array | null>(null)
  const [playing, setPlaying] = useState(false)

  // Decoding a whole track is slow, so a row waits until it has been on screen for a moment.
  useEffect(() => {
    const row = rowRef.current
    if (!row || onDemand) return
    let timer = 0
    const observer = new IntersectionObserver(([entry]) => {
      window.clearTimeout(timer)
      if (!entry?.isIntersecting) return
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
  }, [onDemand])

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
  }, [bands, active])

  useEffect(() => {
    if (!playing) return
    const message = `Playing: ${label}`
    setStatus(message)
    // Leaves the message alone if another track or event has replaced it.
    return () => setStatus((current) => (current === message ? '' : current))
  }, [playing, label, setStatus])

  return (
    <li ref={rowRef}>
      <button
        type="button"
        className={`primary ${styles.play}`}
        aria-label={`${playing ? 'Pause' : 'Play'} ${label}`}
        onClick={() => {
          const audio = audioRef.current
          if (!audio) setSeen(true) // mounts the player, which starts by itself
          else void (audio.paused ? audio.play() : audio.pause())
        }}
      >
        {playing ? '❚❚' : '▶'}
      </button>
      {info}
      {/* oxlint-disable-next-line jsx-a11y/click-events-have-key-events, jsx-a11y/no-static-element-interactions -- mouse-only seeking; playing has its own button */}
      <div
        className={`wave ${styles.rowWave}`}
        onClick={(event) => {
          const audio = audioRef.current
          if (!audio || !audio.duration) return
          const box = event.currentTarget.getBoundingClientRect()
          audio.currentTime = ((event.clientX - box.left) / box.width) * audio.duration
          void audio.play()
        }}
      >
        {active ? (
          <>
            <canvas ref={canvasRef} />
            <div ref={playedRef} className="wave-played" />
            {onDemand && !bands && <span className={styles.loading}>Drawing waveform…</span>}
          </>
        ) : (
          <button type="button" className={styles.preview} aria-label={`Preview ${label}`} onClick={() => setSeen(true)}>
            Preview
          </button>
        )}
      </div>
      {action}
      {active && (
        <audio
          ref={audioRef}
          autoPlay={onDemand}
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
      )}
    </li>
  )
}
