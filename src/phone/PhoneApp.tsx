import { useEffect, useRef, useState, useSyncExternalStore, type FormEvent } from 'react'
import { RatingStars } from '../shared/RatingStars.tsx'
import { byName, LIBRARIES, moveRequirements, type LibraryId, type TrackInfo } from '../shared/tracks.ts'
import { AUDIO_LOST, createSession, moveHints, shownTrack, UNPLAYABLE, UNREACHABLE, type Session } from './session.ts'
import styles from './PhoneApp.module.css'

type State = ReturnType<Session['snapshot']>

function Pairing({ session, busy }: { session: Session; busy: boolean }) {
  const [code, setCode] = useState('')
  const pair = (event: FormEvent) => {
    event.preventDefault()
    void session.pair(code)
  }
  return (
    <form className={styles.pairing} onSubmit={pair}>
      <p>Add this page to the home screen first, then pair there.</p>
      <label>
        Code
        <input inputMode="numeric" autoComplete="one-time-code" maxLength={6} value={code} onChange={(event) => setCode(event.target.value)} />
      </label>
      <button type="submit" className="primary" disabled={busy || !code.trim()}>
        Pair
      </button>
    </form>
  )
}

/** One audio element for all tracks: iOS only lets an element the user has started play again by itself. */
function Player({ session, src, ready, reload }: { session: Session; src: string | null; ready: boolean; reload: number }) {
  const ref = useRef<HTMLAudioElement>(null)
  const started = useRef(false)

  useEffect(() => {
    const audio = ref.current!
    if (!src) {
      audio.removeAttribute('src')
      audio.load()
    } else if (audio.getAttribute('src') !== src) {
      audio.src = src
      // Refused by the browser: the play button is there.
      if (started.current) void audio.play().catch(() => undefined)
    }
  }, [src])

  useEffect(() => {
    if (!ready) ref.current!.pause()
  }, [ready])

  // The session alone says when to load again, so nothing is loaded twice.
  useEffect(() => {
    if (reload) ref.current!.load()
  }, [reload])

  return (
    <audio
      ref={ref}
      className={styles.audio}
      controls
      preload="metadata"
      hidden={!ready || !src}
      onPlay={() => {
        started.current = true
      }}
      onTimeUpdate={() => {
        const audio = ref.current!
        if (!audio.paused && !audio.seeking) session.audioPlayed(audio.currentTime)
      }}
      onLoadedMetadata={() => {
        const from = session.audioLoaded()
        if (!from) return
        const audio = ref.current!
        audio.currentTime = from.at
        if (from.playing) void audio.play().catch(() => undefined)
      }}
      onError={() => {
        const audio = ref.current!
        if (!audio.getAttribute('src')) return
        const network = audio.error?.code === MediaError.MEDIA_ERR_NETWORK
        void session.audioFailed({ network, at: audio.currentTime, playing: !audio.paused })
      }}
    />
  )
}

function Sorting({ session, state, track }: { session: Session; state: State; track: TrackInfo }) {
  const { hasYears } = LIBRARIES[state.library]
  const typed = session.typedYear()
  const { tagYear } = moveRequirements(track, typed, hasYears)
  const hints = moveHints(track, typed, hasYears)
  return (
    <>
      <div className={styles.fields}>
        <div className={styles.rating}>
          <RatingStars rating={track.rating} disabled={state.busy || track.extension !== 'mp3'} onRate={(stars) => void session.rate(stars)} />
        </div>
        {hasYears && (
          <label className={styles.year}>
            Year
            <input inputMode="numeric" maxLength={4} value={typed ?? tagYear ?? ''} onChange={(event) => session.typeYear(event.target.value)} />
          </label>
        )}
      </div>
      {hints.map((hint) => (
        <p key={hint} className={styles.hint}>
          {hint}
        </p>
      ))}
      <div className={styles.genres} role="group" aria-label="Move to genre">
        {[...(state.list?.genres ?? [])].sort(byName).map((genre) => (
          <button key={genre} type="button" disabled={state.busy || hints.length > 0} onClick={() => void session.move(genre)}>
            {genre}
          </button>
        ))}
      </div>
    </>
  )
}

