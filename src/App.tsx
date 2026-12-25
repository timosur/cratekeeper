import { call, onEvent, onMac, pickFolder } from './shared/backend.ts'
import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react'
import { DuplicatesPage } from './screens/DuplicatesPage'
import { LibraryPage } from './screens/LibraryPage'
import { MusicPage } from './screens/music/MusicPage'
import { currentConflict, subscribeConflict } from './library/conflict'
import { ConflictDialog } from './library/ConflictDialog'
import { configurePhone, pairingEnded, showCode } from './library/phone'
import { undoFromPhone, addFiles, deleteLibraryTrack, downloadTrack, showsLibrary, showPhoneChange, showPhoneDrafts, type PhoneChange, exportDb, exportXml, rateUnrated, undoLast, moveBackToSorting, rateLibraryTrack } from './library/libraryActions'
import type { LibraryContext, SetStatus, UndoStack } from './library/libraryContext'
import { getPlayer } from './library/player'
import { PrintStickers } from './screens/vinyl/PrintStickers'
import { NowPlaying } from './shell/NowPlaying'
import { RootNotice } from './shell/RootNotice'
import { SettingsPage } from './screens/SettingsPage'
import { SetsPage } from './screens/sets/SetsPage'
import { keepPositions } from './screens/sets/positions'
import { playableSets } from './screens/sets/setViews'
import { SideNav } from './shell/SideNav'
import { SortPage } from './screens/sort/SortPage'
import { Topbar } from './shell/Topbar'
import type { SetStatus as RowSetStatus } from './shared/TrackRow'
import { filterTracks, LIBRARIES, statusSummary, type ActionEntry, type LibraryId, type Page, type SortMode, type UndoEntry } from './shared/tracks'
import { UnratedPage } from './screens/UnratedPage'
import { useLibraryData, type LibraryData } from './library/useLibraryData'
import { useLibraryRoot } from './library/useLibraryRoot'
import { usePlayer } from './screens/sort/usePlayer'
import { VinylCollection } from './screens/vinyl/VinylCollection'
import { VinylPage } from './screens/vinyl/VinylPage'
import styles from './App.module.css'

const ACTIVE_LIBRARY_KEY = 'activeLibrary'
const BACKUP_STORAGE_KEY = 'backupFolder'

type LibraryScreensProps = UndoStack & {
  libraryId: LibraryId
  onSwitch: (next: LibraryId) => void
  page: Page
  setPage: (page: Page) => void
  onToast: (message: string) => void
  /** Progress or result of the last backup, of whichever library. */
  backup: { running: boolean; text: string } | null
  onBackUp: (root: string, destination: string) => Promise<void>
  onDismissBackup: () => void
  /** Goes up when vinyl files were added or deleted, maybe by a mount from before a switch. */
  vinylChanges: number
  onVinylChanged: () => void
  /** Records sent to the printer but not confirmed yet; the question survives a change of screen or library. */
  askPrinted: string[]
  setAskPrinted: (ids: string[]) => void
}

/** Hotkeys that work on every screen; the Sort screen has its own on top. */
function useGlobalHotkeys(ctx: LibraryContext, goTo: (page: Page) => void) {
  // No dependency list: the handler always acts on the latest render.
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      // The dialog has the keyboard to itself.
      if (currentConflict()) return
      const tag = (event.target as HTMLElement)?.tagName
      // The Sort screen's own handler toggles its player; elsewhere Space only stops playback.
      if (event.key === ' ' && ctx.page !== 'sort' && tag !== 'INPUT' && tag !== 'TEXTAREA') {
        event.preventDefault()
        document.querySelectorAll('audio').forEach((audio) => audio.pause())
        return
      }
      if (!(event.metaKey || event.ctrlKey)) {
        // Ignore key repeat: a held key would rate one track after the other.
        if (ctx.page === 'unrated' && !event.repeat && /^[1-5]$/.test(event.key)) void rateUnrated(ctx, Number(event.key))
        return
      }
      if (event.key.toLowerCase() === 'z' && tag !== 'INPUT' && tag !== 'TEXTAREA') {
        event.preventDefault()
        ctx.undo()
        return
      }
      const target = ({ '1': 'library', '2': 'sort', '3': 'duplicates', '4': 'unrated', '5': 'vinyls', '6': 'vinyl', '7': 'music', '8': 'sets', ',': 'settings' } as const)[
        event.key as '1' | '2' | '3' | '4' | '5' | '6' | '7' | '8' | ','
      ]
      if (!target) return
      event.preventDefault()
      goTo(target)
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  })
}

