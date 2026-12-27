import { useEffect, useMemo, useRef, useState } from 'react'
import { onMac } from '../../shared/backend'
import { currentConflict } from '../../library/conflict'
import { ActionLog } from './ActionLog'
import { Actions } from './Actions'
import { Deck } from './Deck'
import { GenrePads } from './GenrePads'
import { createGenre, moveIncomingTrack, moveToOtherLibrary, rateIncomingTrack, refusedWhileMoving, trashFromSort } from '../../library/libraryActions'
import type { LibraryContext } from '../../library/libraryContext'
import { MoveYear } from './MoveYear'
import { oneAtATime } from './oneAtATime'
import { PhoneListBar, ThumbBar } from './PhoneSort'
import { RatingStars } from '../../shared/RatingStars'
import { TrackList, type TrackListState } from './TrackList'
import { TrackMeta } from './TrackMeta'
import { byName, genrePage, LIBRARIES, moveHints, moveRequirements, type ActionEntry, type TrackInfo } from '../../shared/tracks'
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
      if (!enabled || currentConflict() || tag === 'INPUT' || tag === 'TEXTAREA') return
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

/** Why the genres are disabled. */
function MoveWarning({ track, manualYear, hasYears }: { track: TrackInfo | undefined; manualYear: string | undefined; hasYears: boolean }) {
  const { needsYear, needsRating } = moveRequirements(track, manualYear, hasYears)
  if (!track || !(needsYear || needsRating)) return null
  const onWindow =
    needsYear && needsRating
      ? 'Set a move year and rate the track above to enable genre selection.'
      : needsYear
        ? 'Set a move year above to enable genre selection.'
        : 'Rate the track above to enable genre selection.'
  return (
    <p className={styles.warning} role="alert">
      {onMac ? onWindow : moveHints(track, manualYear, hasYears).join(' ')}
    </p>
  )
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

/**
 * The phone's actions that take the track off the list: its buttons are locked while one runs, and the
 * next title is focused afterwards, for a screen reader.
 */
function useLeaving() {
  const [busy, setBusy] = useState(false)
  const [run] = useState(() => oneAtATime(setBusy))
  const headingRef = useRef<HTMLHeadingElement>(null)
  const leaving = async (action: () => Promise<unknown>) => {
    if (onMac) await action()
    else if (await run(action)) headingRef.current?.focus()
  }
  return { busy, headingRef, leaving }
}

/** The genres by name, on the Mac the page of them the pads and keys act on; the phone lists them all. */
function useGenrePages(genres: string[]) {
  const sorted = useMemo(() => [...genres].sort(byName), [genres])
  const [wanted, setPage] = useState(0)
  const { slots, page, pages } = onMac ? genrePage(sorted, wanted) : { slots: sorted, page: 0, pages: 1 }
  // The state follows the page shown, so that a list that grows again keeps it.
  if (onMac && page !== wanted) setPage(page)
  return { genres: slots, page, pages, onPage: setPage }
}

/** Incoming tracks: listen, rate, and move them into a genre. */
export function SortPage({ ctx, shown, list, selectedTrack, player, actionLog }: Props) {
  const { data, setStatus } = ctx
  const { genres, selectedIndex, setSelectedIndex } = data
  const { hasYears, other } = LIBRARIES[ctx.libraryId]
  const year = useMoveYear(ctx, selectedTrack)
  const { busy, headingRef, leaving } = useLeaving()
  const { tagYear, moveYear, needsYear, needsRating } = moveRequirements(selectedTrack, year.manualYear, hasYears)
  const pads = useGenrePages(genres)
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
    if (!selectedTrack || !genre || refusedWhileMoving(ctx, selectedTrack.path)) return
    if (needsYear) setStatus('A four-digit move year is required to move this track.')
    else if (needsRating) setStatus('Rate the track before moving it.')
    else await leaving(() => moveIncomingTrack(ctx, selectedTrack, genre.trim(), (hasYears && moveYear) || ''))
  }

  const deleteSelected = async () => {
    if (!selectedTrack || refusedWhileMoving(ctx, selectedTrack.path)) return
    await leaving(() => trashFromSort(ctx, selectedTrack, player))
  }

  const moveSelectedAcross = async () => {
    // Checked first: a refused second move must leave playback alone.
    if (!selectedTrack || refusedWhileMoving(ctx)) return
    // After a refused or failed move the track stays selected and has to play.
    player.hold()
    await leaving(() => moveToOtherLibrary(ctx, selectedTrack))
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
      g: () => pads.onPage(pads.page + 1),
      enter: () => void moveSelected(pads.genres[0]),
      delete: deleteKey,
      backspace: deleteKey,
    },
    (digit) => void moveSelected(pads.genres[digit - 1]),
  )

  return (
    <section className={styles.grid} hidden={!shown}>
      {onMac && (
        <TrackList
          {...list}
          setSearch={(search) => {
            list.setSearch(search)
            setSelectedIndex(0)
          }}
          selectedIndex={selectedIndex}
          setSelectedIndex={setSelectedIndex}
          recentActionByTrack={recentActionByTrack}
        />
      )}

      <section className={styles.playerPanel}>
        {!onMac && (
          <PhoneListBar
            all={data.tracks}
            list={list}
            selectedTrack={selectedTrack}
            setSelectedIndex={setSelectedIndex}
            recentActionByTrack={recentActionByTrack}
            headingRef={headingRef}
          />
        )}
        <Deck
          track={selectedTrack}
          badge={selectedTrack && recentActionByTrack.get(selectedTrack.path)}
          hasYears={hasYears}
          moveYear={moveYear}
          player={player}
          onPrevious={selectPrevious}
          onNext={selectNext}
          headingRef={headingRef}
          read={data.library !== null}
          paged={pads.pages > 1}
        />

        {selectedTrack && (
          <div className={styles.tagStrip}>
            <div className={sort.tagField}>
              <span className={sort.sectionLabel}>Rating</span>
              <RatingStars
                rating={selectedTrack.rating}
                disabled={selectedTrack.extension !== 'mp3' || busy}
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
                searchUrl={year.searchUrl}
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

        <MoveWarning track={selectedTrack} manualYear={year.manualYear} hasYears={hasYears} />

        <GenrePads
          {...pads}
          ready={!!selectedTrack && !needsYear && !needsRating && !busy}
          locked={busy}
          hasYears={hasYears}
          moveYear={moveYear}
          onMove={(genre) => void moveSelected(genre)}
          onCreate={(name) => createGenre(ctx, name)}
        />

        <Actions
          otherLabel={LIBRARIES[other].label}
          canUndo={ctx.canUndo}
          hasTrack={!!selectedTrack && !busy}
          onUndo={ctx.undo}
          onMoveAcross={() => void moveSelectedAcross()}
          onDelete={() => void deleteSelected()}
        />

        <ActionLog actionLog={actionLog} />
      </section>

      {onMac ? (
        <TrackMeta track={selectedTrack} />
      ) : (
        <ThumbBar hasTrack={!!selectedTrack} locked={busy} onPrevious={selectPrevious} onTrash={() => void deleteSelected()} onNext={selectNext} />
      )}
    </section>
  )
}
