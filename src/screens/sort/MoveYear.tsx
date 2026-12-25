import sort from './sort.module.css'
import styles from './MoveYear.module.css'

type Props = {
  tagYear: string | undefined
  manualYear: string | undefined
  setManualYear: (year: string | undefined) => void
  isLookingUp: boolean
  onLookUp: () => void
  /** The phone's search to tap, when MusicBrainz had nothing. */
  searchUrl: string
}

/** Sort screen: the year folder the track moves into. */
export function MoveYear({ tagYear, manualYear, setManualYear, isLookingUp, onLookUp, searchUrl }: Props) {
  return (
    <div className={sort.tagField}>
      <span className={sort.sectionLabel}>Move year</span>
      <div className={styles.controls}>
        <input
          aria-label="Move year"
          inputMode="numeric"
          maxLength={4}
          placeholder={tagYear ?? 'YYYY'}
          value={manualYear ?? ''}
          onChange={(event) => {
            const year = event.target.value
            if (/^\d{0,4}$/.test(year)) setManualYear(year || undefined)
          }}
        />
        <button
          type="button"
          onClick={onLookUp}
          disabled={isLookingUp}
          title="Searches MusicBrainz by the title and artist tags and lists first-release years. Missing tags or no match open a Google search."
        >
          {isLookingUp ? 'Finding…' : 'Find'}
        </button>
        <button type="button" onClick={() => setManualYear(String(new Date().getFullYear()))}>
          Current year
        </button>
        {tagYear && manualYear && (
          <button type="button" className="ghost" onClick={() => setManualYear(undefined)}>
            Reset
          </button>
        )}
        {searchUrl && (
          <a className={styles.search} href={searchUrl} target="_blank" rel="noopener noreferrer">
            Search Google
          </a>
        )}
      </div>
    </div>
  )
}