/** What the page has to say, read out when it changes. */
function statusText({ view, list, problem, message, audioProblem }: State) {
  if (view === 'loading') return ['Loading…']
  if (view === 'unreachable') return [UNREACHABLE]
  if (view === 'unavailable') return [problem]
  return [list && !list.tracks.length ? 'Nothing to sort.' : '', audioProblem === 'unplayable' ? UNPLAYABLE : '', audioProblem === 'lost' ? AUDIO_LOST : '', message]
}

function Status({ session, state }: { session: Session; state: State }) {
  return (
    <div className={styles.status}>
      <div role="status">
        {statusText(state).map((text) => text && <p key={text}>{text}</p>)}
        {state.view === 'ready' && state.conflict && <p>{state.conflict.message}</p>}
      </div>
      {state.view === 'ready' && state.conflict && (
        <div className={styles.row}>
          <button type="button" disabled={state.busy} onClick={() => void session.keepBoth()}>
            Keep both
          </button>
          <button type="button" disabled={state.busy} onClick={session.cancel}>
            Cancel
          </button>
        </div>
      )}
      {state.audioProblem === 'lost' && (
        <button type="button" onClick={session.retryAudio}>
          Reload audio
        </button>
      )}
      {state.view === 'unreachable' && (
        <button type="button" className="primary" onClick={() => void session.retry()}>
          Try again
        </button>
      )}
    </div>
  )
}

function Bar({ session, state, track }: { session: Session; state: State; track: TrackInfo | undefined }) {
  const tracks = state.list?.tracks ?? []
  const at = tracks.findIndex((other) => other.path === state.shown)
  return (
    <nav className={styles.bar}>
      <button type="button" disabled={state.busy || at <= 0} onClick={() => session.step(-1)}>
        Previous
      </button>
      <button type="button" className="danger" disabled={state.busy || !track} onClick={() => void session.trash()}>
        Trash
      </button>
      <button type="button" disabled={state.busy || !state.list?.can_undo} onClick={() => void session.undo()}>
        Undo
      </button>
      <button type="button" disabled={state.busy || at < 0 || at >= tracks.length - 1} onClick={() => session.step(1)}>
        Next
      </button>
    </nav>
  )
}

function Header({ session, state }: { session: Session; state: State }) {
  return (
    <header className={styles.header}>
      <div className={styles.row} role="group" aria-label="Library">
        {(Object.keys(LIBRARIES) as LibraryId[]).map((library) => (
          <button
            key={library}
            type="button"
            className={library === state.library ? 'primary' : undefined}
            aria-pressed={library === state.library}
            disabled={state.busy}
            onClick={() => void session.select(library)}
          >
            {LIBRARIES[library].label}
          </button>
        ))}
      </div>
      {!!state.list?.tracks.length && <span>{state.list.tracks.length} to sort</span>}
    </header>
  )
}

export default function PhoneApp() {
  const [session] = useState(() => createSession((url, init) => fetch(url, init)))
  const state = useSyncExternalStore(session.subscribe, session.snapshot)

  useEffect(() => {
    const read = () => {
      if (document.visibilityState === 'visible') void session.reload()
    }
    read()
    document.addEventListener('visibilitychange', read)
    window.addEventListener('pageshow', read)
    return () => {
      document.removeEventListener('visibilitychange', read)
      window.removeEventListener('pageshow', read)
    }
  }, [session])

  const ready = state.view === 'ready'
  const track = shownTrack(state)
  const sorting = state.view !== 'unpaired' && state.view !== 'unreachable'
  const src = track ? `/api/${state.library}/audio?path=${encodeURIComponent(track.path)}` : null

  return (
    <main className={styles.page}>
      {sorting && <Header session={session} state={state} />}
      {ready && track && (
        <div className={styles.track}>
          <h1>{track.title || track.file_name}</h1>
          <p>{track.artist}</p>
          <p className={styles.file}>{track.file_name}</p>
        </div>
      )}
      <Player session={session} src={src} ready={ready} reload={state.reload} />
      {ready && track && <Sorting session={session} state={state} track={track} />}
      <Status session={session} state={state} />
      {state.view === 'unpaired' && <Pairing session={session} busy={state.busy} />}
      {sorting && <Bar session={session} state={state} track={ready ? track : undefined} />}
    </main>
  )
}
