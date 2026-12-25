// The Record panel's recording: the Mac's window starts and stops its own, a phone looks after one that
// goes on without it.

import { useEffect, useRef, useState } from 'react'
import { call, onEvent, onMac } from '../../shared/backend.ts'
import type { Draft } from './drafts.ts'
import { recordingsFor, watchRecordings, type Recording } from './remote.ts'

export type RecordingOptions = {
  root: string
  draft: Draft
  track: number
  fail: (error: unknown) => void
  onRecorded: (source: string) => void
  /** A level in dB, for the waveform. */
  onLevel: (db: number) => void
}

/** What both versions give the panel. */
type Taking = {
  recording: boolean
  level: number
  /** A start or stop is on its way. */
  busy: boolean
  start: (input: number) => Promise<void>
  stop: () => Promise<void>
  /** Only on a phone: how long it has run, and what else is being recorded. */
  seconds?: number
  ended?: boolean
  orphan?: Recording
  elsewhere?: Recording
  discard?: () => Promise<void>
}

/** Leaving the panel stops the recording it started. */
function useMacRecording({ root, draft, track, fail, onRecorded, onLevel }: RecordingOptions): Taking {
  const [recording, setRecording] = useState(false)
  const [level, setLevel] = useState(-100)
  // Its number, so that stopping never stops another one, such as a phone's.
  const numberRef = useRef<number | null>(null)

  useEffect(() => {
    const unlisten = onEvent<number>('vinyl-record-level', (payload) => {
      setLevel(payload)
      onLevel(payload)
    })
    return () => {
      void unlisten.then((stop) => stop())
      // Leaving mid-recording must not leave ffmpeg running.
      if (numberRef.current !== null) void call('vinyl_record_stop', { recording: numberRef.current }).catch(() => {})
    }
    // oxlint-disable-next-line react/exhaustive-deps -- a re-run would stop the recording
  }, [])

  const start = async (input: number) => {
    try {
      numberRef.current = await call<number>('vinyl_record_start', { root, id: draft.id, track, input })
      setRecording(true)
    } catch (error) {
      fail(error)
    }
  }

  const stop = async () => {
    const number = numberRef.current
    numberRef.current = null
    setRecording(false)
    setLevel(-100)
    try {
      onRecorded(await call<string>('vinyl_record_stop', { recording: number }))
    } catch (error) {
      fail(error)
    }
  }

  return { recording, level, busy: false, start, stop }
}

/** The Mac records; the panel only shows it, so closing it or locking the phone changes nothing. */
function usePhoneRecording({ root, draft, track, fail, onRecorded, onLevel }: RecordingOptions): Taking {
  const [all, setAll] = useState<Recording[]>([])
  const [busy, setBusy] = useState(false)
  const found = recordingsFor(all, root, draft, track)
  const latest = useRef({ found, onLevel })
  latest.current = { found, onLevel }

  useEffect(
    () =>
      watchRecordings((next) => {
        setAll(next)
        const mine = recordingsFor(next, root, draft, track).mine
        // Asked twice a second: drawn five wide, so the waveform scrolls about as fast as on the Mac.
        if (mine?.running) for (let i = 0; i < 5; i++) latest.current.onLevel(mine.level)
      }),
    // oxlint-disable-next-line react/exhaustive-deps -- the panel is mounted anew for another track
    [],
  )

  const act = async (work: () => Promise<void>) => {
    setBusy(true)
    try {
      await work()
    } catch (error) {
      fail(error)
    } finally {
      setBusy(false)
    }
  }
  const take = async (recording: number) => {
    const source = await call<string>('vinyl_record_stop', { recording })
    setAll((old) => old.filter((one) => one.recording !== recording))
    return source
  }

  const { mine, orphan, elsewhere } = found
  return {
    recording: !!mine,
    level: mine?.running ? mine.level : -100,
    busy,
    start: (input) =>
      act(async () => {
        const recording = await call<number>('vinyl_record_start', { root, id: draft.id, track, input })
        const { position = '', title = '' } = draft.tracks[track] ?? {}
        setAll((old) => [...old, { recording, root, id: draft.id, track, position, title, seconds: 0, level: -100, running: true }])
      }),
    stop: () => act(async () => mine && onRecorded(await take(mine.recording))),
    seconds: mine?.seconds,
    ended: !!mine && !mine.running,
    orphan,
    elsewhere,
    // The audio stays in the draft's folder; no track is given it.
    discard: () =>
      act(async () => {
        if (orphan) await take(orphan.recording)
      }),
  }
}

export const useRecording = (options: RecordingOptions) => (onMac ? useMacRecording : usePhoneRecording)(options)
