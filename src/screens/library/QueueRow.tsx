import type { ReactNode } from 'react'
import styles from './library.module.css'

/** A Library row: no player of its own, its button starts or pauses the queue. */
export function QueueRow({ label, playing, onPlay, info, action }: { label: string; playing: boolean; onPlay: () => void; info?: ReactNode; action?: ReactNode }) {
  return (
    <li>
      <button type="button" className={`primary ${styles.queuePlay}`} aria-label={`${playing ? 'Pause' : 'Play'} ${label}`} onClick={onPlay}>
        {playing ? '❚❚' : '▶'}
      </button>
      {info}
      {action}
    </li>
  )
}
