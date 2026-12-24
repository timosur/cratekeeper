import { useState, type CSSProperties } from 'react'
import { SLOT_COUNT } from '../../shared/tracks'
import sort from './sort.module.css'
import styles from './GenrePads.module.css'

// rekordbox hot-cue colours (pink, red, orange, yellow, green, aqua, blue, purple) plus white.
const CUE_COLORS = ['#f870b6', '#ff4d5e', '#ff9a3c', '#f4d23c', '#45d483', '#2fd2d6', '#2f9bff', '#9a6bff', '#d9dde3']

type Props = {
  genres: string[]
  /** A track is selected and has all it needs to move. */
  ready: boolean
  hasYears: boolean
  moveYear: string | undefined
  onMove: (genre: string) => void
  /** Resolves to true once the genre exists. */
  onCreate: (name: string) => Promise<boolean>
}

/** Sort screen: the genres on pads 1–9, and the field that adds one. */
export function GenrePads({ genres: slots, ready, hasYears, moveYear, onMove, onCreate }: Props) {
  const [newGenreName, setNewGenreName] = useState('')
  const create = async () => {
    if (await onCreate(newGenreName)) setNewGenreName('')
  }
  return (
    <div className={sort.section}>
      <h3 className={sort.sectionLabel}>Genre</h3>
      <div className={styles.grid}>
        {Array.from({ length: SLOT_COUNT }, (_, idx) => slots[idx] ?? '').map((slot, idx) => (
          <button
            key={`slot-${idx}`}
            type="button"
            className={styles.pad}
            style={{ '--cue': CUE_COLORS[idx] } as CSSProperties}
            onClick={() => onMove(slot)}
            disabled={!slot || !ready}
          >
            <span className={styles.key}>{idx + 1}</span>
            <span className={styles.name}>{slot || 'Empty'}</span>
          </button>
        ))}
      </div>
      {ready && (
        <p className={styles.hint}>
          Moves to <strong>{hasYears ? `Genre/${moveYear}` : 'the genre folder'}</strong>. <kbd>Enter</kbd> uses pad 1.
        </p>
      )}
      <div className={styles.newGenre}>
        <input
          aria-label="New genre"
          value={newGenreName}
          onChange={(event) => setNewGenreName(event.target.value)}
          placeholder="New genre name"
        />
        <button type="button" onClick={() => void create()} disabled={!newGenreName.trim()}>
          Create
        </button>
      </div>
    </div>
  )
}
