import { call } from '../shared/backend.ts'
import { useEffect, useRef, useState, useSyncExternalStore } from 'react'
import { getPlayer } from '../library/player'
import { current } from '../library/queue'
import { knownPaths } from '../library/sets'
import type { SetStatus } from '../library/libraryContext'
import type { LibraryTrack } from '../screens/LibraryPage'
import { barButtons, blendMark, showsBar, upcomingText } from './nowPlayingButtons'
import { CoverImage } from '../shared/CoverCell'
import { drawBands, type Waveform } from '../shared/waveform'
import styles from './NowPlaying.module.css'

/** The queue's track with its controls, under every screen while a queue exists and the bar isn't hidden. */
export function NowPlaying({ library, sets, setStatus }: { library: LibraryTrack[] | null; sets: { track: { path: string } }[] | null; setStatus: SetStatus }) {
  const player = getPlayer()
  const state = useSyncExternalStore(player.subscribe, player.getState)
  const { queue, cover, upcoming } = state
  const canvasRef = useRef<HTMLCanvasElement | null>(null)
  const playedRef = useRef<HTMLDivElement | null>(null)
  const howRef = useRef<HTMLSpanElement | null>(null)
  const [bands, setBands] = useState<Uint8Array>(new Uint8Array())
  const track = queue && current(queue)
  const path = track?.path
  const shown = showsBar(state)

  // The queue belongs to the library on screen: it ends with these screens, and skips what the library lost.
  useEffect(() => () => player.stop(), [player])
  useEffect(() => {
    player.configure({ say: (message) => setStatus(message), known: knownPaths(library, sets) })
  }, [player, library, sets, setStatus])

  useEffect(() => {
    setBands(new Uint8Array())
    if (!path) return
    let wanted = true
    call<Waveform>('track_waveform', { path })
      .then((wave) => wanted && setBands(Uint8Array.from(wave.bands)))
      .catch(() => undefined)
    return () => {
      wanted = false
    }
  }, [path])

  useEffect(() => {
    const canvas = canvasRef.current
    if (!canvas) return
    const draw = () => drawBands(canvas, bands)
    draw()
    const observer = new ResizeObserver(draw)
    observer.observe(canvas)
    return () => observer.disconnect()
  }, [bands, path, shown])

  useEffect(() => {
    const media = player.media
    const update = () => {
      if (playedRef.current) playedRef.current.style.width = media.duration ? `${(media.currentTime / media.duration) * 100}%` : '0'
      if (howRef.current) howRef.current.textContent = upcoming ? upcomingText(upcoming, media.currentTime).how : ''
    }
    update()
    media.addEventListener('timeupdate', update)
    return () => media.removeEventListener('timeupdate', update)
  }, [player, path, upcoming, shown])

  if (!track || !shown) return null
  const mark = blendMark(upcoming, player.media.duration)
  return (
    <section className={styles.bar} aria-label="Now playing">
      <CoverImage src={cover} className={styles.cover} />
      <div className={styles.info}>
        <strong>{track.title || track.label}</strong>
        <span>{track.artist}</span>
      </div>
      <div className={styles.buttons}>
        {barButtons(player, state).map((button) => (
          <button key={button.name} type="button" className={button.primary ? 'primary' : 'ghost'} aria-pressed={button.pressed} onClick={button.click}>
            {button.name}
          </button>
        ))}
      </div>
      {/* oxlint-disable-next-line jsx-a11y/click-events-have-key-events, jsx-a11y/no-static-element-interactions -- mouse-only seeking; playing has its own button */}
      <div
        className={`wave ${styles.wave}`}
        onClick={(event) => {
          const box = event.currentTarget.getBoundingClientRect()
          player.seek((event.clientX - box.left) / box.width)
        }}
      >
        <canvas ref={canvasRef} />
        {mark && <div className={mark.kind === 'beats' ? styles.onBeat : styles.crossfade} style={{ left: mark.left, width: mark.width }} />}
        <div ref={playedRef} className="wave-played" />
      </div>
      <button type="button" className={`ghost ${styles.hide}`} aria-label="Hide bar" title="Hide bar" onClick={player.hideBar}>
        ✕
      </button>
      {/* Kept while there is nothing to say, so the bar's height stays. */}
      {state.autoMix && (
        <p className={styles.upcoming}>
          <span>{upcoming && upcomingText(upcoming, 0).name}</span>
          <span ref={howRef} />
        </p>
      )}
    </section>
  )
}
