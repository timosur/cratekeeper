import { useEffect, useMemo, useState, useSyncExternalStore } from 'react'
import { addSets, currentSetAdd, currentSetSave, deleteLibraryTrack, rateLibraryTrack, saveSet, subscribeSetAdd, subscribeSetSave } from '../../library/libraryActions'
import type { LibraryContext } from '../../library/libraryContext'
import { getPlayer } from '../../library/player'
import { current } from '../../library/queue'
import { relativePath } from '../../library/playlists'
import { onMac } from '../../shared/backend'
import type { LibraryId } from '../../shared/tracks'
import { libraryIndex } from '../music/match'
import { useLibraryKeys } from '../library/useLibraryKeys'
import { usePlaylists } from '../library/usePlaylists'
import { POSITIONS_KEY, readPositions, subscribePositions } from '../../library/sets'
import { playSet } from './positions'
import { SetRow, type SetRowActions } from './SetRow'
import { closedForm, earlierValues, emptyText, setCards, toFileNote, type SetEntry } from './setViews'
import styles from './sets.module.css'

/** The recorded sets of Electronic: the new files to file on top, then one card per year. */
export function SetsPage({ ctx, incomingName, onSwitch }: { ctx: LibraryContext; incomingName: string; onSwitch: (library: LibraryId) => void }) {
  const { libraryId, data } = ctx
  const { sets, setsError, genres } = data
  const [filter, setFilter] = useState('')
  const [editing, setEditing] = useState<string | null>(null)
  const saving = useSyncExternalStore(subscribeSetSave, currentSetSave)
  const adding = useSyncExternalStore(subscribeSetAdd, currentSetAdd)
  const player = getPlayer()
  const { queue, playing } = useSyncExternalStore(player.subscribe, player.getState)
  useSyncExternalStore(subscribePositions, () => localStorage.getItem(POSITIONS_KEY))
  const positions = readPositions(localStorage)
  useLibraryKeys()
  // Sorted tracks only: an incoming one is not in the library yet.
  const find = useMemo(() => data.library && libraryIndex(data.library, [], incomingName), [data.library, incomingName])
  const lists = usePlaylists(onMac && libraryId === 'electronic' ? ctx.root : '', ctx.setStatus)

  useEffect(() => {
    if (editing === null) return
    const cancel = (event: KeyboardEvent) => {
      if (event.key === 'Escape' && !currentSetSave()) setEditing(null)
    }
    window.addEventListener('keydown', cancel)
    return () => window.removeEventListener('keydown', cancel)
  }, [editing])

  const { toFile, years } = setCards(sets ?? [], filter)
  const note = emptyText(libraryId, sets, toFile.length + years.length, setsError, onMac)
  const offered = earlierValues(sets ?? [], genres)
  const actions: SetRowActions = {
    saving,
    onPlay: (set) => playSet(player, set, ctx.root, localStorage),
    onRate: (path, stars) => void rateLibraryTrack(ctx, path, stars),
    onDelete: (path) => void deleteLibraryTrack(ctx, path),
    onSave: (path, details) => void saveSet(ctx, path, details).then((saved) => saved && setEditing((open) => closedForm(open, path))),
    onEdit: setEditing,
    find,
    onSavePlaylist: lists.loaded ? (name, paths, of) => lists.createWith(name, paths.map((path) => relativePath(ctx.root, path)), of) : undefined,
  }
  const card = (title: string, shown: SetEntry[], hint = '') => (
    <article key={title} className={`card ${styles.card}`}>
      <header>
        <h3>{title}</h3>
        {hint && <p>{hint}</p>}
      </header>
      <ul>
        {shown.map((set) => (
          <SetRow key={set.track.path} set={set} continuesAt={positions[relativePath(ctx.root, set.track.path)]} editing={editing === set.track.path} playing={playing && !!queue && current(queue).path === set.track.path} {...actions} />
        ))}
      </ul>
    </article>
  )

  return (
    <section className="page">
      <div className="page-head">
        <h2>Sets</h2>
        <p>Your recorded DJ sets, by date. They are in 01 Sets in Electronic and are not treated as tracks.</p>
      </div>
      {libraryId === 'electronic' ? (
        <>
          <div className={styles.toolbar}>
            <input value={filter} onChange={(event) => setFilter(event.target.value)} placeholder="Filter by name, event, style, who played, date or track" aria-label="Filter sets" />
            {onMac && (
              <button type="button" className="ghost" disabled={adding} onClick={() => void addSets(ctx)}>
                {adding ? 'Adding…' : 'Add sets…'}
              </button>
            )}
          </div>
          {note && <p className="empty-note">{note}</p>}
          {toFile.length > 0 && card('To file', toFile, toFileNote(onMac))}
          {years.map(([year, shown]) => card(year, shown))}
          {Object.entries(offered).map(([field, values]) => (
            <datalist key={field} id={`set-${field}`}>
              {values.map((value) => (
                <option key={value} value={value}>
                  {value}
                </option>
              ))}
            </datalist>
          ))}
        </>
      ) : (
        <>
          <p className="empty-note">{note}</p>
          <div>
            <button type="button" className="primary" onClick={() => onSwitch('electronic')}>
              Switch to Electronic
            </button>
          </div>
        </>
      )}
    </section>
  )
}
