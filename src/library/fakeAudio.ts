// Just enough of an AudioContext for the tests of the decks: a clock that is moved by hand.
// A track's bytes are as long as the track has seconds.
import type { DeckContext } from './deck.ts'

export type FakeSource = {
  buffer: { duration: number } | null
  playbackRate: { value: number }
  onended: (() => void) | null
  started: { when: number; offset: number } | null
  stopped: boolean
  output: FakeGain | null
}

export type FakeGain = { curves: { curve: number[]; when: number; seconds: number }[] }

export function fakeAudio() {
  const sources: FakeSource[] = []
  const context = {
    currentTime: 0,
    destination: {},
    resume: () => Promise.resolve(),
    decodeAudioData: (data: ArrayBuffer) => Promise.resolve({ duration: data.byteLength }),
    createBufferSource: () => {
      const source = {
        buffer: null,
        playbackRate: { value: 1 },
        onended: null,
        started: null as FakeSource['started'],
        stopped: false,
        output: null as FakeGain | null,
        connect: (gain: FakeGain) => (source.output = gain),
        disconnect: () => (source.output = null),
        start: (when: number, offset: number) => (source.started = { when, offset }),
        stop: () => (source.stopped = true),
      }
      sources.push(source)
      return source
    },
    createGain: () => {
      const curves: FakeGain['curves'] = []
      return {
        curves,
        gain: { setValueCurveAtTime: (curve: Float32Array, when: number, seconds: number) => curves.push({ curve: [...curve], when, seconds }) },
        connect: () => undefined,
        disconnect: () => undefined,
      }
    },
  }

  /** Moves the clock and ends the sources that have run out. */
  const run = (seconds: number) => {
    context.currentTime += seconds
    for (const source of sources) {
      const { started, buffer, playbackRate, onended, stopped } = source
      if (!started || !buffer || stopped || !onended) continue
      if ((context.currentTime - started.when) * playbackRate.value < buffer.duration - started.offset) continue
      source.onended = null
      onended()
    }
  }

  return { context: context as unknown as DeckContext, clock: context, sources, run }
}
