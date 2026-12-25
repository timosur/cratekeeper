// What the phone does when its player gives up. No React, so it can be tested on its own.

export const UNPLAYABLE = "This file can't be played on the phone."
export const AUDIO_LOST = 'The audio stopped loading.'

/** Where the audio was, and whether it played. */
type Place = { at: number; playing: boolean }
export type AudioFailure = Place & { network: boolean }
/** 'lost' offers to reload, 'unplayable' blames the format. */
export type AudioProblem = 'lost' | 'unplayable' | null

type Options = {
  /** Resolves once the Mac answers for the track's library; rejects if it refuses. */
  reachable: () => Promise<unknown>
  load: () => void
  show: (problem: AudioProblem) => void
}

const unknown = () => ({
  /** It loaded once, or the connection is what failed: the format is not at fault. */
  works: false,
  /** Where to go on at the next successful load, after a failure. */
  place: null as Place | null,
  /** Where the reload done without asking started; null while one may still be done. */
  since: null as number | null,
})

export function createAudioRecovery({ reachable, load, show }: Options) {
  let audio = unknown()
  return {
    /** Another track. */
    reset: () => {
      audio = unknown()
      show(null)
    },
    /** A connection that was down for a moment looks like a bad format, so one reload is tried first. */
    failed: async ({ network, at, playing }: AudioFailure) => {
      const failed = audio
      failed.works ||= network
      // A load that failed reports the start, so the first place counts.
      failed.place ??= { at, playing }
      try {
        await reachable()
      } catch {
        return
      }
      if (failed !== audio || !failed.place) return
      if (failed.since === null) {
        failed.since = failed.place.at
        load()
      } else show(failed.works ? 'lost' : 'unplayable')
    },
    retry: () => {
      show(null)
      load()
    },
    /** The audio is there; where to put it, if it had failed. */
    loaded: () => {
      const from = audio.place
      audio.works = true
      audio.place = null
      show(null)
      return from
    },
    /** Playing well away from the last reload: the next failure is a new one. */
    played: (at: number) => {
      if (!audio.place && audio.since !== null && Math.abs(at - audio.since) > 5) audio.since = null
    },
  }
}
