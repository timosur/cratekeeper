import { call, onMac } from '../../shared/backend.ts'
import { useEffect, useRef, useState } from 'react'
import { drawLevels } from '../../shared/waveform'
import { clock } from './drafts'
import { useRecording, type RecordingOptions } from './useRecording'
import vinyl from './vinyl.module.css'
import styles from './RecordPanel.module.css'

type AudioInput = { index: number; name: string }

type Props = Omit<RecordingOptions, 'onLevel'> & { onClose: () => void }

/** Records a track's audio from an input of the Mac. */
export function RecordPanel({ onClose, ...options }: Props) {
  const { draft, track, fail } = options
  const current = draft.tracks[track]
  const [inputs, setInputs] = useState<AudioInput[]>([])
  const [input, setInput] = useState<number | null>(null)
  const levelsRef = useRef<number[]>([])
  const waveRef = useRef<HTMLCanvasElement>(null)
  const taking = useRecording({
    ...options,
    onLevel: (db) => {
      levelsRef.current.push(db)
      if (waveRef.current) drawLevels(waveRef.current, levelsRef.current)
    },
  })
  const { recording, level, busy, orphan, elsewhere } = taking

  useEffect(() => {
    call<AudioInput[]>('vinyl_audio_inputs')
      .then((found) => {
        setInputs(found)
        setInput(found[0]?.index ?? null)
      })
      .catch(fail)
    // oxlint-disable-next-line react/exhaustive-deps -- once per panel
  }, [])

  const start = () => {
    if (input == null) return
    levelsRef.current = []
    void taking.start(input)
  }

  if (!current) return null
  const meter = Math.min(1, Math.max(0, (level + 60) / 60))
  return (
    <section className={vinyl.panel} aria-label={`Record ${current.position}`}>
      <header>
        <h4>
          Record {current.position} {current.title}
        </h4>
        {/* On the Mac, closing would stop it; on a phone it goes on. */}
        <button type="button" className="ghost" disabled={onMac && recording} onClick={onClose}>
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
        {taking.seconds != null && <span className={vinyl.times}>{clock(taking.seconds).replace(/\.\d$/, '')}</span>}
        {recording ? (
          <button type="button" className="primary" disabled={busy} onClick={() => void taking.stop()}>
            ■ Stop
          </button>
        ) : (
          <button type="button" className="primary" disabled={input == null || busy} onClick={start}>
            ● Record
          </button>
        )}
      </div>
      {recording && <canvas ref={waveRef} className={styles.live} aria-hidden="true" />}
      {taking.ended && <p className="empty-note">The recording has ended. “Stop” saves what was recorded.</p>}
      {orphan && (
        <p className={vinyl.notice} role="alert">
          A recording of {orphan.position} {orphan.title} is running, a track that is no longer in this draft.{' '}
          <button type="button" disabled={busy} onClick={() => void taking.discard?.()}>
            Stop it
          </button>
        </p>
      )}
      {!recording && elsewhere && (
        <p className={vinyl.notice}>
          A recording of {elsewhere.position} {elsewhere.title} in draft {elsewhere.id} is running. Stop it there first.
        </p>
      )}
      <p className="empty-note">Play the record, stop when you have enough, and the whole recording is saved. You can cut it afterwards.</p>
      {!onMac && <p className="empty-note">The Mac records from its own input. It goes on when the phone is locked, for up to 60 minutes.</p>}
    </section>
  )
}
