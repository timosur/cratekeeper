import type { RefObject } from 'react'
import { onMac } from '../../shared/backend'
import { formatDuration, sortHeading, type ActionEntry, type TrackInfo } from '../../shared/tracks'
import { AUDIO_LOST, UNPLAYABLE } from './audioRecovery'
import type { Player } from './usePlayer'
import sort from './sort.module.css'
import styles from './Deck.module.css'

type Props = {
  track: TrackInfo | undefined
  /** The last thing that happened to this track. */
  badge: ActionEntry | undefined
  hasYears: boolean
  moveYear: string | undefined
  player: Player
  onPrevious: () => void
  onNext: () => void
  headingRef: RefObject<HTMLHeadingElement | null>
  /** The phone has read the library. */
  read: boolean
  /** The genres take more than one page. */
  paged: boolean
}

function Readout({ track, hasYears, moveYear }: Pick<Props, 'track' | 'hasYears' | 'moveYear'>) {
  return (
    <dl className={hasYears ? styles.readout : `${styles.readout} ${styles.noYear}`}>
      <div>
        <dt>BPM</dt>
        <dd className={track?.bpm ? undefined : styles.empty}>{track?.bpm || '---'}</dd>
      </div>
      <div>
        <dt>Key</dt>
        <dd className={track?.musical_key ? undefined : styles.empty}>{track?.musical_key || '--'}</dd>
      </div>
      <div>
        <dt>Time</dt>
        <dd className={track?.duration_seconds ? undefined : styles.empty}>{formatDuration(track?.duration_seconds)}</dd>
      </div>
      {hasYears && (
        <div>
          <dt>Year</dt>
          <dd className={moveYear ? styles.accent : styles.empty}>{moveYear || '----'}</dd>
        </div>
      )}
      <div>
        <dt>Tag genre</dt>
        <dd className={track?.genre ? undefined : styles.empty}>{track?.genre || '--'}</dd>
      </div>
    </dl>
  )
}

/** Only the phone's player sets a problem. */
function AudioProblem({ player }: { player: Player }) {
  return (
    <div className={styles.problem} role="status">
      {player.problem === 'unplayable' && <span>{UNPLAYABLE}</span>}
      {player.problem === 'lost' && (
        <>
          <span>{AUDIO_LOST}</span>
          <button type="button" onClick={player.reloadAudio}>
            Reload audio
          </button>
        </>
      )}
    </div>
  )
}

function Head({ track, badge, headingRef, read }: Pick<Props, 'track' | 'badge' | 'headingRef' | 'read'>) {
  return (
    <div className={styles.head}>
      <div>
        <h2 ref={headingRef} tabIndex={onMac ? undefined : -1}>
          {sortHeading(track, onMac, read)}
        </h2>
        {track ? <p>{track.artist || 'Unknown artist'}</p> : onMac && <p>Drop tracks into the incoming folder and rescan</p>}
        {!onMac && track && <p className={styles.fileName}>{track.file_name}</p>}
      </div>
      {badge && <span className={sort.actionBadge}>{badge.label}</span>}
    </div>
  )
}

function Hotkeys({ paged }: Pick<Props, 'paged'>) {
  return (
    <div className={styles.hotkeys}>
      <span><kbd>Space</kbd> play</span>
      <span><kbd>←</kbd><kbd>→</kbd> seek</span>
      <span><kbd>N</kbd><kbd>P</kbd> next/prev</span>
      <span><kbd>1</kbd>–<kbd>9</kbd> move</span>
      {paged && <span><kbd>G</kbd> genres</span>}
      <span><kbd>Del</kbd> delete</span>
      <span><kbd>⌘Z</kbd> undo</span>
    </div>
  )
}

/** Sort screen: the selected track with its waveform and transport. */
export function Deck({ track, badge, hasYears, moveYear, player, onPrevious, onNext, headingRef, read, paged }: Props) {
  return (
    <>
      <Head track={track} badge={badge} headingRef={headingRef} read={read} />
      {/* The phone shows these under Info. */}
      {onMac && <Readout track={track} hasYears={hasYears} moveYear={moveYear} />}
      <div className="wave">
        <canvas ref={player.bandsCanvasRef} className="wave-bands" />
        <div ref={player.playedRef} className="wave-played" />
        <div ref={player.waveRef} className="wave-player" />
      </div>
      <div className={styles.transport}>
        <button
          type="button"
          className={`primary ${styles.play}`}
          onClick={player.toggle}
          disabled={!track || !player.audioReady}
        >
          {player.isPlaying ? '❚❚ Pause' : '▶ Play'}
        </button>
        {/* The phone has these at the bottom, in reach of the thumb. */}
        {onMac && (
          <>
            <button type="button" aria-label="Previous track" onClick={onPrevious}>
              ◀◀
            </button>
            <button type="button" aria-label="Next track" onClick={onNext}>
              ▶▶
            </button>
          </>
        )}
        {onMac && <Hotkeys paged={paged} />}
      </div>
      {!onMac && <AudioProblem player={player} />}
    </>
  )
}
