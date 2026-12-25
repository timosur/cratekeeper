import { onMac } from '../shared/backend'
import { CardSync } from './library/CardSync'
import { offersCardSync, setChoices } from './library/cardPlan'
import { useDeferredValue, useEffect, useMemo, useState, useSyncExternalStore } from 'react'
import { getPlayer } from '../library/player'
import { current } from '../library/queue'
import { LibraryFilters } from './library/LibraryFilters'
import { GenreCard, type CardActions } from './library/GenreCard'
import { emptyText, genreCards, groupByGenre, queueFrom, recentlyAdded, shownEntries, toQueueItem, withFolders, type LibraryTrack, type View } from './library/libraryViews'
import { PlaylistsView } from './library/PlaylistsView'
import { useStable } from './library/useStable'
import { useLibraryKeys } from './library/useLibraryKeys'
import { usePlaylists } from './library/usePlaylists'
import { relativePath } from '../library/playlists'
import type { SetStatus } from '../shared/TrackRow'
import type { SetEntry } from './sets/setViews'
import { isIncoming, type LibraryId } from '../shared/tracks'

export type { LibraryTrack }
type Props = { library: LibraryId; root: string; hasYears: boolean; incomingName: string; tracks: LibraryTrack[] | null; sets: SetEntry[] | null; setStatus: SetStatus; onDelete: (path: string) => void; onRate: (path: string, stars: number) => void; onBackToSorting: (path: string) => void }

/** Every sorted MP3 in the library: by genre, the newest, or in the user's playlists. Incoming tracks are on Sort. */
export function LibraryPage({ library, root, hasYears, incomingName, tracks, sets, setStatus, onDelete, onRate, onBackToSorting }: Props) {
  const [view, setView] = useState<View>('genre')
  const [filter, setFilter] = useState('')
  const [genre, setGenre] = useState('')
  const [year, setYear] = useState('')
  const player = getPlayer()
  const { queue, playing } = useSyncExternalStore(player.subscribe, player.getState)
  const playingPath = playing && queue ? current(queue).path : null
  const lists = usePlaylists(root, setStatus)
  useLibraryKeys()
  // The queue belongs to this screen: a hidden bar is back when it opens.
  useEffect(() => player.showBar(), [player])
  // Another device may have changed them since they were read.
  useEffect(() => {
    if (view === 'playlists' && root) void lists.reload()
  }, [view]) // oxlint-disable-line react-hooks/exhaustive-deps -- reads again only when the view opens

  const all = useMemo(() => (tracks ?? []).map((entry) => withFolders(entry, hasYears)), [tracks, hasYears])
  const byPath = useMemo(() => new Map(all.map((entry) => [entry.track.path, entry])), [all])
  const entries = useMemo(() => all.filter((entry) => !isIncoming(entry.location, incomingName)), [all, incomingName])
  const genres = useMemo(() => [...new Set(entries.map((entry) => entry.genre))], [entries])
  const years = useMemo(() => [...new Set(entries.map((entry) => entry.year).filter(Boolean))].sort().reverse(), [entries])

  // Deferred: the text field stays responsive while the list catches up.
  const query = useDeferredValue(filter.trim().toLowerCase())
  const byGenre = useMemo(() => groupByGenre(entries, genre, year, query), [entries, genre, year, query])
  const recent = useMemo(() => recentlyAdded(entries, query), [entries, query])

  const startList = useStable((shown: LibraryTrack[], path: string) => {
    const now = player.getState().queue
    if (now && current(now).path === path) return player.togglePlay()
    const { items, index } = queueFrom(shown, path)
    player.start(items, index)
  })
  const shuffleAll = () => player.shuffleAll(shownEntries(byGenre).map(toQueueItem))
  const addTo = useStable((name: string, path: string) => name && lists.add(name, relativePath(root, path)))
  const deleteTrack = useStable(onDelete)
  const rateTrack = useStable(onRate)
  const backToSorting = useStable(onBackToSorting)
  const playlistNames = useMemo(() => lists.playlists.map((playlist) => playlist.name), [lists.playlists])
  const cardActions: CardActions = { setStatus, onDelete: deleteTrack, onRate: rateTrack, onBackToSorting: backToSorting, onPlayList: startList, playingPath, playlistNames, onAdd: addTo }

  return (
    <section className="page">
      <div className="page-head">
        <h2>Library</h2>
        <p>
          {tracks === null
            ? 'Reading the library…'
            : `${entries.length} sorted MP3${entries.length === 1 ? '' : 's'}. ${onMac ? 'Click' : 'Tap'} a track's play button to play it and the rest of its list; the bar under the screens keeps playing. Delete moves a track to _BACKUP_ORGANIZE/_TRASH (${onMac ? '⌘Z' : 'Undo'} restores). ${onMac ? 'Click' : 'Tap'} the stars to rate a track (${onMac ? '⌘Z' : 'Undo'} takes it back). Tracks already in rekordbox keep the rating they have there.`}
        </p>
      </div>
      <LibraryFilters view={view} onView={setView} filter={filter} onFilter={setFilter} genre={genre} onGenre={setGenre} year={year} onYear={setYear} genres={genres} years={years} hasYears={hasYears} onShuffleAll={shuffleAll} canShuffle={byGenre.size > 0} />
      {offersCardSync(onMac) && <CardSync library={library} root={root} hasYears={hasYears} entries={[...entries, ...setChoices(sets)]} playlists={playlistNames} setStatus={setStatus} />}
      {tracks && view !== 'playlists' && (view === 'genre' ? byGenre.size === 0 : recent.length === 0) && <p className="empty-note">{emptyText(entries.length)}</p>}
      {genreCards(view, byGenre).map(([name, group]) => (
        <GenreCard key={name} title={name} entries={group} topFilter={`${year}/${query}`} {...cardActions} />
      ))}
      {view === 'recent' && recent.length > 0 && <GenreCard title="Recently added" entries={recent} topFilter={query} showGenre {...cardActions} />}
      {view === 'playlists' && <PlaylistsView lists={lists} root={root} byPath={byPath} playingPath={playingPath} setStatus={setStatus} onPlayList={startList} />}
    </section>
  )
}