/** Each screen's last event, for the status bar. */
function useStatuses(page: Page) {
  const [statuses, setStatuses] = useState<Partial<Record<Page, string>>>({})
  const pageRef = useRef(page)
  pageRef.current = page
  // Each screen has its own last event; work that finishes in the background names its screen.
  const setStatus = useCallback<SetStatus>((message, on = pageRef.current) => {
    setStatuses((all) => ({ ...all, [on]: typeof message === 'string' ? message : message(all[on] ?? '') }))
  }, [])
  const setVinylsStatus = useCallback<RowSetStatus>((message) => setStatus(message, 'vinyls'), [setStatus])
  const setStickersStatus = useCallback((message: string) => setStatus(message, 'stickers'), [setStatus])
  const setVinylStatus = useCallback<RowSetStatus>((message) => setStatus(message, 'vinyl'), [setStatus])
  return { statuses, pageRef, setStatus, setVinylsStatus, setStickersStatus, setVinylStatus }
}

/** Where backups go, remembered for both libraries. */
function useBackupFolder() {
  const [backupFolder, setBackupFolder] = useState(() => localStorage.getItem(BACKUP_STORAGE_KEY) ?? '')
  const pickBackupFolder = async () => {
    const dir = await pickFolder('Choose a folder on your NAS file share', backupFolder || '/Volumes')
    if (typeof dir !== 'string') return ''
    localStorage.setItem(BACKUP_STORAGE_KEY, dir)
    setBackupFolder(dir)
    return dir
  }
  return { backupFolder, pickBackupFolder }
}

/** False once the user has switched to the other library. */
function useMounted() {
  const mountedRef = useRef(true)
  useEffect(() => {
    mountedRef.current = true
    return () => {
      mountedRef.current = false
    }
  }, [])
  return mountedRef
}

/** Lets work that outlived a switch list its files in the library that is on screen now. */
function useOpenLibrary(ctx: LibraryContext) {
  useEffect(() => {
    showsLibrary(ctx)
    return () => showsLibrary(null)
  })
  return ctx
}

/** What was done on the Sort screen, newest first. */
function useActionLog() {
  const [actionLog, setActionLog] = useState<ActionEntry[]>([])
  const appendAction = (entry: Omit<ActionEntry, 'id' | 'at'>) => {
    setActionLog((current) => [{ ...entry, id: Date.now() + Math.random(), at: Date.now() }, ...current].slice(0, 80))
  }
  return { actionLog, appendAction }
}

/** The context with its undo: the window's own stack, or on the phone the Mac's. */
function withUndo(base: Omit<LibraryContext, 'canUndo' | 'undo' | 'pushUndo'>, { undoStack, setUndoStack }: UndoStack) {
  const ctx: LibraryContext = {
    ...base,
    canUndo: onMac ? undoStack.length > 0 : base.data.canUndo,
    undo: () => void (onMac ? undoLast({ ...ctx, undoStack, setUndoStack }) : undoFromPhone(ctx)),
    pushUndo: (entry) => setUndoStack((stack) => [entry, ...stack].slice(0, 100)),
  }
  return ctx
}

/** The Sort screen's list. */
function useTrackList(root: string, incoming: LibraryContext['data']['tracks']) {
  const [search, setSearch] = useState('')
  const [sortMode, setSortMode] = useState<SortMode>('name')
  const tracks = useMemo(() => filterTracks(incoming, search, sortMode), [incoming, search, sortMode])
  const shownRef = useRef(tracks)
  shownRef.current = tracks
  const viewRef = useRef({ root, search, sortMode })
  viewRef.current = { root, search, sortMode }
  return { search, setSearch, sortMode, setSortMode, tracks, shownRef, viewRef }
}

/** What is left to do on the screens, shown on their icons. */
const navBadges = (data: LibraryData) => ({
  sort: { count: data.tracks.length, label: 'to sort' },
  duplicates: { count: data.duplicates.length, label: 'to resolve' },
  unrated: { count: data.unrated.length, label: 'to rate' },
  vinyl: { count: data.draftCount, label: 'in draft' },
  // Not on the phone: it can't file, and "More" has room for one badge over another only.
  sets: { count: onMac ? (data.sets?.filter((set) => !set.filed).length ?? 0) : 0, label: 'to file' },
})

