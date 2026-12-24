import { useEffect, useMemo } from 'react'
import { ActionLog } from './ActionLog'
import { Deck } from './Deck'
import { GenrePads } from './GenrePads'
import { createGenre, deleteIncomingTrack, moveIncomingTrack, rateIncomingTrack, undoLast } from '../../library/libraryActions'
import type { LibraryContext } from '../../library/libraryContext'
import { MoveYear } from './MoveYear'
import { RatingStars } from '../../shared/RatingStars'
import { TrackList, type TrackListState } from './TrackList'
import { TrackMeta } from './TrackMeta'
import { byName, LIBRARIES, moveRequirements, SLOT_COUNT, type ActionEntry, type TrackInfo } from '../../shared/tracks'
import { useMoveYear } from './useMoveYear'
import type { Player } from './usePlayer'
import sort from './sort.module.css'
import styles from './SortPage.module.css'

/** Runs the function named after the pressed key, or the digit handler for 1–9. */
function useSortHotkeys(enabled: boolean, keys: Record<string, () => void>, onDigit: (digit: number) => void) {
  // No dependency list: the handler always acts on the latest render.
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      const tag = (event.target as HTMLElement)?.tagName
      if (!enabled || tag === 'INPUT' || tag === 'TEXTAREA') return
      const digit = !event.metaKey && !event.ctrlKey && /^[1-9]$/.test(event.key) ? Number(event.key) : 0
      const run = digit ? () => onDigit(digit) : keys[event.key.toLowerCase()]
      if (!run) return
      event.preventDefault()
      run()
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  })
}

type Props = {
  ctx: LibraryContext
  /** The page stays mounted behind the other screens, so the player and its state survive. */
  shown: boolean
  list: TrackListState
  selectedTrack: TrackInfo | undefined
  player: Player
  actionLog: ActionEntry[]
}

/** Incoming tracks: listen, rate, and move them into a genre. */
export function SortPage({ ctx, shown, list, selectedTrack, player, actionLog }: Props) {
  const { data, setStatus } = ctx
  const { genres, selectedIndex, setSelectedIndex } = data
  const { hasYears } = LIBRARIES[ctx.libraryId]
  const year = useMoveYear(ctx, selectedTrack)
  const { tagYear, moveYear, needsYear, needsRating } = moveRequirements(selectedTrack, year.manualYear, hasYears)
  const slots = useMemo(() => [...genres].sort(byName).slice(0, SLOT_COUNT), [genres])
  const recentActionByTrack = useMemo(() => {
    const byPath = new Map<string, ActionEntry>()
    for (const entry of actionLog) {
      if (entry.trackPath && !byPath.has(entry.trackPath)) byPath.set(entry.trackPath, entry)
    }
    return byPath
  }, [actionLog])

  const selectNext = () => setSelectedIndex((idx) => Math.min(idx + 1, Math.max(list.tracks.length - 1, 0)))
  const selectPrevious = () => setSelectedIndex((idx) => Math.max(idx - 1, 0))

  const moveSelected = async (genre: string | undefined) => {
    if (!selectedTrack || !genre) return
    if (needsYear) setStatus('A four-digit move year is required to move this track.')
    else if (needsRating) setStatus('Rate the track before moving it.')
    else await moveIncomingTrack(ctx, selectedTrack, genre.trim(), (hasYears && moveYear) || '')
  }

  const deleteSelected = async () => {
    if (!selectedTrack) return
    player.unload()
    await deleteIncomingTrack(ctx, selectedTrack)
  }

  const deleteKey = () => void deleteSelected()
  useSortHotkeys(
    ctx.page === 'sort' && !!ctx.root,
    {
      ' ': player.toggle,
      arrowleft: () => player.skip(-10),
      arrowright: () => player.skip(10),
      n: selectNext,
      p: selectPrevious,
      enter: () => void moveSelected(slots[0]),
      delete: deleteKey,
      backspace: deleteKey,
    },
    (digit) => void moveSelected(slots[digit - 1]),
  )

  return (
    <section className={styles.grid} hidden={!shown}>
      <TrackList {...list} selectedIndex={selectedIndex} setSelectedIndex={setSelectedIndex} recentActionByTrack={recentActionByTrack} />

      <section className={styles.playerPanel}>
        <Deck
          track={selectedTrack}
          badge={selectedTrack && recentActionByTrack.get(selectedTrack.path)}
          hasYears={hasYears}
          moveYear={moveYear}
          player={player}
          onPrevious={selectPrevious}
          onNext={selectNext}
        />

        {selectedTrack && (
          <div className={styles.tagStrip}>
            <div className={sort.tagField}>
              <span className={sort.sectionLabel}>Rating</span>
              <RatingStars
                rating={selectedTrack.rating}
                disabled={selectedTrack.extension !== 'mp3'}
                onRate={(stars) => void rateIncomingTrack(ctx, selectedTrack.path, stars)}
              />
            </div>
            {hasYears && (
              <MoveYear
                tagYear={tagYear}
                manualYear={year.manualYear}
                setManualYear={year.setManualYear}
                isLookingUp={year.isLookingUp}
                onLookUp={() => void year.lookUp()}
              />
            )}
          </div>
        )}
        {year.releaseMatches.length > 0 && (
          <div className={styles.releaseMatches}>
            {year.releaseMatches.map((match) => (
              <button
                key={`${match.year}-${match.artist}-${match.title}`}
                type="button"
                onClick={() => year.setManualYear(match.year)}
              >
                <strong>{match.year}</strong> {match.artist || 'Unknown artist'} — {match.title}{' '}
                {match.score && `(${match.score}%)`}
              </button>
            ))}
          </div>
        )}

        {selectedTrack && (needsYear || needsRating) && (
          <p className={styles.warning} role="alert">
            {needsYear && needsRating
              ? 'Set a move year and rate the track above to enable genre selection.'
              : needsYear
                ? 'Set a move year above to enable genre selection.'
                : 'Rate the track above to enable genre selection.'}
          </p>
        )}

        <GenrePads
          genres={slots}
          ready={!!selectedTrack && !needsYear && !needsRating}
          hasYears={hasYears}
          moveYear={moveYear}
          onMove={(genre) => void moveSelected(genre)}
          onCreate={(name) => createGenre(ctx, name)}
        />

        <div className={sort.section}>
          <h3 className={sort.sectionLabel}>Actions</h3>
          <div className={styles.actions}>
            <button type="button" onClick={() => void undoLast(ctx)} disabled={ctx.undoStack.length === 0}>
              <svg viewBox="0 0 16 16" aria-hidden="true">
                <path d="M6 3 2.5 6.5 6 10M3 6.5h6.5a4 4 0 0 1 0 8H7" />
              </svg>
              Undo <kbd>⌘Z</kbd>
            </button>
            <button
              type="button"
              className="danger"
              onClick={() => void deleteSelected()}
              disabled={!selectedTrack}
              title="Moves the file to _BACKUP_ORGANIZE/_TRASH"
            >
              <svg viewBox="0 0 16 16" aria-hidden="true">
                <path d="M2.5 4h11M6 4V2.5h4V4M4 4l.7 9.5h6.6L12 4M6.8 6.5v4.5M9.2 6.5v4.5" />
              </svg>
              Delete <kbd>Del</kbd>
            </button>
          </div>
        </div>

        <ActionLog actionLog={actionLog} />
      </section>

      <TrackMeta track={selectedTrack} />
    </section>
  )
}
