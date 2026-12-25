import { useEffect, useRef, useState } from 'react'
import { onMac } from '../../shared/backend.ts'
import WaveSurfer from 'wavesurfer.js'
import RegionsPlugin, { type Region } from 'wavesurfer.js/dist/plugins/regions.esm.js'
import { clock } from './drafts'
import { cutAudio } from './remote'
import { useSpaceToggle } from './useSpaceToggle'
import vinyl from './vinyl.module.css'

const REGION_COLOUR = 'rgba(47, 155, 255, 0.25)'

type Props = {
  source: string
  label: string
  busy: string
  onSave: (start: number, end: number) => void
  onClose: () => void
  // Audio that is not the snippet yet: it can be saved whole, or rejected.
  preview?: { onSaveWhole: () => void; onBack: () => void }
}

/** Keeps the selected part of a track's audio, or all of a previewed one. */
export function CutPanel({ source, label, busy, onSave, onClose, preview }: Props) {
  const waveRef = useRef<HTMLDivElement>(null)
  const wsRef = useRef<WaveSurfer | null>(null)
  const regionRef = useRef<Region | null>(null)
  const [selection, setSelection] = useState<{ start: number; end: number } | null>(null)
  const [playing, setPlaying] = useState(false)
  // A phone waits for the Mac to draw it; the window draws it itself, as before.
  const [loading, setLoading] = useState(!onMac)
  const [problem, setProblem] = useState('')

  useEffect(() => {
    let ws: WaveSurfer | null = null
    let over = false
    setLoading(!onMac)
    setProblem('')
    const draw = (audio: Awaited<ReturnType<typeof cutAudio>>) => {
      if (over || !waveRef.current) return
      setLoading(false)
      const regions = RegionsPlugin.create()
      ws = WaveSurfer.create({
        container: waveRef.current,
        height: 120,
        waveColor: '#6c7480',
        progressColor: '#2f9bff',
        cursorColor: '#ffffff',
        ...audio,
        plugins: [regions],
      })
      const track = (region: Region) => {
        regionRef.current = region
        setSelection({ start: region.start, end: region.end })
      }
      regions.enableDragSelection({ color: REGION_COLOUR })
      regions.on('region-created', (region) => {
        // One selection at a time: dragging a new one replaces the old.
        regions.getRegions().forEach((other) => other !== region && other.remove())
        track(region)
      })
      regions.on('region-updated', track)
      const player = ws
      // Clicking the waveform seeks there and plays, like the rows on the other screens.
      player.on('interaction', () => void player.play())
      ws.on('play', () => setPlaying(true))
      ws.on('pause', () => setPlaying(false))
      wsRef.current = ws
    }
    cutAudio(source)
      .then(draw)
      .catch((error) => {
        if (over) return
        setLoading(false)
        setProblem(String(error))
      })
    return () => {
      over = true
      wsRef.current = null
      ws?.destroy()
    }
  }, [source])

  // With a selection, play always starts there, wherever it was moved to, and stops at its end.
  const toggle = () => {
    const ws = wsRef.current
    if (!ws) return
    if (ws.isPlaying()) ws.pause()
    else if (regionRef.current) regionRef.current.play(true)
    else void ws.play()
  }

  const clear = () => {
    // Removing the region leaves its stop point behind; pausing drops it.
    wsRef.current?.pause()
    regionRef.current?.remove()
    regionRef.current = null
    setSelection(null)
  }

  useSpaceToggle(toggle)

  const title = `${preview ? 'Preview' : 'Cut'} ${label}`
  const saveLabel = !preview ? 'Save snippet' : selection ? 'Save selection' : 'Save whole track'

  return (
    <section className={vinyl.panel} aria-label={title}>
      <header>
        <h4>{title}</h4>
        <button type="button" className="ghost" disabled={!!busy} onClick={onClose}>
          Close
        </button>
      </header>
      {loading && <p className="empty-note">Drawing waveform…</p>}
      {problem && <p className="empty-note" role="alert">{problem}</p>}
      <div ref={waveRef} className={vinyl.cutWave} />
      <div className={vinyl.panelControls}>
        <button type="button" title="Plays the selection, or everything without one (Space)" onClick={toggle}>
          {playing ? 'Pause' : 'Play'}
        </button>
        <span className={vinyl.times}>
          {selection ? `${clock(selection.start)} – ${clock(selection.end)} (${clock(selection.end - selection.start)})` : 'Drag on the waveform to select'}
        </span>
        {selection && (
          <button type="button" className="ghost" onClick={clear}>
            Clear selection
          </button>
        )}
        <span className={vinyl.spacer} />
        {preview && (
          <button type="button" className="ghost" disabled={!!busy} onClick={preview.onBack}>
            Back to results
          </button>
        )}
        <button
          type="button"
          className="primary"
          disabled={(!selection && !preview) || !!busy}
          onClick={() => (selection ? onSave(selection.start, selection.end) : preview?.onSaveWhole())}
        >
          {busy || saveLabel}
        </button>
      </div>
    </section>
  )
}