/** Reads again what a screen shows and another may have changed. */
function reloadFor(page: Page, data: LibraryData) {
  // Tracks may have been moved, rated or deleted on another screen.
  if (page === 'library' || page === 'music' || page === 'sets') void data.loadLibrary()
  // Files may have been put into 01 Sets in Finder.
  if (page === 'sets') void data.loadSets()
}

/** Every screen for one library. App mounts it with the library as key, so no state outlives a switch. */
function LibraryScreens({ libraryId, onSwitch, page, setPage, undoStack, setUndoStack, onToast, backup, onBackUp, onDismissBackup, vinylChanges, onVinylChanged, askPrinted, setAskPrinted }: LibraryScreensProps) {
  const { label, other, hasYears } = LIBRARIES[libraryId]
  const mountedRef = useMounted()
  const { statuses, pageRef, setStatus, setVinylsStatus, setStickersStatus, setVinylStatus } = useStatuses(page)
  const { backupFolder, pickBackupFolder } = useBackupFolder()
  const backingUp = backup?.running ?? false
  const [root, setRoot] = useState('')
  const [dupeIndex, setDupeIndex] = useState(0)
  const { actionLog, appendAction } = useActionLog()
  const data = useLibraryData(libraryId, root, setStatus)
  const { rootProblem, setRootProblem, incomingName, isLoading, createIncoming, pickRoot, rescan } = useLibraryRoot({
    libraryId,
    root,
    setRoot,
    refresh: data.refresh,
    setStatus,
    onPicked: () => {
      setAskPrinted([])
      void configurePhone()
    },
    onUnavailable: () => data.setTracks([]),
  })
  const list = useTrackList(root, data.tracks)
  const selectedTrack = list.tracks[Math.min(data.selectedIndex, Math.max(list.tracks.length - 1, 0))]
  const player = usePlayer(selectedTrack, pageRef, setStatus)

  useEffect(() => {
    if (vinylChanges && root) void data.refresh()
    // oxlint-disable-next-line react/exhaustive-deps -- only a finished or deleted vinyl rescans
  }, [vinylChanges])

  // An action that finishes after a switch must not report into the other library.
  const showToast = (message: string) => {
    if (mountedRef.current) onToast(message)
  }

  const ctx = useOpenLibrary(
    withUndo({ libraryId, root, page, data, appendAction, showToast, setStatus, onToast, mountedRef, shownTracksRef: list.shownRef, listViewRef: list.viewRef }, { undoStack, setUndoStack }),
  )

  const goTo = (next: Page) => {
    // Only one thing plays at a time, whichever screen is showing.
    player.pause()
    document.querySelectorAll('audio').forEach((audio) => audio.pause())
    setPage(next)
    // Coming back later starts with the screen's summary, not an old event.
    if (next !== page) {
      setStatus('')
      onDismissBackup()
      if (root) setRootProblem(null)
    }
    if (next !== page && root) reloadFor(next, data)
  }

  useGlobalHotkeys(ctx, goTo)
  // Beside the bar, not on Sets: sets keep playing on other screens.
  useEffect(() => keepPositions(getPlayer(), root, localStorage), [root])

  const backUp = async () => {
    const destination = backupFolder || (await pickBackupFolder())
    if (!destination) return
    await onBackUp(root, destination)
  }

  const rootNotice = rootProblem && (
    <RootNotice
      libraryId={libraryId}
      root={root}
      problem={rootProblem}
      isLoading={isLoading}
      onCreateIncoming={(problem) => void createIncoming(problem)}
      onPickRoot={() => void pickRoot()}
      onDismiss={() => setRootProblem(null)}
      onSwitch={onSwitch}
    />
  )
  // Without a root there is nothing to show; Settings stays reachable for the other folders.
  const blocked = !root && rootProblem !== null
  const shownPage = blocked && page !== 'settings' ? 'blocked' : page
  const summary = () =>
    statusSummary({
      page,
      label,
      notOpen: !root && rootProblem !== null,
      isLoading,
      incomingName,
      trackCount: data.tracks.length,
      duplicateCount: data.duplicatesCheck === 'done' ? data.duplicates.length : null,
      duplicatesError: data.duplicatesError,
      unratedCount: data.unratedChecked ? data.unrated.length : null,
      library: data.library,
      sets: data.sets,
      setsError: data.setsError,
    })

  return (
    <main className={styles.shell}>
      <Topbar
        canUndo={ctx.canUndo}
        onUndo={ctx.undo}
        libraryId={libraryId}
        open={!!root}
        live={player.isPlaying}
        isLoading={isLoading}
        backingUp={backingUp}
        backupFolder={backupFolder}
        onSwitch={onSwitch}
        onRescan={() => void rescan()}
        onExportXml={() => void exportXml(ctx)}
        onBackUp={() => void backUp()}
        onExportDb={() => void exportDb(ctx)}
      />

      <div className={styles.workspace}>
      <SideNav
        page={page}
        goTo={goTo}
        badges={navBadges(data)}
      />
      {shownPage === 'blocked' && (
        <section className="page">
          <div className="page-head">
            <h2>{label}</h2>
          </div>
          {rootNotice}
        </section>
      )}
      {shownPage === 'library' && <LibraryPage library={libraryId} root={root} hasYears={hasYears} incomingName={incomingName} tracks={data.library} sets={data.sets} setStatus={setStatus} onDelete={(path) => void deleteLibraryTrack(ctx, path)} onRate={(path, stars) => void rateLibraryTrack(ctx, path, stars)} onBackToSorting={(path) => void moveBackToSorting(ctx, path)} />}
      {shownPage === 'vinyls' && (
        <VinylCollection root={root} setStatus={setVinylsStatus} onAdd={() => goTo('vinyl')} onPrint={() => goTo('stickers')} onChanged={onVinylChanged} />
      )}
      {shownPage === 'stickers' && <PrintStickers root={root} setStatus={setStickersStatus} askPrinted={askPrinted} setAskPrinted={setAskPrinted} />}
      {shownPage === 'vinyl' && <VinylPage libraryId={libraryId} otherRootKey={LIBRARIES[other].rootKey} root={root} setStatus={setVinylStatus} onDraftCount={data.setDraftCount} onFinished={onVinylChanged} onFinishFailed={(message) => !mountedRef.current && onToast(`Finishing the vinyl in ${label} failed: ${message}`)} />}
      <MusicPage shown={shownPage === 'music'} library={data.library} incoming={data.tracks} incomingName={incomingName} setStatus={setStatus} canAdd={!!root} onAddFiles={() => addFiles(ctx, incomingName)} onDownload={(track, url) => void downloadTrack(ctx, track, url, incomingName)} />
      {page === 'settings' && (
        <SettingsPage
          libraryId={libraryId}
          root={root}
          notice={rootNotice}
          isLoading={isLoading}
          backupFolder={backupFolder}
          backingUp={backingUp}
          onPickRoot={() => void pickRoot()}
          onPickBackupFolder={() => void pickBackupFolder()}
        />
      )}
      {shownPage === 'sets' && <SetsPage ctx={ctx} incomingName={incomingName} onSwitch={onSwitch} />}
      {shownPage === 'duplicates' && <DuplicatesPage ctx={ctx} dupeIndex={dupeIndex} setDupeIndex={setDupeIndex} />}
      {shownPage === 'unrated' && <UnratedPage ctx={ctx} />}
      <SortPage ctx={ctx} shown={shownPage === 'sort'} list={list} selectedTrack={selectedTrack} player={player} actionLog={actionLog} />
      </div>
      <NowPlaying library={data.library} sets={playableSets(libraryId, data.sets)} setStatus={setStatus} />
      <footer className={styles.status}>
        <span className={styles.statusEvent} role={onMac ? undefined : 'status'}>{statuses[page] || summary()}</span>
        {backup && (
          <span className={styles.statusBackup} title={backup.text}>
            {backup.text}
          </span>
        )}
      </footer>
    </main>
  )
}

