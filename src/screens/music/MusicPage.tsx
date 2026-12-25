import { call, onMac, openLink } from '../../shared/backend.ts'
import { useEffect, useMemo, useState, useSyncExternalStore } from 'react'
import { currentDownload, currentSending, subscribeDownload, subscribeSending } from '../../library/libraryActions'
import type { SetStatus } from '../../library/libraryContext'
import { formatDuration, missingToolsNote, type TrackInfo } from '../../shared/tracks'
import type { LibraryTrack } from '../LibraryPage'
import type { Tools } from '../vinyl/drafts'
import { libraryFolders, missingNote } from './match'
import { createSession } from './session'
import { bandcampSearch, beatportSearch, googleSearch } from './shops'
import styles from './MusicPage.module.css'

const LINK_KEY = 'spotifyPlaylist'

type Props = {
  shown: boolean
  /** null until the library has been read. */
  library: LibraryTrack[] | null
  incoming: TrackInfo[]
  incomingName: string
  setStatus: SetStatus
  /** A library folder is open. */
  canAdd: boolean
  onAddFiles: () => Promise<void>
  onDownload: (track: { artists: string; title: string }, url: string) => void
}

type RowProps = {
  track: { artists: string; title: string; duration_seconds: number }
  /** Where the library has it. */
  folder?: string
  bandcampPage?: string
  isDownloading: boolean
  isOpen: boolean
  onOpen: (track: object | null) => void
  canDownload: boolean
  openPage: (address: string) => void
  onDownload: Props['onDownload']
  onError: (message: string) => void
}

  return (
    <li>
      <div>
        <strong>{track.title}</strong>
        <span>{track.artists}</span>
      </div>
      <span>{formatDuration(track.duration_seconds)}</span>
      {isDownloading ? (
        <span className={styles.folder} role="status">
          Downloading…
        </span>
      ) : (
        <span className={styles.folder}>{folder && `In library: ${folder}`}</span>
      )}
      <div className={styles.shops}>
        <button type="button" onClick={() => openPage(bandcampPage ?? bandcampSearch(track.artists, track.title))}>
          {bandcampPage ? 'Buy on Bandcamp' : 'Search Bandcamp'}
        </button>
        <button type="button" onClick={() => openPage(beatportSearch(track.artists, track.title))}>
          Search Beatport
        </button>
        <button type="button" onClick={() => openPage(googleSearch(track.artists, track.title))}>
          Search Google
        </button>
        </button>
      </div>
      {isOpen && (
          track={track}
          canDownload={canDownload}
          onListen={openPage}
          onDownload={(url) => onDownload(track, url)}
          onClose={() => onOpen(null)}
          onError={onError}
        />
      )}
    </li>
  )
}

/** Get music: the tracks of a Spotify playlist and which of them the library already has. Stays mounted, so the list survives a change of screen. */
export function MusicPage({ shown, library, incoming, incomingName, setStatus, canAdd, onAddFiles, onDownload }: Props) {
  const missingTools = useMissingTools(shown)
  // The playlist's own object, so another playlist closes the panel.
  const [openTrack, setOpenTrack] = useState<object | null>(null)
  const downloading = useSyncExternalStore(subscribeDownload, currentDownload)
  const [adding, setAdding] = useState(false)
  const sending = useSyncExternalStore(subscribeSending, currentSending)
  const [link, setLink] = useState(() => localStorage.getItem(LINK_KEY) ?? '')
  const [session] = useState(createSession)
  const { playlist, isLoading, links, checking, stopped } = useSyncExternalStore(session.subscribe, session.snapshot)
  const folderOfTrack = useMemo(() => library && libraryFolders(library, incoming, incomingName), [library, incoming, incomingName])

  useEffect(() => {
    session.open()
    return session.close
  }, [session])
  useEffect(() => {
    void session.setLibrary(folderOfTrack)
  }, [session, folderOfTrack])

  const load = async () => {
    setStatus('', 'music')
    try {
      if (await session.load(link)) localStorage.setItem(LINK_KEY, link)
    } catch (error) {
      setStatus(String(error), 'music')
    }
  }

  const openPage = (address: string) => void openLink(address).catch((error) => setStatus(String(error), 'music'))

  const rows = playlist?.tracks.map((track) => ({ ...track, folder: folderOfTrack?.(track) })) ?? []
  const note = playlist && missingNote(playlist.capped, playlist.total)
  const [toolsLead, installCommand, toolsEnd] = missingToolsNote(missingTools, onMac)

  return (
    <section className={`page ${styles.music}`} hidden={!shown}>
      <div className={`page-head ${styles.head}`}>
        <h2>Get music</h2>
        <button
          type="button"
          disabled={!canAdd || adding || !!sending}
          onClick={() => {
            setAdding(true)
            void onAddFiles().finally(() => setAdding(false))
          }}
        >
          {adding || sending ? 'Adding…' : 'Add files…'}
        </button>
      </div>

      {sending && (
        <p className={styles.sending}>
          <span role="status">
            Sending {sending.number} of {sending.total}: {sending.name}
          </span>
          <progress value={sending.part} aria-label={`Sent of ${sending.name}`} />
        </p>
      )}

      {missingTools.length > 0 && (
        <p className={styles.notice} role="alert">
          {toolsLead}
          <code>{installCommand}</code>
          {toolsEnd}
        </p>
      )}

      <form
        className={styles.link}
        onSubmit={(event) => {
          event.preventDefault()
          void load()
        }}
      >
        <input value={link} onChange={(event) => setLink(event.target.value)} placeholder="https://open.spotify.com/playlist/…" aria-label="Spotify playlist link" />
        <button type="submit" className="primary" disabled={!link.trim() || isLoading}>
          {isLoading ? 'Loading…' : 'Load'}
        </button>
      </form>

      {!playlist && <p className="empty-note">Paste the link of a public Spotify playlist to see which tracks you still need.</p>}

      {playlist && (
        <>
          <h3 className={styles.name}>{playlist.name}</h3>
          {folderOfTrack && rows.length > 0 && (
            <p className={styles.line}>
              {rows.filter((row) => !row.folder).length} of {rows.length} not in the library
            </p>
          )}
          {note && <p className={styles.line}>{note}</p>}
          {checking && (
            <p className={styles.line} role="status">
              Checking Bandcamp… {checking.done} of {checking.total}
            </p>
          )}
          {stopped !== null && (
            <p className={styles.line} role="alert">
              Bandcamp check stopped: {stopped}{' '}
              <button type="button" onClick={() => void session.resume()}>
                Continue
              </button>
            </p>
          )}
          {rows.length === 0 && <p className="empty-note">This playlist has no tracks.</p>}
          <ol className={styles.tracks}>
            {rows.map((row, index) => {
              const track = playlist.tracks[index]!
              return (
                // A playlist can hold the same track twice.
                <PlaylistRow
                  key={index}
                  track={track}
                  folder={row.folder}
                  bandcampPage={links[index]}
                  isDownloading={downloading?.artists === track.artists && downloading.title === track.title}
                  isOpen={openTrack === track}
                  onOpen={setOpenTrack}
                  canDownload={canAdd && !downloading}
                  openPage={openPage}
                  onDownload={onDownload}
                  onError={(error) => setStatus(error, 'music')}
                />
              )
            })}
          </ol>
        </>
      )}
    </section>
  )
}
