import { convertFileSrc } from '@tauri-apps/api/core'
import { useEffect, useRef, useState } from 'react'
import WaveSurfer from 'wavesurfer.js'
import RegionsPlugin, { type Region } from 'wavesurfer.js/dist/plugins/regions.esm.js'
import { clock } from './drafts'
import { useSpaceToggle } from './useSpaceToggle'
import vinyl from './vinyl.module.css'

const REGION_COLOUR = 'rgba(47, 155, 255, 0.25)'

type Props = { source: string; label: string; busy: string; onSave: (start: number, end: number) => void; onClose: () => void }

/** Keeps the selected part of a track's audio. */
export function CutPanel({ source, label, busy, onSave, onClose }: Props) {
  const waveRef = useRef<HTMLDivElement>(null)
  const wsRef = useRef<WaveSurfer | null>(null)
  const regionRef = useRef<Region | null>(null)
  const [selection, setSelection] = useState<{ start: number; end: number } | null>(null)
  const [playing, setPlaying] = useState(false)

  useEffect(() => {
    if (!waveRef.current) return
    const regions = RegionsPlugin.create()
    const ws = WaveSurfer.create({
      container: waveRef.current,
      height: 120,
      waveColor: '#6c7480',
      progressColor: '#2f9bff',
      cursorColor: '#ffffff',
      url: convertFileSrc(source),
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
    ws.on('play', () => setPlaying(true))
    ws.on('pause', () => setPlaying(false))
    wsRef.current = ws
    return () => ws.destroy()
  }, [source])

  // With a selection, play always starts there, wherever it was moved to, and stops at its end.
  const toggle = () => {
    const ws = wsRef.current
    if (!ws) return
    if (ws.isPlaying()) ws.pause()
    else if (regionRef.current) regionRef.current.play(true)
    else void ws.play()
  }

  useSpaceToggle(toggle)

  return (
    <section className={vinyl.panel} aria-label={`Cut ${label}`}>
      <header>
        <h4>Cut {label}</h4>
        <button type="button" className="ghost" onClick={onClose}>
          Close
        </button>
      </header>
      <div ref={waveRef} className={vinyl.cutWave} />
      <div className={vinyl.panelControls}>
        <button type="button" title="Plays the selection, or everything without one (Space)" onClick={toggle}>
          {playing ? 'Pause' : 'Play'}
        </button>
        <span className={vinyl.times}>
          {selection ? `${clock(selection.start)} – ${clock(selection.end)} (${clock(selection.end - selection.start)})` : 'Drag on the waveform to select'}
        </span>
        <span className={vinyl.spacer} />
        <button type="button" className="primary" disabled={!selection || !!busy} onClick={() => selection && onSave(selection.start, selection.end)}>
          {busy || 'Save snippet'}
        </button>
      </div>
    </section>
  )
}
