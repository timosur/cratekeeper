import { useRef, useState, type CSSProperties } from 'react'
import { onMac } from '../../shared/backend'
import { keepKeyOnButton } from '../../shared/keys'
import { SLOT_COUNT } from '../../shared/tracks'
import sort from './sort.module.css'
import styles from './GenrePads.module.css'

// rekordbox hot-cue colours (pink, red, orange, yellow, green, aqua, blue, purple) plus white.
const CUE_COLORS = ['#f870b6', '#ff4d5e', '#ff9a3c', '#f4d23c', '#45d483', '#2fd2d6', '#2f9bff', '#9a6bff', '#d9dde3']

type Props = {
  genres: string[]
  /** Which page of genres is shown, from 0; the phone always has one page. */
  page: number
  pages: number
  onPage: (page: number) => void
  /** A track is selected and has all it needs to move. */
  ready: boolean
  hasYears: boolean
  moveYear: string | undefined
  /** An action is running. */
  locked: boolean
  onMove: (genre: string) => void
  /** Resolves to true once the genre exists. */
  onCreate: (name: string) => Promise<boolean>
}

function Pager({ page, pages, onPage }: Pick<Props, 'page' | 'pages' | 'onPage'>) {
  return (
    <nav className="pager" aria-label="Genre pages" onKeyDown={(event) => keepKeyOnButton(event.nativeEvent)}>
      <button type="button" aria-label="Previous genres" onClick={() => onPage(page - 1)}>
        ◀
      </button>
      <span aria-live="polite">
        Page {page + 1} of {pages}
      </span>
      <button type="button" aria-label="Next genres" onClick={() => onPage(page + 1)}>
        ▶
      </button>
    </nav>
  )
}

/** Sort screen: the genres on pads 1–9, or all of them on the phone, and the field that adds one. */
export function GenrePads({ genres: slots, page, pages, onPage, ready, hasYears, moveYear, locked, onMove, onCreate }: Props) {
  const [newGenreName, setNewGenreName] = useState('')
  // The phone shows the field once asked for.
  const [adding, setAdding] = useState(false)
  const toggleRef = useRef<HTMLButtonElement>(null)
  const create = async () => {
    if (!(await onCreate(newGenreName))) return
    setNewGenreName('')
    setAdding(false)
    toggleRef.current?.focus()
  }
  return (
    <div className={sort.section}>
      <div className={styles.head}>
        <h3 className={sort.sectionLabel}>Genre</h3>
        {pages > 1 && <Pager page={page} pages={pages} onPage={onPage} />}
      </div>
      <div className={styles.grid}>
        {/* The window always shows nine pads, a phone one for each genre. */}
        {Array.from({ length: onMac ? SLOT_COUNT : slots.length }, (_, idx) => slots[idx] ?? '').map((slot, idx) => (
          <button
            key={`slot-${idx}`}
            type="button"
            className={styles.pad}
            style={{ '--cue': CUE_COLORS[idx % CUE_COLORS.length] } as CSSProperties}
            onClick={() => onMove(slot)}
            disabled={!slot || !ready}
          >
            {onMac && <span className={styles.key}>{idx + 1}</span>}
            <span className={styles.name}>{slot || 'Empty'}</span>
          </button>
        ))}
      </div>
      {ready && onMac && (
        <p className={styles.hint}>
          Moves to <strong>{hasYears ? `Genre/${moveYear}` : 'the genre folder'}</strong>. <kbd>Enter</kbd> uses pad 1.
        </p>
      )}
      {!onMac && (
        <button ref={toggleRef} type="button" aria-expanded={adding} onClick={() => setAdding(!adding)}>
          Create genre
        </button>
      )}
      {(onMac || adding) && (
        <div className={styles.newGenre}>
          <input
            aria-label="New genre"
            value={newGenreName}
            onChange={(event) => setNewGenreName(event.target.value)}
            placeholder="New genre name"
          />
          <button type="button" onClick={() => void create()} disabled={!newGenreName.trim() || locked}>
            Create
          </button>
        </div>
      )}
    </div>
  )
}