/** Turns phone access on at start, unless the user turned it off, and hears what phones do. */
function usePhoneAccess() {
  useEffect(() => {
    const unlisten = [
      onEvent<string>('phone-code', showCode),
      onEvent<boolean>('phone-pairing', (payload) => void pairingEnded(payload)),
      onEvent<PhoneChange>('phone-change', showPhoneChange),
      onEvent<string>('phone-drafts', showPhoneDrafts),
    ]
    void configurePhone()
    return () => unlisten.forEach((listening) => void listening.then((stop) => stop()))
  }, [])
}

/** Holds what outlives a switch between the libraries; everything else belongs to one library. */
function App() {
  const [libraryId, setLibraryId] = useState<LibraryId>(() => (localStorage.getItem(ACTIVE_LIBRARY_KEY) === 'commercial' ? 'commercial' : 'electronic'))
  const [page, setPage] = useState<Page>(onMac ? 'library' : 'sort')
  const [undoStacks, setUndoStacks] = useState<Record<LibraryId, UndoEntry[]>>({ electronic: [], commercial: [] })
  const [toast, setToast] = useState<{ id: number; message: string } | null>(null)
  const [backup, setBackup] = useState<LibraryScreensProps['backup']>(null)
  const backingUpRef = useRef(false)
  const [vinylChanges, setVinylChanges] = useState(0)
  const refocusRef = useRef(false)
  const [askPrinted, setAskPrinted] = useState<Record<LibraryId, string[]>>({ electronic: [], commercial: [] })

  const showToast = (message: string) => setToast({ id: Date.now() + Math.random(), message })
  usePhoneAccess()
  const conflict = useSyncExternalStore(subscribeConflict, currentConflict)

  useEffect(() => {
    if (!toast) return
    const timer = window.setTimeout(() => setToast(null), 4800)
    return () => window.clearTimeout(timer)
  }, [toast])

  // The pressed button went away with the previous library's screens.
  useEffect(() => {
    if (refocusRef.current) document.querySelector<HTMLElement>('[aria-label="Library"] [aria-pressed="true"]')?.focus()
    refocusRef.current = false
  }, [libraryId])

  const switchLibrary = (next: LibraryId) => {
    if (next === libraryId) return
    localStorage.setItem(ACTIVE_LIBRARY_KEY, next)
    setToast(null)
    refocusRef.current = document.activeElement instanceof HTMLButtonElement
    setLibraryId(next)
  }

  const backUp = async (root: string, destination: string) => {
    if (backingUpRef.current) return
    backingUpRef.current = true
    const { label } = LIBRARIES[libraryId]
    const progress = (step: string) => setBackup({ running: true, text: `Backup of ${label}: ${step}` })
    progress('Starting…')
    let unlisten = () => {}
    let message: string
    try {
      unlisten = await onEvent<string>('backup-progress', progress)
      const result = await call<{ copied: number; unchanged: number; removed: number; failed: string[] }>('backup_library', {
        library: libraryId,
        root,
        destination,
      })
      message =
        `Backup of ${label} ${result.failed.length ? 'incomplete' : 'done'}: ${result.copied} copied, ${result.unchanged} unchanged, ${result.removed} moved to Removed` +
        (result.failed.length ? ` | ${result.failed.length} failed, first: ${result.failed[0]}` : '')
    } catch (error) {
      message = `Backup of ${label} failed: ${String(error)}`
    } finally {
      unlisten()
      backingUpRef.current = false
    }
    setBackup({ running: false, text: message })
    showToast(message)
  }

  return (
    <>
      <LibraryScreens
        key={libraryId}
        libraryId={libraryId}
        onSwitch={switchLibrary}
        page={page}
        setPage={setPage}
        undoStack={undoStacks[libraryId]}
        // Bound to this library, so an action that finishes after a switch lands on its own stack.
        setUndoStack={(update) =>
          setUndoStacks((all) => ({ ...all, [libraryId]: update(all[libraryId]) }))
        }
        onToast={showToast}
        backup={backup}
        onBackUp={backUp}
        onDismissBackup={() => setBackup((current) => (current?.running ? current : null))}
        vinylChanges={vinylChanges}
        askPrinted={askPrinted[libraryId]}
        setAskPrinted={(ids) => setAskPrinted((all) => ({ ...all, [libraryId]: ids }))}
        onVinylChanged={() => setVinylChanges((count) => count + 1)}
      />
      {toast && <div className={styles.toast}>{toast.message}</div>}
      {conflict && <ConflictDialog fileName={conflict.fileName} onAnswer={conflict.answer} />}
    </>
  )
}

export default App
