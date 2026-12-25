// One decoded track on an AudioContext, with the part of an audio element's behaviour the player uses.
// Times come from the context's clock, so a throttled timer only delays `timeupdate`, never the audio.
import { gains } from './autoMix.ts'

const TIME_UPDATE_MS = 250
const CURVE_POINTS = 65

export type DeckContext = Pick<AudioContext, 'currentTime' | 'destination' | 'createBufferSource' | 'createGain' | 'decodeAudioData' | 'resume'>

/** The bytes of a track, for `decodeAudioData`. */
export async function fetchAudio(url: string) {
  const response = await fetch(url)
  if (!response.ok) throw new Error(`${response.status}`)
  return response.arrayBuffer()
}

export class Deck extends EventTarget {
  /** What was last asked for with `load`. */
  src: string | null = null
  paused = true
  ended = false
  rate = 1
  duration = 0
  #context: DeckContext
  #bytes: (url: string) => Promise<ArrayBuffer>
  #buffer: AudioBuffer | null = null
  #loading: Promise<boolean> | null = null
  #playing: { source: AudioBufferSourceNode; gain: GainNode; since: number; timer: ReturnType<typeof setInterval> } | null = null
  /** The place in the track while silent; while playing, the place it played from at `since`. */
  #at = 0

  constructor(context: DeckContext, bytes: (url: string) => Promise<ArrayBuffer> = fetchAudio) {
    super()
    this.#context = context
    this.#bytes = bytes
  }

  /** Whether the track is decoded and held. */
  get ready() {
    return this.#buffer !== null
  }

  get currentTime() {
    if (!this.#playing) return this.#at
    return Math.min(this.duration, this.#at + Math.max(0, this.#context.currentTime - this.#playing.since) * this.rate)
  }

  set currentTime(seconds: number) {
    const restart = this.#playing !== null
    this.#halt()
    this.#at = this.duration ? Math.min(this.duration, Math.max(0, seconds)) : Math.max(0, seconds)
    this.ended = false
    if (restart) this.#run(this.#context.currentTime)
    this.#emit('timeupdate')
  }

  /** Takes a track, silent and at its start. True once it is decoded; false when it can't be or was replaced. */
  load(url: string): Promise<boolean> {
    this.#halt()
    this.paused = true
    this.ended = false
    this.rate = 1
    this.#at = 0
    if (url === this.src && this.#loading) return this.#loading
    if (url === this.src && this.#buffer) return Promise.resolve(true)
    this.#buffer = null
    this.duration = 0
    this.src = url
    const loading: Promise<boolean> = this.#bytes(url)
      .then((data) => {
        // Decoding a track nobody wants any more costs time and memory.
        if (this.#loading !== loading) throw new Error('replaced')
        return this.#context.decodeAudioData(data)
      })
      .then(
        (buffer) => {
          if (this.#loading !== loading) return false
          this.#loading = null
          this.#buffer = buffer
          this.duration = buffer.duration
          this.#at = Math.min(this.#at, buffer.duration)
          if (!this.paused) {
            this.#run(this.#context.currentTime)
            this.#emit('playing')
          }
          return true
        },
        () => {
          if (this.#loading !== loading) return false
          this.#loading = null
          this.paused = true
          return false
        },
      )
    this.#loading = loading
    return loading
  }

  /** As an element does, it can be asked to play while the track still loads. */
  play() {
    void this.#context.resume()
    if (this.paused && (this.#buffer || this.#loading)) {
      this.paused = false
      this.#emit('play')
      if (this.#buffer) {
        this.#run(this.#context.currentTime)
        this.#emit('playing')
      }
    }
    return Promise.resolve()
  }

  pause() {
    if (this.paused) return
    this.#halt()
    this.paused = true
    this.#emit('pause')
  }

  /** Plays the decoded track from `at` at `rate`, starting at `when` on the context's clock. */
  start(when: number, at: number, rate: number) {
    if (!this.#buffer) return
    void this.#context.resume()
    this.#halt()
    this.paused = false
    this.ended = false
    this.rate = rate
    this.#at = at
    this.#run(when)
    this.#emit('play')
    this.#emit('playing')
  }

  /** Schedules the volume of one side of a blend; for a track that is playing or about to. */
  fade(when: number, seconds: number, side: 'in' | 'out') {
    const curve = Float32Array.from({ length: CURVE_POINTS }, (_, i) => gains(i / (CURVE_POINTS - 1))[side])
    this.#playing?.gain.gain.setValueCurveAtTime(curve, when, seconds)
  }

  /** Full volume, whatever was scheduled. A new node, so no half-run curve is left on it. */
  full() {
    if (!this.#playing) return
    this.#playing.source.disconnect()
    this.#playing.gain.disconnect()
    this.#playing.gain = this.#output(this.#playing.source)
  }

  /** Stops without an event and lets go of the audio. */
  release() {
    this.#halt()
    this.#buffer = null
    this.#loading = null
    this.src = null
    this.paused = true
    this.ended = false
    this.rate = 1
    this.duration = 0
    this.#at = 0
  }

  #emit(type: string) {
    this.dispatchEvent(new Event(type))
  }

  #output(source: AudioBufferSourceNode) {
    const gain = this.#context.createGain()
    source.connect(gain)
    gain.connect(this.#context.destination)
    return gain
  }

  /** A source plays once, so every start makes a new one. */
  #run(when: number) {
    const source = this.#context.createBufferSource()
    source.buffer = this.#buffer
    source.playbackRate.value = this.rate
    const gain = this.#output(source)
    source.onended = () => this.#finish()
    source.start(when, this.#at)
    this.#playing = { source, gain, since: when, timer: setInterval(() => this.#emit('timeupdate'), TIME_UPDATE_MS) }
  }

  #halt() {
    if (!this.#playing) return
    const { source, gain, timer } = this.#playing
    this.#at = this.currentTime
    this.#playing = null
    clearInterval(timer)
    // Stopping must not count as the track's end.
    source.onended = null
    source.stop()
    source.disconnect()
    gain.disconnect()
  }

  /** The track played to its end. */
  #finish() {
    this.#halt()
    this.#at = this.duration
    this.#buffer = null
    this.paused = true
    this.ended = true
    this.#emit('pause')
    this.#emit('ended')
  }
}
