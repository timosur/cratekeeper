import { invoke } from '@tauri-apps/api/core'
import { listen } from '@tauri-apps/api/event'
import { useEffect, useRef, useState } from 'react'
import { drawLevels } from '../../shared/waveform'
import type { Draft } from './drafts'
import vinyl from './vinyl.module.css'
import styles from './RecordPanel.module.css'

type AudioInput = { index: number; name: string }

type Props = {
  root: string
  draft: Draft
  track: number
  fail: (error: unknown) => void
  onRecorded: (source: string) => void
  onClose: () => void
}

/** Records a track's audio from an input. */
export function RecordPanel({ root, draft, track, fail, onRecorded, onClose }: Props) {
  const current = draft.tracks[track]
  const [inputs, setInputs] = useState<AudioInput[]>([])
  const [input, setInput] = useState<number | null>(null)
  const [recording, setRecording] = useState(false)
  const [level, setLevel] = useState(-100)
  const recordingRef = useRef(false)
  const levelsRef = useRef<number[]>([])
  const waveRef = useRef<HTMLCanvasElement>(null)

  useEffect(() => {
    invoke<AudioInput[]>('vinyl_audio_inputs')
      .then((found) => {
        setInputs(found)
        setInput(found[0]?.index ?? null)
      })
      .catch(fail)
    const unlisten = listen<number>('vinyl-record-level', (event) => {
      setLevel(event.payload)
      levelsRef.current.push(event.payload)
      if (waveRef.current) drawLevels(waveRef.current, levelsRef.current)
    })
    return () => {
      void unlisten.then((stop) => stop())
      // Leaving mid-recording must not leave ffmpeg running.
      if (recordingRef.current) void invoke('vinyl_record_stop').catch(() => {})
    }
    // oxlint-disable-next-line react/exhaustive-deps -- a re-run would stop the recording
  }, [])

  const start = async () => {
    if (input == null) return
    levelsRef.current = []
    try {
      await invoke('vinyl_record_start', { root, id: draft.id, input })
      recordingRef.current = true
      setRecording(true)
    } catch (error) {
      fail(error)
    }
  }

  const stop = async () => {
    recordingRef.current = false
    setRecording(false)
    setLevel(-100)
    try {
      onRecorded(await invoke<string>('vinyl_record_stop'))
    } catch (error) {
      fail(error)
    }
  }

  if (!current) return null
  const meter = Math.min(1, Math.max(0, (level + 60) / 60))
  return (
    <section className={vinyl.panel} aria-label={`Record ${current.position}`}>
      <header>
        <h4>
          Record {current.position} {current.title}
        </h4>
        <button type="button" className="ghost" disabled={recording} onClick={onClose}>
          Close
        </button>
      </header>
      <div className={vinyl.panelControls}>
        <select aria-label="Audio input" value={input ?? ''} disabled={recording} onChange={(event) => setInput(Number(event.target.value))}>
          {inputs.map((option) => (
            <option key={option.index} value={option.index}>
              {option.name}
            </option>
          ))}
        </select>
        <div className={styles.meter} role="meter" aria-label="Input level" aria-valuemin={-60} aria-valuemax={0} aria-valuenow={Math.round(level)}>
          <span style={{ width: `${meter * 100}%` }} className={level > -1 ? styles.clip : undefined} />
        </div>
        {recording ? (
          <button type="button" className="primary" onClick={() => void stop()}>
            ■ Stop
          </button>
        ) : (
          <button type="button" className="primary" disabled={input == null} onClick={() => void start()}>
            ● Record
          </button>
        )}
      </div>
      {recording && <canvas ref={waveRef} className={styles.live} aria-hidden="true" />}
      <p className="empty-note">Play the record, stop when you have enough, and the whole recording is saved. You can cut it afterwards.</p>
    </section>
  )
}
