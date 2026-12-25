import { useEffect, useRef, useState, type ReactNode } from 'react'
import { onMac } from '../../shared/backend'
import { deleteQuestion, entriesOf, MISSING, NO_PLAYLISTS, playableEntries, type Playlist, type PlaylistEntry } from '../../library/playlists'
import type { SetStatus } from '../../shared/TrackRow'
import { QueueRow } from './QueueRow'
import { TrackInfo } from './LibraryRow'
import { PAGE_SIZE, rowLabel, type Entry } from './libraryViews'
import type { usePlaylists } from './usePlaylists'
import styles from './library.module.css'

type Lists = ReturnType<typeof usePlaylists>
type Props = {
  lists: Lists
  root: string
  /** Every MP3 of the library by path: an entry without one is missing. */
  byPath: Map<string, Entry>
  playingPath: string | null
  setStatus: SetStatus
  onPlayList: (shown: Entry[], path: string) => void
}

/** A text field with Save and Cancel, for a new name. */
function NameForm({ initial, label, onSave, onCancel }: { initial: string; label: string; onSave: (name: string) => void; onCancel: () => void }) {
  const [name, setName] = useState(initial)
  const field = useRef<HTMLInputElement | null>(null)
  useEffect(() => field.current?.focus(), [])
  return (
    <form
      className={styles.nameForm}
      onSubmit={(event) => {
        event.preventDefault()
        onSave(name)
      }}
    >
      <input value={name} onChange={(event) => setName(event.target.value)} aria-label={label} placeholder="Playlist name" ref={field} />
      <button type="submit" className="primary">
        Save
      </button>
      <button type="button" className="ghost" onClick={onCancel}>
        Cancel
      </button>
    </form>
  )
}

function MissingRow({ entry, actions }: { entry: PlaylistEntry; actions: ReactNode }) {
  return (
    <li className={styles.missing}>
      <span aria-hidden="true" />
      <div className={styles.name} title={entry.rel}>
        <strong>{entry.rel.slice(entry.rel.lastIndexOf('/') + 1)}</strong>
        <span>{MISSING}</span>
      </div>
      {actions}
    </li>
  )
}

function PlaylistCard({ playlist, lists, root, byPath, playingPath, onPlayList }: Props & { playlist: Playlist }) {
  const [mode, setMode] = useState<'rename' | 'delete' | null>(null)
  const [page, setPage] = useState(0)
  const entries = entriesOf(playlist, root, byPath)
  const pageCount = Math.max(1, Math.ceil(entries.length / PAGE_SIZE))
  const current = Math.min(page, pageCount - 1)
  // A missing entry is skipped when played.
  const playable = playableEntries(entries, byPath)
  const name = playlist.name

  return (
    <article className={`card ${styles.genreCard}`}>
      <header>
        <div>
          <h3 tabIndex={onMac ? undefined : -1}>{name}</h3>
          <p>
            {entries.length} track{entries.length === 1 ? '' : 's'}
          </p>
        </div>
        {mode === 'rename' ? (
          <NameForm
            initial={name}
            label={`New name of ${name}`}
            onSave={(next) => {
              lists.rename(name, next)
              setMode(null)
            }}
            onCancel={() => setMode(null)}
          />
        ) : mode === 'delete' ? (
          <div className={styles.nameForm}>
            <span>{deleteQuestion(name)}</span>
            <button type="button" className="danger" onClick={() => lists.remove(name)}>
              Delete
            </button>
            <button type="button" className="ghost" onClick={() => setMode(null)}>
              Cancel
            </button>
          </div>
        ) : (
          <div className={styles.actions}>
            <button type="button" className="ghost" aria-label={`Rename ${name}`} onClick={() => setMode('rename')}>
              Rename
            </button>
            <button type="button" className="ghost" aria-label={`Delete playlist ${name}`} onClick={() => setMode('delete')}>
              Delete
            </button>
          </div>
        )}
        <nav className="pager" aria-label={`${name} pages`}>
          <button type="button" aria-label={`Previous page of ${name}`} disabled={current <= 0} onClick={() => setPage(current - 1)}>
            ◀
          </button>
          <span>
            {current + 1} / {pageCount}
          </span>
          <button type="button" aria-label={`Next page of ${name}`} disabled={current >= pageCount - 1} onClick={() => setPage(current + 1)}>
            ▶
          </button>
        </nav>
      </header>
      {entries.length === 0 && <p className="empty-note">Nothing in this playlist yet. Use Add to playlist on a track in the other views.</p>}
      <ul>
        {entries.slice(current * PAGE_SIZE, (current + 1) * PAGE_SIZE).map((entry, at) => {
          const index = current * PAGE_SIZE + at
          const actions = (
            <div className={styles.actions}>
              <button type="button" className="ghost" aria-label={`Move ${entry.rel} up`} disabled={index === 0} onClick={() => lists.move(name, index, -1)}>
                Up
              </button>
              <button type="button" className="ghost" aria-label={`Move ${entry.rel} down`} disabled={index === entries.length - 1} onClick={() => lists.move(name, index, 1)}>
                Down
              </button>
              <button type="button" className="ghost" aria-label={`Remove ${entry.rel} from ${name}`} onClick={() => lists.removeAt(name, index)}>
                Remove
              </button>
            </div>
          )
          const found = byPath.get(entry.path)
          if (!found) return <MissingRow key={`${index}/${entry.rel}`} entry={entry} actions={actions} />
          return (
            <QueueRow
              key={`${index}/${entry.rel}`}
              label={rowLabel(found)}
              playing={playingPath === found.track.path}
              onPlay={() => onPlayList(playable, found.track.path)}
              info={<TrackInfo entry={found} showGenre />}
              action={actions}
            />
          )
        })}
      </ul>
    </article>
  )
}

/** The library's playlists: make, rename and delete them, and play them or change their tracks. */
export function PlaylistsView(props: Props) {
  const { lists } = props
  const [naming, setNaming] = useState(false)
  return (
    <>
      <div className={styles.filters}>
        {naming ? (
          <NameForm
            initial=""
            label="Name of the new playlist"
            onSave={(name) => {
              lists.create(name)
              setNaming(false)
            }}
            onCancel={() => setNaming(false)}
          />
        ) : (
          <button type="button" className="ghost" onClick={() => setNaming(true)}>
            New playlist
          </button>
        )}
      </div>
      {lists.error && <p className="empty-note">{lists.error}</p>}
      {lists.loaded && !lists.error && lists.playlists.length === 0 && <p className="empty-note">{NO_PLAYLISTS}</p>}
      {lists.playlists.map((playlist) => (
        <PlaylistCard key={playlist.name} {...props} playlist={playlist} />
      ))}
    </>
  )
}
