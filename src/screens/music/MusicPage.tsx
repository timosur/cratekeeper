import { call, onMac, openLink } from '../../shared/backend.ts'
import { useEffect, useMemo, useState, useSyncExternalStore } from 'react'
import { currentDownload, currentSending, subscribeDownload, subscribeSending } from '../../library/libraryActions'
import type { SetStatus } from '../../library/libraryContext'
import { formatDuration, missingToolsNote, type TrackInfo } from '../../shared/tracks'
import type { LibraryTrack } from '../LibraryPage'
import type { Tools } from '../vinyl/drafts'
import { libraryFolders, missingNote } from './match'
import { createSession } from './session'
import { bandcampPriceLine, bandcampSearch, beatportSearch, checkingLine, discogsButton, googleSearch, stoppedLine, tokenNote, vinylLine, type Price, type Vinyl } from './shops'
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

/** Whether a Discogs token is saved; null until that is known. */
function useHasToken(shown: boolean, onAnswer: (hasToken: boolean) => Promise<void>) {
  const [hasToken, setHasToken] = useState<boolean | null>(null)
  // Asked again each time the screen is opened, so a token saved under Add vinyl takes effect.
  useEffect(() => {
    if (!shown) return
    void call<boolean>('vinyl_has_token').then(
      (answer) => {
        setHasToken(answer)
        void onAnswer(answer)
      },
      // The last known answer stays; it is asked again when the screen is next shown.
      () => {},
    )
  }, [shown, onAnswer])
  return hasToken
}

/** How far one shop's lookups are, or why they stopped. */
function ShopCheck({ shop, checking, stopped, onContinue }: { shop: string; checking: { done: number; total: number } | null; stopped: string | null; onContinue: () => void }) {
  return (
    <>
      {checking && (
        <p className={styles.line} role="status">
          {checkingLine(shop, checking)}
        </p>
      )}
      {stopped !== null && (
        <p className={styles.line} role="alert">
          {stoppedLine(shop, stopped)}{' '}
          <button type="button" onClick={onContinue}>
            Continue
          </button>
        </p>
      )}
    </>
  )
}

function VinylLine({ vinyl }: { vinyl: Vinyl }) {
  const [release, sale] = vinylLine(vinyl)
  return (
    <span className={styles.vinyl}>
      <span title={vinyl.title}>{release}</span>
      <span>{sale}</span>
    </span>
  )
}

type RowProps = {
  track: { artists: string; title: string; duration_seconds: number }
  /** Where the library has it. */
  folder?: string
  bandcampPage?: string
  bandcampPrice?: Price
  vinyl?: Vinyl
  isDownloading: boolean
  isOpen: boolean
  onOpen: (track: object | null) => void
  canDownload: boolean
  openPage: (address: string) => void
  onDownload: Props['onDownload']
  onError: (message: string) => void
}

  const discogs = discogsButton(vinyl, track.artists, track.title)
  return (
    <li>
      <div>
        <strong>{track.title}</strong>
        <span>{track.artists}</span>
        {bandcampPrice && <span>{bandcampPriceLine(bandcampPrice)}</span>}
        {vinyl && <VinylLine vinyl={vinyl} />}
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
        <button type="button" className={styles.discogs} onClick={() => openPage(discogs.address)}>
          {discogs.label}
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
  const { playlist, isLoading, links, prices, vinyls, bandcamp, discogs } = useSyncExternalStore(session.subscribe, session.snapshot)
  const hasToken = useHasToken(shown, session.setToken)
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
          <ShopCheck shop="Bandcamp" {...bandcamp} onContinue={() => void session.resume('bandcamp')} />
          {hasToken === false ? <p className={styles.line}>{tokenNote(onMac)}</p> : <ShopCheck shop="Discogs" {...discogs} onContinue={() => void session.resume('discogs')} />}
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
                  bandcampPrice={prices[index]}
                  vinyl={vinyls[index]}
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
