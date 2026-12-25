import { useRef, useState } from 'react'
import { call, onEvent, pickFolder } from '../../shared/backend.ts'
import type { LibraryId } from '../../shared/tracks.ts'
import type { SetStatus } from '../../shared/TrackRow'
import { checkCard, fits, genrePicked, genreOptions, loadChoices, notEnoughText, saveChoices, summaryText, syncCard, toggleGenre, toggleYear, yearPicked, type CardChoices, type CardPlan } from './cardPlan.ts'
import styles from './library.module.css'

type Props = { library: LibraryId; root: string; hasYears: boolean; entries: { genre: string; year: string }[]; playlists: string[]; setStatus: SetStatus }

const toggled = (list: string[], name: string) => (list.includes(name) ? list.filter((item) => item !== name) : [...list, name])

/** "Sync to SD card…": pick the folder, genres and playlists, check, then sync. Rendered on the Mac only. */
export function CardSync({ library, root, hasYears, entries, playlists, setStatus }: Props) {
  const [open, setOpen] = useState(false)
  const [choices, setChoices] = useState<CardChoices>(() => loadChoices(localStorage, library))
  const [plan, setPlan] = useState<CardPlan | null>(null)
  const [message, setMessage] = useState('')
  const [busy, setBusy] = useState('')
  const running = useRef(false)

  const request = { ...choices, library, root }
  const change = (next: CardChoices) => {
    saveChoices(localStorage, library, next)
    setChoices(next)
    setPlan(null)
    setMessage('')
  }

  const check = async (use = request) => {
    setBusy('Checking the card…')
    setPlan(null)
    setMessage('')
    const checked = await checkCard(call, use)
    setBusy('')
    if ('plan' in checked) setPlan(checked.plan)
    else setMessage(checked.error)
  }

  const pick = async () => {
    const dir = await pickFolder('Choose a folder on the SD card', choices.card || undefined)
    if (dir) change({ ...choices, card: dir })
  }

  const sync = async () => {
    if (!plan || running.current) return
    running.current = true
    setBusy('Syncing…')
    setMessage('')
    const stop = await onEvent<string>('card-progress', (step) => setStatus(`SD card: ${step}`))
    const text = await syncCard(call, request, plan.copy.length)
    stop()
    running.current = false
    setBusy('')
    setPlan(null)
    setMessage(text)
    setStatus(text)
  }

  // A remembered card that is gone is said as soon as the dialog opens.
  const show = () => {
    setOpen(true)
    if (choices.card) void check()
  }

  if (!open) {
    return (
      <button type="button" className="ghost" onClick={show}>
        Sync to SD card…
      </button>
    )
  }
  return (
    <div className={`card ${styles.cardSync}`} role="group" aria-label="Sync to SD card">
      <header>
        <strong>Sync to SD card</strong>
        <button type="button" className="ghost" onClick={() => setOpen(false)} disabled={!!busy}>
          Close
        </button>
      </header>
      <div className={styles.cardFolder}>
        <code>{choices.card || 'No folder picked'}</code>
        <button type="button" className="ghost" onClick={() => void pick()} disabled={!!busy}>
          Pick folder…
        </button>
      </div>
      <ul className={styles.cardList}>
        {genreOptions(entries, hasYears).map(({ genre, years }) => (
          <li key={genre}>
            <label>
              <input type="checkbox" checked={genrePicked(choices.genres, genre)} onChange={() => change({ ...choices, genres: toggleGenre(choices.genres, genre) })} />
              <span>{genre}</span>
            </label>
            {years.length > 0 && (
              <div className={styles.cardYears}>
                {years.map((year) => (
                  <label key={year}>
                    <input type="checkbox" checked={yearPicked(choices.genres, genre, year)} onChange={() => change({ ...choices, genres: toggleYear(choices.genres, genre, year, years) })} />
                    <span>{year}</span>
                  </label>
                ))}
              </div>
            )}
          </li>
        ))}
      </ul>
      {playlists.length > 0 && (
        <ul className={styles.cardList} aria-label="Playlists">
          {playlists.map((name) => (
            <li key={name}>
              <label>
                <input type="checkbox" checked={choices.playlists.includes(name)} onChange={() => change({ ...choices, playlists: toggled(choices.playlists, name) })} />
                <span>{name}</span>
              </label>
            </li>
          ))}
        </ul>
      )}
      <div className={styles.cardActions}>
        <button type="button" disabled={!choices.card || !!busy} onClick={() => void check()}>
          Check
        </button>
        <button type="button" disabled={!plan || !fits(plan) || !!busy} onClick={() => void sync()}>
          Sync
        </button>
      </div>
      {busy && <p>{busy}</p>}
      {plan && <p>{summaryText(plan)}</p>}
      {plan && !fits(plan) && <p role="alert">{notEnoughText(plan)}</p>}
      {message && <p role="alert">{message}</p>}
    </div>
  )
}
