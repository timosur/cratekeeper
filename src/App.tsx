import { convertFileSrc, invoke } from '@tauri-apps/api/core'
import { listen } from '@tauri-apps/api/event'
import { open } from '@tauri-apps/plugin-dialog'
import { openUrl } from '@tauri-apps/plugin-opener'
import { useCallback, useEffect, useMemo, useRef, useState, type CSSProperties } from 'react'
import WaveSurfer from 'wavesurfer.js'
import { drawBands } from './waveform'
import { LibraryPage, type LibraryTrack } from './Library'
import { TrackRow, type SetStatus as RowSetStatus } from './TrackRow'
import { PrintStickers } from './PrintStickers'
import { VinylCollection, VinylPage } from './Vinyl'
import './App.css'

type Page = 'library' | 'sort' | 'duplicates' | 'vinyls' | 'stickers' | 'vinyl' | 'unrated' | 'settings'

type SetStatus = (message: Parameters<RowSetStatus>[0], on?: Page) => void

type TagField = { key: string; value: string }

type TrackInfo = {
  path: string
  file_name: string
  extension: string
  size_bytes: number
  created_epoch: number
  modified_epoch: number
  duration_seconds?: number
  bitrate_kbps?: number
  title?: string
  artist?: string
  album?: string
  genre?: string
  year?: string
  bpm?: string
  musical_key?: string
  rating: number
  tags: TagField[]
}

type ScanResult = {
  tracks: TrackInfo[]
  genres: string[]
  incoming_path: string
}

type MovePlan = {
  target_dir: string
  target_path: string
  rename_candidate: string
  conflict: boolean
}

type ReleaseMatch = {
  title: string
  artist: string
  year: string
  score: string
}

type MoveAction = {
  from_path: string
  to_path: string
}

type DuplicateCopy = { genre: string; year: string; track: TrackInfo }

type RatingAction = { rated: DuplicateCopy; index: number }

type ActionEntry = {
  id: number
  label: string
  detail?: string
  trackPath?: string
  trackName?: string
  at: number
}

const SLOT_COUNT = 9
// rekordbox hot-cue colours (pink, red, orange, yellow, green, aqua, blue, purple) plus white.

type Theme = 'auto' | 'light' | 'dark'
const THEME_STORAGE_KEY = 'theme'
const THEME_LABELS: Record<Theme, string> = { auto: '◐ Auto', light: '☀ Light', dark: '☾ Dark' }
const NEXT_THEME: Record<Theme, Theme> = { auto: 'light', light: 'dark', dark: 'auto' }
const systemDark = window.matchMedia('(prefers-color-scheme: dark)')
const applyTheme = (theme: Theme) => {
  document.documentElement.dataset.theme = theme === 'auto' ? (systemDark.matches ? 'dark' : 'light') : theme
}
const storedTheme = (localStorage.getItem(THEME_STORAGE_KEY) as Theme | null) ?? 'auto'
applyTheme(storedTheme) // before first paint, so light mode never flashes dark

const CUE_COLORS = ['#f870b6', '#ff4d5e', '#ff9a3c', '#f4d23c', '#45d483', '#2fd2d6', '#2f9bff', '#9a6bff', '#d9dde3']

// Jog-wheel ring with level bars sorted low to high; the bars pump while a track plays.
function Logo({ live }: { live: boolean }) {
  return (
    <svg className={`logo${live ? ' live' : ''}`} viewBox="0 0 64 64" width="26" height="26" aria-hidden="true">
      <circle cx="32" cy="32" r="27" fill="none" style={{ stroke: 'var(--logo-ring)' }} strokeWidth="5" />
      <path d="M32 5 A27 27 0 0 1 59 32" fill="none" style={{ stroke: 'var(--deck-blue)' }} strokeWidth="5" strokeLinecap="round" />
      {[14, 20, 26, 32].map((height, idx) => (
        <rect key={height} x={19 + idx * 7} y={45 - height} width="5" height={height} rx="1.5" style={{ fill: 'var(--deck-blue)' }} />
      ))}
    </svg>
  )
}
// Clicking the current star count clears the rating.
function RatingStars({ rating, disabled, onRate }: { rating: number; disabled?: boolean; onRate: (stars: number) => void }) {
  const [hover, setHover] = useState(0)
  return (
    <div className="stars" role="group" aria-label="Rating" onMouseLeave={() => setHover(0)}>
      {[1, 2, 3, 4, 5].map((stars) => (
        <button
          key={stars}
          type="button"
          className={(hover || rating) >= stars ? 'star lit' : 'star'}
          aria-label={`${stars} star${stars > 1 ? 's' : ''}`}
          aria-pressed={rating >= stars}
          disabled={disabled}
          title={
            disabled
              ? 'Ratings can only be saved to MP3 files'
              : stars === 5
                ? '5 stars: goes into Alltime Favs on rekordbox export'
                : undefined
          }
          onMouseEnter={() => setHover(stars)}
          onClick={() => onRate(rating === stars ? 0 : stars)}
        >
          {(hover || rating) >= stars ? '★' : '☆'}
        </button>
      ))}
    </div>
  )
}

const ROOT_STORAGE_KEY = 'libraryRoot'
const BACKUP_STORAGE_KEY = 'backupFolder'

function formatDuration(seconds?: number) {
  if (!seconds || seconds < 0) return '-'
  const total = Math.round(seconds)
  return `${Math.floor(total / 60)}:${String(total % 60).padStart(2, '0')}`
}

function App() {
  const waveRef = useRef<HTMLDivElement | null>(null)
  const wsRef = useRef<WaveSurfer | null>(null)
  const bandsCanvasRef = useRef<HTMLCanvasElement | null>(null)
  const playedRef = useRef<HTMLDivElement | null>(null)
  const [bands, setBands] = useState<Uint8Array | null>(null)
  const [root, setRoot] = useState('')
  const [backupFolder, setBackupFolder] = useState(() => localStorage.getItem(BACKUP_STORAGE_KEY) ?? '')
  // Step of the running backup, e.g. "Copying 3/12"; null when none is running.
  const [backupProgress, setBackupProgress] = useState<string | null>(null)
  const [theme, setTheme] = useState<Theme>(storedTheme)
  const [incomingName, setIncomingName] = useState('00 New')
  const [tracks, setTracks] = useState<TrackInfo[]>([])
  const [genres, setGenres] = useState<string[]>([])
  const [selectedIndex, setSelectedIndex] = useState(0)
  const [search, setSearch] = useState('')
  const [newGenreName, setNewGenreName] = useState('')
  const [sortMode, setSortMode] = useState<'name' | 'genre' | 'created' | 'modified'>('name')
  const [statuses, setStatuses] = useState<Partial<Record<Page, string>>>({})
  const [isLoading, setIsLoading] = useState(true)
  const [isPlaying, setIsPlaying] = useState(false)
  const [audioReady, setAudioReady] = useState(false)
  const [undoStack, setUndoStack] = useState<(MoveAction | RatingAction)[]>([])
  const [actionLog, setActionLog] = useState<ActionEntry[]>([])
  const [toast, setToast] = useState<{ id: number; message: string } | null>(null)
  const [releaseMatches, setReleaseMatches] = useState<ReleaseMatch[]>([])
  const [manualMoveYear, setManualMoveYear] = useState<string | undefined>()
  const [isLookingUpRelease, setIsLookingUpRelease] = useState(false)
  const [page, setPage] = useState<Page>('library')
  // Records sent to the printer but not confirmed yet; kept here so the question survives a screen change.
  const [askPrinted, setAskPrinted] = useState<string[]>([])
  const pageRef = useRef(page)
  pageRef.current = page
  // Each screen has its own last event; work that finishes in the background names its screen.
  const setStatus = useCallback<SetStatus>((message, on = pageRef.current) => {
    setStatuses((all) => ({ ...all, [on]: typeof message === 'string' ? message : message(all[on] ?? '') }))
  }, [])
  const setVinylsStatus = useCallback((message: string) => setStatus(message, 'vinyls'), [setStatus])
  const setStickersStatus = useCallback((message: string) => setStatus(message, 'stickers'), [setStatus])
  const setVinylStatus = useCallback((message: string) => setStatus(message, 'vinyl'), [setStatus])
  const [library, setLibrary] = useState<LibraryTrack[] | null>(null)
  const libraryLoadRef = useRef(0)
  const [duplicates, setDuplicates] = useState<DuplicateCopy[][]>([])
  const [dupeIndex, setDupeIndex] = useState(0)
  const dupeGroup = duplicates[Math.min(dupeIndex, duplicates.length - 1)]
  const [unrated, setUnrated] = useState<DuplicateCopy[]>([])
  const [unratedIndex, setUnratedIndex] = useState(0)
  const unratedPos = Math.min(unratedIndex, unrated.length - 1)
  const unratedCopy = unrated[unratedPos]
  const ratingBusyRef = useRef(false)

  const filteredTracks = useMemo(() => {
    const q = search.trim().toLowerCase()
    const list = tracks.filter((track) => {
      if (!q) return true
      const hay = [
        track.file_name,
        track.title,
        track.artist,
        track.genre,
        track.album,
      ]
        .filter(Boolean)
        .join(' ')
        .toLowerCase()
      return hay.includes(q)
    })

    return list.sort((a, b) => {
      if (sortMode === 'genre') {
        return (a.genre ?? '').localeCompare(b.genre ?? '') || a.file_name.localeCompare(b.file_name)
      }
      if (sortMode === 'created') return b.created_epoch - a.created_epoch || a.file_name.localeCompare(b.file_name)
      if (sortMode === 'modified') return b.modified_epoch - a.modified_epoch || a.file_name.localeCompare(b.file_name)
      return a.file_name.localeCompare(b.file_name)
    })
  }, [tracks, search, sortMode])

  const selectedTrack = filteredTracks[Math.min(selectedIndex, Math.max(filteredTracks.length - 1, 0))]
  const quickSlots = useMemo(
    () => [...genres].sort((a, b) => a.localeCompare(b, undefined, { sensitivity: 'base' })).slice(0, SLOT_COUNT),
    [genres],
  )
  const recentActionByTrack = useMemo(() => {
    const byPath = new Map<string, ActionEntry>()
    for (const entry of actionLog) {
      if (!entry.trackPath) continue
      if (!byPath.has(entry.trackPath)) {
        byPath.set(entry.trackPath, entry)
      }
    }
    return byPath
  }, [actionLog])

  const selectedTrackBadge = selectedTrack ? recentActionByTrack.get(selectedTrack.path) : undefined
  const tagYear = selectedTrack?.year && /^\d{4}$/.test(selectedTrack.year) ? selectedTrack.year : undefined
  const overrideYear = manualMoveYear && /^\d{4}$/.test(manualMoveYear) ? manualMoveYear : undefined
  const moveYear = overrideYear || tagYear
  // Only MP3s can store a rating, so other formats move without one.
  const needsRating = selectedTrack?.extension === 'mp3' && !selectedTrack.rating

  const appendAction = (entry: Omit<ActionEntry, 'id' | 'at'>) => {
    setActionLog((current) => [{ ...entry, id: Date.now() + Math.random(), at: Date.now() }, ...current].slice(0, 80))
  }

  const showToast = (message: string) => {
    setToast({ id: Date.now() + Math.random(), message })
  }

  const fileNameFromPath = (path: string) => path.split('/').pop() || path

  useEffect(() => {
    if (!toast) return
    const timer = window.setTimeout(() => setToast(null), 4800)
    return () => window.clearTimeout(timer)
  }, [toast?.id])

  // Empty `configured` means: use the default root or auto-detect.
  const loadRoot = async (configured: string) => {
    try {
      setIsLoading(true)
      const detected = await invoke<{ root: string; incoming_dir_name: string }>('detect_library_root', {
        root: configured || null,
      })
      if (configured) localStorage.setItem(ROOT_STORAGE_KEY, configured)
      else localStorage.removeItem(ROOT_STORAGE_KEY)
      setRoot(detected.root)
      setAskPrinted([])
      setIncomingName(detected.incoming_dir_name)
      await refresh(detected.root)
    } catch (error) {
      setStatus(String(error))
    } finally {
      setIsLoading(false)
    }
  }

  useEffect(() => {
    void loadRoot(localStorage.getItem(ROOT_STORAGE_KEY) ?? '')
  }, [])

  useEffect(() => {
    localStorage.setItem(THEME_STORAGE_KEY, theme)
    const update = () => applyTheme(theme)
    update()
    systemDark.addEventListener('change', update)
    return () => systemDark.removeEventListener('change', update)
  }, [theme])

  const pickRoot = async () => {
    const dir = await open({ directory: true, defaultPath: root || undefined, title: 'Choose library root' })
    if (typeof dir === 'string') await loadRoot(dir)
  }

  useEffect(() => {
    if (!waveRef.current || !selectedTrack) {
      wsRef.current?.destroy()
      wsRef.current = null
      setAudioReady(false)
      return
    }

    const src = convertFileSrc(selectedTrack.path)
    setAudioReady(false)
    setStatus(`Loading audio: ${selectedTrack.file_name}`, 'sort')

    const ws = WaveSurfer.create({
      container: waveRef.current,
      height: 140,
      // The 3-band canvas underneath draws the waveform; wavesurfer only plays, seeks and shows the cursor.
      waveColor: 'transparent',
      progressColor: 'transparent',
      cursorColor: '#ffffff',
      cursorWidth: 2,
      url: src,
    })

    ws.on('timeupdate', (time) => {
      const duration = ws.getDuration()
      if (playedRef.current) playedRef.current.style.width = duration ? `${(time / duration) * 100}%` : '0'
    })

    ws.on('play', () => setIsPlaying(true))
    ws.on('pause', () => setIsPlaying(false))
    ws.on('finish', () => setIsPlaying(false))
    ws.on('ready', () => {
      setAudioReady(true)
      // Sort stays mounted behind the other screens; it must not start playing there.
      const autoplay = pageRef.current === 'sort'
      setStatus(`Loaded: ${selectedTrack.file_name}${autoplay ? ' (autoplay)' : ''}`, 'sort')
      if (!autoplay) return
      void Promise.resolve(ws.play()).catch((error) => {
        setStatus(`Loaded: ${selectedTrack.file_name}. Autoplay blocked: ${String(error)}`, 'sort')
      })
    })
    ws.on('error', (message) => {
      setAudioReady(false)
      setStatus(
        `Playback failed for ${selectedTrack.file_name}. Check tauri asset protocol scope and file format. ${String(message)}`,
        'sort',
      )
    })

    wsRef.current = ws
    setIsPlaying(false)

    return () => {
      ws.destroy()
      wsRef.current = null
      setAudioReady(false)
    }
  }, [selectedTrack?.path])

  useEffect(() => {
    setBands(null)
    if (playedRef.current) playedRef.current.style.width = '0'
    if (!selectedTrack) return
    let current = true
    invoke<number[]>('track_waveform', { path: selectedTrack.path })
      .then((data) => current && setBands(Uint8Array.from(data)))
      .catch((error) => current && setStatus(String(error), 'sort'))
    return () => {
      current = false
    }
  }, [selectedTrack?.path])

  useEffect(() => {
    const canvas = bandsCanvasRef.current
    if (!canvas) return
    const draw = () => drawBands(canvas, bands ?? new Uint8Array())
    draw()
    const observer = new ResizeObserver(draw)
    observer.observe(canvas)
    return () => observer.disconnect()
  }, [bands])

  useEffect(() => {
    setReleaseMatches([])
    setManualMoveYear(undefined)
  }, [selectedTrack?.path])

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      const tag = (event.target as HTMLElement)?.tagName
      if (tag === 'INPUT' || tag === 'TEXTAREA') return
      if (page !== 'sort') return

      if (event.key === ' ') {
        event.preventDefault()
        wsRef.current?.playPause()
      }

      if (event.key === 'ArrowLeft' || event.key === 'ArrowRight') {
        event.preventDefault()
        wsRef.current?.skip(event.key === 'ArrowLeft' ? -10 : 10)
      }

      if (event.key.toLowerCase() === 'n') {
        event.preventDefault()
        setSelectedIndex((idx) => Math.min(idx + 1, Math.max(filteredTracks.length - 1, 0)))
      }

      if (event.key.toLowerCase() === 'p') {
        event.preventDefault()
        setSelectedIndex((idx) => Math.max(idx - 1, 0))
      }

      if (event.key === 'Enter') {
        event.preventDefault()
        const genre = quickSlots[0]
        if (genre) {
          void moveSelected(genre)
        }
      }

      if (event.key === 'Delete' || event.key === 'Backspace') {
        event.preventDefault()
        void deleteSelected()
      }

      const parsed = Number(event.key)
      if (!event.metaKey && !event.ctrlKey && !Number.isNaN(parsed) && parsed >= 1 && parsed <= 9) {
        event.preventDefault()
        const genre = quickSlots[parsed - 1]
        if (genre) {
          void moveSelected(genre)
        }
      }
    }

    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [filteredTracks.length, quickSlots, selectedTrack, undoStack, moveYear, page])

  const goTo = (next: Page) => {
    // Only one thing plays at a time, whichever screen is showing.
    wsRef.current?.pause()
    document.querySelectorAll('audio').forEach((audio) => audio.pause())
    setPage(next)
    // Coming back later starts with the screen's summary, not an old event.
    if (next !== page) setStatus('')
    // Tracks may have been moved, rated or deleted on another screen.
    if (next === 'library' && page !== 'library') void loadLibrary()
  }

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      const tag = (event.target as HTMLElement)?.tagName
      // The Sort screen's own handler toggles its player; elsewhere Space only stops playback.
      if (event.key === ' ' && page !== 'sort' && tag !== 'INPUT' && tag !== 'TEXTAREA') {
        event.preventDefault()
        document.querySelectorAll('audio').forEach((audio) => audio.pause())
        return
      }
      if (!(event.metaKey || event.ctrlKey)) {
        // Ignore key repeat: a held key would rate one track after the other.
        if (page === 'unrated' && !event.repeat && /^[1-5]$/.test(event.key)) void rateUnrated(Number(event.key))
        return
      }
      if (event.key.toLowerCase() === 'z' && tag !== 'INPUT' && tag !== 'TEXTAREA') {
        event.preventDefault()
        void undoLastMove()
        return
      }
      const target = ({ '1': 'library', '2': 'sort', '3': 'duplicates', '4': 'unrated', '5': 'vinyls', '6': 'vinyl', ',': 'settings' } as const)[
        event.key as '1' | '2' | '3' | '4' | '5' | '6' | ','
      ]
      if (!target) return
      event.preventDefault()
      goTo(target)
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [page, undoStack, unratedCopy, unratedPos])

  const refresh = async (rootPath = root) => {
    const result = await invoke<ScanResult>('scan_library', { request: { root: rootPath } })
    setTracks(result.tracks)
    setGenres(result.genres)
    setSelectedIndex(0)
    void loadLibrary(rootPath)
    void loadUnrated(rootPath)
    await loadDuplicates(rootPath)
  }

  const rescan = async () => {
    setStatus('Rescanning…')
    try {
      await refresh()
      setStatus('')
    } catch (error) {
      setStatus(String(error))
    }
  }

  const loadLibrary = async (rootPath = root) => {
    const load = ++libraryLoadRef.current
    try {
      const found = await invoke<LibraryTrack[]>('library_mp3s', { request: { root: rootPath } })
      // A newer load or a delete makes this answer outdated.
      if (load === libraryLoadRef.current) setLibrary(found)
    } catch (error) {
      setStatus(`Reading the library failed: ${String(error)}`, 'library')
    }
  }

  const deleteLibraryTrack = async (path: string) => {
    const name = fileNameFromPath(path)
    try {
      const trashTarget = trashPathFor(path)
      const result = await invoke<{ status: string; moved_to?: string }>('execute_move', {
        request: { source_path: path, target_path: trashTarget, rename_candidate: trashTarget, conflict: false },
      })
      const movedTo = result.moved_to
      if (!movedTo) throw new Error(`Trash move returned: ${result.status}`)
      setUndoStack((stack) => [{ from_path: movedTo, to_path: path }, ...stack].slice(0, 100))
      setLibrary((current) => current && current.filter((entry) => entry.track.path !== path))
      setTracks((current) => current.filter((track) => track.path !== path))
      appendAction({ label: 'Moved to Trash', detail: movedTo, trackPath: path, trackName: name })
      showToast(`Moved to trash: ${name}`)
      setStatus(`Moved to trash: ${name}`)
      void loadLibrary()
      void loadUnrated()
      void loadDuplicates()
    } catch (error) {
      const message = `Delete failed: ${String(error)}`
      showToast(message)
      setStatus(message)
    }
  }

  const loadUnrated = async (rootPath = root) => {
    try {
      setUnrated(await invoke<DuplicateCopy[]>('find_unrated', { request: { root: rootPath } }))
    } catch (error) {
      setStatus(`Missing rating check failed: ${String(error)}`, 'unrated')
    }
  }

  // The rated track leaves the list, so the next one moves into its place.
  const rateUnrated = async (stars: number) => {
    if (!unratedCopy || ratingBusyRef.current) return
    const { path, file_name, title } = unratedCopy.track
    ratingBusyRef.current = true
    try {
      await invoke('set_track_rating', { request: { path, stars } })
      setUnrated((current) => current.filter((copy) => copy.track.path !== path))
      setUnratedIndex(unratedPos)
      setUndoStack((stack) => [{ rated: unratedCopy, index: unratedPos }, ...stack].slice(0, 100))
      setStatus(`Rated ${title || file_name}: ${stars} star${stars > 1 ? 's' : ''}`)
    } catch (error) {
      showToast(String(error))
      setStatus(String(error))
    } finally {
      ratingBusyRef.current = false
    }
  }

  const loadDuplicates = async (rootPath = root) => {
    try {
      const groups = await invoke<DuplicateCopy[][]>('find_duplicates', { request: { root: rootPath } })
      setDuplicates(groups)
      return groups
    } catch (error) {
      setStatus(`Duplicate check failed: ${String(error)}`, 'duplicates')
      return undefined
    }
  }

  // Exports copy duplicates into rekordbox as they are, so that is when to point at them.
  const warnDuplicates = () => {
    if (duplicates.length)
      showToast(`${duplicates.length} duplicate track${duplicates.length > 1 ? 's' : ''} were exported as is. Resolve them under Duplicates (⌘3).`)
  }

  // Unique name in _BACKUP_ORGANIZE/_TRASH so the move never conflicts and undo can restore it.
  const trashPathFor = (path: string) => {
    const name = fileNameFromPath(path)
    const dotIndex = name.lastIndexOf('.')
    const uniqueName =
      dotIndex > 0 ? `${name.slice(0, dotIndex)} (${Date.now()})${name.slice(dotIndex)}` : `${name} (${Date.now()})`
    return `${root}/_BACKUP_ORGANIZE/_TRASH/${uniqueName}`
  }

  // Keeps one copy and trashes the rest; with targetGenre the kept copy then moves to targetGenre/year.
  const keepDuplicate = async (group: DuplicateCopy[], keep: DuplicateCopy, targetGenre?: string) => {
    document.querySelectorAll('audio').forEach((audio) => audio.pause())
    try {
      for (const copy of group) {
        if (copy === keep) continue
        const trashTarget = trashPathFor(copy.track.path)
        const result = await invoke<{ status: string; moved_to?: string }>('execute_move', {
          request: { source_path: copy.track.path, target_path: trashTarget, rename_candidate: trashTarget, conflict: false },
        })
        const movedTo = result.moved_to
        if (movedTo) setUndoStack((stack) => [{ from_path: movedTo, to_path: copy.track.path }, ...stack].slice(0, 100))
      }
      const name = keep.track.title || keep.track.file_name
      const trashed = group.length - 1
      let keptIn = `${keep.genre}/${keep.year}`
      if (targetGenre) {
        const plan = await invoke<MovePlan>('plan_move', {
          request: { root, source_path: keep.track.path, target_genre: targetGenre, year: keep.year },
        })
        const result = await invoke<{ status: string; moved_to?: string }>('execute_move', {
          request: {
            source_path: keep.track.path,
            target_path: plan.target_path,
            rename_candidate: plan.rename_candidate,
            conflict: plan.conflict,
            // Never overwrite: a same-named file there is a different case spelling, keep both.
            decision: plan.conflict ? 'rename' : undefined,
          },
        })
        const movedTo = result.moved_to
        if (movedTo) setUndoStack((stack) => [{ from_path: movedTo, to_path: keep.track.path }, ...stack].slice(0, 100))
        keptIn = `${targetGenre}/${keep.year}`
      }
      appendAction({ label: 'Duplicate resolved', detail: `kept ${keptIn}`, trackPath: keep.track.path, trackName: name })
      const left = (await loadDuplicates())?.length
      const message =
        `Resolved: ${name} ${targetGenre ? 'moved to' : 'kept in'} ${keptIn}, ${trashed} cop${trashed > 1 ? 'ies' : 'y'} moved to trash` +
        (left === undefined ? '' : left ? ` · ${left} left` : ' · all duplicates resolved')
      showToast(message)
      setStatus(message)
    } catch (error) {
      const message = `Resolving duplicate failed: ${String(error)}`
      showToast(message)
      setStatus(message)
      await loadDuplicates()
    } finally {
      // The trashed or moved copies may have been listed as unrated.
      void loadUnrated()
    }
  }

  const moveSelected = async (targetGenre: string) => {
    if (!selectedTrack) return
    const genre = targetGenre.trim()
    if (!genre) {
      setStatus('Choose a target genre first.')
      return
    }
    if (!moveYear) {
      setStatus('A four-digit move year is required to move this track.')
      return
    }
    if (needsRating) {
      setStatus('Rate the track before moving it.')
      return
    }

    try {
      if (!genres.some((entry) => entry.toLowerCase() === genre.toLowerCase())) {
        setStatus(`Genre does not exist: ${genre}. Use Create Genre first.`)
        return
      }

      const plan = await invoke<MovePlan>('plan_move', {
        request: {
          root,
          source_path: selectedTrack.path,
          target_genre: genre,
          year: moveYear,
        },
      })

      let decision: 'skip' | 'overwrite' | 'rename' | undefined
      if (plan.conflict) {
        const answer = window.prompt(
          `Konflikt fuer ${selectedTrack.file_name}\n[s]kip | [r]ename | [o]verwrite`,
          'r',
        )
        const normalized = (answer ?? 's').trim().toLowerCase()
        if (normalized.startsWith('o')) decision = 'overwrite'
        else if (normalized.startsWith('r')) decision = 'rename'
        else decision = 'skip'
      }

      const result = await invoke<{ status: string; moved_to?: string }>('execute_move', {
        request: {
          source_path: selectedTrack.path,
          target_path: plan.target_path,
          rename_candidate: plan.rename_candidate,
          conflict: plan.conflict,
          decision,
        },
      })

      if (result.status === 'skipped') {
        appendAction({
          label: 'Skipped',
          trackPath: selectedTrack.path,
          trackName: selectedTrack.file_name,
        })
        showToast(`Skipped: ${selectedTrack.file_name}`)
        setStatus(`Skipped: ${selectedTrack.file_name}`)
        return
      }

      if (result.moved_to) {
        const movedTo = result.moved_to
        setUndoStack((stack) => [{ from_path: movedTo, to_path: selectedTrack.path }, ...stack].slice(0, 100))
      }

      appendAction({
        label: 'Moved to Genre',
        detail: genre,
        trackPath: selectedTrack.path,
        trackName: selectedTrack.file_name,
      })
      showToast(`Moved: ${selectedTrack.file_name} -> ${genre}`)
      setTracks((current) => current.filter((track) => track.path !== selectedTrack.path))
      setStatus(`Moved: ${selectedTrack.file_name} -> ${genre}`)
      // The file may now sit next to a same-named copy in another genre.
      void loadDuplicates()
    } catch (error) {
      setStatus(String(error))
    }
  }

  const lookupReleaseYear = async () => {
    if (!selectedTrack) return
    const artist = selectedTrack.artist?.trim() || ''
    const title = selectedTrack.title?.trim() || ''
    const googleFallback = async (reason: string) => {
      const name = [artist, title || selectedTrack.file_name.replace(/\.[^.]+$/, '')].filter(Boolean).join(' - ')
      await openUrl(`https://www.google.com/search?q=${encodeURIComponent(`${name} release year`)}`)
      setStatus(`${reason} Opened Google search.`, 'sort')
    }
    setReleaseMatches([])
    // MusicBrainz needs both tags; without them Google is the only useful search.
    if (!artist || !title) {
      await googleFallback('No artist or title tag for MusicBrainz.')
      return
    }
    setIsLookingUpRelease(true)
    const unlisten = await listen<string>('release-lookup-progress', (event) => setStatus(event.payload, 'sort'))
    try {
      const matches = await invoke<ReleaseMatch[]>('lookup_release_year', { request: { artist, title } })
      setReleaseMatches(matches)
      if (matches.length) setStatus(`Found ${matches.length} MusicBrainz matches. Choose one.`, 'sort')
      else await googleFallback('No dated MusicBrainz matches found.')
    } catch (error) {
      await googleFallback(`MusicBrainz lookup failed (${String(error)}).`)
    } finally {
      unlisten()
      setIsLookingUpRelease(false)
    }
  }

  const undoLastMove = async () => {
    const [last, ...rest] = undoStack
    if (!last) {
      setStatus('Nothing to undo.')
      return
    }
    try {
      if ('rated' in last) {
        const { rated, index } = last
        await invoke('set_track_rating', { request: { path: rated.track.path, stars: 0 } })
        setUndoStack(rest)
        setUnrated((current) => {
          const others = current.filter((copy) => copy.track.path !== rated.track.path)
          return [...others.slice(0, index), rated, ...others.slice(index)]
        })
        setUnratedIndex(index)
        if (page === 'library') void loadLibrary()
        const message = `Undo: rating of ${rated.track.title || rated.track.file_name} removed`
        showToast(message)
        setStatus(message)
        return
      }
      const restoredName = fileNameFromPath(last.to_path)
      await invoke('undo_move', { request: last })
      setUndoStack(rest)
      await refresh()
      appendAction({
        label: 'Undone',
        detail: 'restored to incoming',
        trackPath: last.to_path,
        trackName: restoredName,
      })
      showToast(`Undo: ${restoredName}`)
      setStatus(`Undo: ${restoredName} restored`)
    } catch (error) {
      setStatus(String(error))
    }
  }

  const deleteSelected = async () => {
    if (!selectedTrack) return

    try {
      wsRef.current?.pause()
      wsRef.current?.destroy()
      wsRef.current = null
      setIsPlaying(false)
      setAudioReady(false)

      const trashTarget = trashPathFor(selectedTrack.path)

      showToast(`Moving to trash: ${selectedTrack.file_name}`)
      const result = await invoke<{ status: string; moved_to?: string }>('execute_move', {
        request: {
          source_path: selectedTrack.path,
          target_path: trashTarget,
          rename_candidate: trashTarget,
          conflict: false,
        },
      })

      if (result.status !== 'moved') {
        throw new Error(`Trash move returned: ${result.status}`)
      }
      const movedTo = result.moved_to
      if (movedTo) {
        setUndoStack((stack) => [{ from_path: movedTo, to_path: selectedTrack.path }, ...stack].slice(0, 100))
      }

      appendAction({
        label: 'Moved to Trash',
        detail: result.moved_to || 'via delete action',
        trackPath: selectedTrack.path,
        trackName: selectedTrack.file_name,
      })
      showToast(`Moved to trash: ${selectedTrack.file_name}`)
      setTracks((current) => current.filter((track) => track.path !== selectedTrack.path))
      setStatus(`Moved to trash: ${selectedTrack.file_name}`)
    } catch (error) {
      const message = `Delete failed: ${String(error)}`
      showToast(message)
      setStatus(message)
    }
  }

  const createGenreFromInput = async () => {
    const genre = newGenreName.trim()
    if (!genre) {
      setStatus('Type a new genre name first.')
      return
    }

    if (genres.some((entry) => entry.toLowerCase() === genre.toLowerCase())) {
      setStatus(`Genre already exists: ${genre}`)
      return
    }

    try {
      await invoke('create_genre', { request: { root, genre } })
      setGenres((current) => [...current, genre].sort((a, b) => a.localeCompare(b, undefined, { sensitivity: 'base' })))
      appendAction({ label: 'Genre created', detail: genre })
      showToast(`Created genre: ${genre}`)
      setNewGenreName('')
      setStatus(`Created genre: ${genre}`)
    } catch (error) {
      setStatus(String(error))
    }
  }

  const exportXml = async () => {
    try {
      const outputPath = `${root}/rekordbox.xml`
      const result = await invoke<{ folder_count: number; playlist_count: number; track_count: number; output_path: string }>(
        'export_rekordbox_xml',
        {
          request: { root, output_path: outputPath },
        },
      )
      setStatus(
        `XML exported: ${result.output_path} (${result.folder_count} folders, ${result.playlist_count} playlists, ${result.track_count} tracks)`,
      )
      warnDuplicates()
    } catch (error) {
      setStatus(String(error))
    }
  }

  const rateSelected = async (stars: number) => {
    if (!selectedTrack) return
    const path = selectedTrack.path
    try {
      await invoke('set_track_rating', { request: { path, stars } })
      setTracks((current) => current.map((track) => (track.path === path ? { ...track, rating: stars } : track)))
      setStatus(stars ? `Rated ${fileNameFromPath(path)}: ${stars} star${stars > 1 ? 's' : ''}` : `Cleared rating: ${fileNameFromPath(path)}`)
    } catch (error) {
      setStatus(String(error))
    }
  }

  const exportDb = async () => {
    try {
      const result = await invoke<{
        playlist_count: number
        added_count: number
        existing_count: number
        deleted_count: number
        relocated_count: number
        removed_count: number
        favorite_count: number
        refused: string[]
      }>('export_rekordbox_db', { request: { root } })
      setStatus(
        `rekordbox DB updated: ${result.added_count} added, ${result.existing_count} already there, ${result.playlist_count} playlists, ${result.favorite_count} alltime favs, ${result.deleted_count} stale playlists deleted, ${result.relocated_count} moved tracks relocated, ${result.removed_count} missing tracks removed` +
          (result.refused.length ? ` | refused: ${result.refused.join('; ')}` : ''),
      )
      warnDuplicates()
    } catch (error) {
      setStatus(String(error))
    }
  }

  const pickBackupFolder = async () => {
    const dir = await open({ directory: true, defaultPath: backupFolder || '/Volumes', title: 'Choose a folder on your NAS file share' })
    if (typeof dir !== 'string') return ''
    localStorage.setItem(BACKUP_STORAGE_KEY, dir)
    setBackupFolder(dir)
    return dir
  }

  const backUp = async () => {
    const destination = backupFolder || (await pickBackupFolder())
    if (!destination) return
    setBackupProgress('Starting…')
    const unlisten = await listen<string>('backup-progress', (event) => setBackupProgress(event.payload))
    let message: string
    try {
      const result = await invoke<{ copied: number; unchanged: number; removed: number; failed: string[] }>('backup_library', {
        root,
        destination,
      })
      message =
        `Backup ${result.failed.length ? 'incomplete' : 'done'}: ${result.copied} copied, ${result.unchanged} unchanged, ${result.removed} moved to Removed` +
        (result.failed.length ? ` | ${result.failed.length} failed, first: ${result.failed[0]}` : '')
    } catch (error) {
      message = `Backup failed: ${String(error)}`
    } finally {
      unlisten()
      setBackupProgress(null)
    }
    showToast(message)
    setStatus(message)
  }

  // What the status bar shows while the screen has no event to report.
  const statusSummary = () => {
    const count = (n: number, noun: string) => `${n} ${noun}${n === 1 ? '' : 's'}`
    if (page === 'vinyl') return 'Search Discogs or open a draft'
    if (page === 'settings') return 'Folders are remembered on this Mac'
    if (isLoading || !library) return root || isLoading ? 'Reading the library…' : 'No library folder. Choose one under Settings (⌘,).'
    if (page === 'sort') return tracks.length ? `${count(tracks.length, 'track')} to sort in ${incomingName}` : `Nothing to sort in ${incomingName}`
    if (page === 'duplicates') return duplicates.length ? `${count(duplicates.length, 'duplicate')} to resolve` : 'No duplicates'
    if (page === 'unrated') return unrated.length ? `${count(unrated.length, 'track')} to rate` : 'No missing ratings'
    if (page === 'vinyls' || page === 'stickers') {
      const ids = library.flatMap((entry) => entry.track.file_name.match(/^\[VINYL (\d{6})-/)?.[1] ?? [])
      return `${count(new Set(ids).size, 'record')}, ${count(ids.length, 'vinyl track')}`
    }
    const incoming = library.filter((entry) => entry.location.split('/')[0] === incomingName).length
    return `${count(library.length, 'MP3')}: ${library.length - incoming} sorted, ${incoming} in ${incomingName}`
  }

  return (
    <main className="app-shell">
      <header className="topbar">
        <div className="brand">
          <Logo live={isPlaying} />
          <h1>Cratekeeper</h1>
        </div>
        <div className="top-actions">
          <button
            type="button"
            className="ghost"
            onClick={() => setTheme(NEXT_THEME[theme])}
            title="Appearance: Auto follows macOS"
            aria-label={`Appearance: ${theme}`}
          >
            {THEME_LABELS[theme]}
          </button>
          <button type="button" className="ghost" onClick={() => void rescan()} disabled={isLoading}>
            Rescan
          </button>
          <button type="button" className="ghost" onClick={() => void exportXml()}>
            Export XML
          </button>
          <button
            type="button"
            className="primary backup-button"
            onClick={() => void backUp()}
            disabled={!root || backupProgress !== null}
            aria-busy={backupProgress !== null}
            title={backupFolder ? `Copy new and changed files to ${backupFolder}` : 'Choose a backup folder and copy the library to it'}
          >
            <svg viewBox="0 0 16 16" aria-hidden="true">
              <path d={backupProgress === null ? 'M8 10V2.5M5 5.5l3-3 3 3M2.5 9.5v4h11v-4' : 'M8 2.5A5.5 5.5 0 1 1 2.5 8'} />
            </svg>
            {backupProgress === null ? 'Back up' : 'Backing up…'}
          </button>
          <button
            type="button"
            className="primary"
            onClick={() => void exportDb()}
            title="Close rekordbox first; reload the library in rbxport afterwards"
          >
            Write to Rekordbox DB
          </button>
        </div>
      </header>

      <div className="workspace">
      <nav className="side-nav" aria-label="Screens">
        <button
          type="button"
          className={page === 'library' ? 'active' : ''}
          aria-current={page === 'library' ? 'page' : undefined}
          title="Library (⌘1)"
          onClick={() => goTo('library')}
        >
          <svg viewBox="0 0 16 16" aria-hidden="true">
            <path d="M3 2.5v11M6.5 2.5v11M9.5 3l3.5 10.2" />
          </svg>
          <span>Library</span>
          <kbd>⌘1</kbd>
        </button>
        <button
          type="button"
          className={page === 'sort' ? 'active' : ''}
          aria-current={page === 'sort' ? 'page' : undefined}
          title="Sort (⌘2)"
          onClick={() => goTo('sort')}
        >
          <svg viewBox="0 0 16 16" aria-hidden="true">
            <path d="M2.5 3.5h11M2.5 8h7M2.5 12.5h4M12 7v6.5M9.8 11.3 12 13.5l2.2-2.2" />
          </svg>
          <span>Sort</span>
          <kbd>⌘2</kbd>
        </button>
        <button
          type="button"
          className={page === 'duplicates' ? 'active' : ''}
          aria-current={page === 'duplicates' ? 'page' : undefined}
          title="Duplicates (⌘3)"
          onClick={() => goTo('duplicates')}
        >
          <svg viewBox="0 0 16 16" aria-hidden="true">
            <path d="M5.5 5.5h8v8h-8zM10.5 5.5v-3h-8v8h3" />
          </svg>
          <span>Duplicates</span>
          <kbd>⌘3</kbd>
          {duplicates.length > 0 && <span className="nav-badge" aria-label={`${duplicates.length} to resolve`}>{duplicates.length}</span>}
        </button>
        <button
          type="button"
          className={page === 'unrated' ? 'active' : ''}
          aria-current={page === 'unrated' ? 'page' : undefined}
          title="Missing ratings (⌘4)"
          onClick={() => goTo('unrated')}
        >
          <svg viewBox="0 0 16 16" aria-hidden="true">
            <path d="M8 2.2l1.8 3.7 4 .6-2.9 2.8.7 4L8 11.4l-3.6 1.9.7-4L2.2 6.5l4-.6z" />
          </svg>
          <span>Unrated</span>
          <kbd>⌘4</kbd>
          {unrated.length > 0 && <span className="nav-badge" aria-label={`${unrated.length} to rate`}>{unrated.length}</span>}
        </button>
        <button
          type="button"
          className={page === 'vinyls' || page === 'stickers' ? 'active' : ''}
          aria-current={page === 'vinyls' || page === 'stickers' ? 'page' : undefined}
          title="Vinyls (⌘5)"
          onClick={() => goTo('vinyls')}
        >
          <svg viewBox="0 0 16 16" aria-hidden="true">
            <circle cx="8" cy="8" r="5.5" />
            <circle cx="8" cy="8" r="1.5" />
          </svg>
          <span>Vinyls</span>
          <kbd>⌘5</kbd>
        </button>
        <button
          type="button"
          className={page === 'vinyl' ? 'active' : ''}
          aria-current={page === 'vinyl' ? 'page' : undefined}
          title="Add vinyl (⌘6)"
          onClick={() => goTo('vinyl')}
        >
          <svg viewBox="0 0 16 16" aria-hidden="true">
            <circle cx="8" cy="8" r="5.5" />
            <path d="M8 5.5v5M5.5 8h5" />
          </svg>
          <span>Add vinyl</span>
          <kbd>⌘6</kbd>
        </button>
        <button
          type="button"
          className={page === 'settings' ? 'active' : ''}
          aria-current={page === 'settings' ? 'page' : undefined}
          title="Settings (⌘,)"
          onClick={() => goTo('settings')}
        >
          <svg viewBox="0 0 16 16" aria-hidden="true">
            <path d="M2.5 5h5M11.5 5h2M2.5 11h2M8.5 11h5" />
            <circle cx="9.5" cy="5" r="2" />
            <circle cx="6.5" cy="11" r="2" />
          </svg>
          <span>Settings</span>
          <kbd>⌘,</kbd>
        </button>
      </nav>
      {page === 'library' && (
        <LibraryPage tracks={library} setStatus={setStatus} onDelete={(path) => void deleteLibraryTrack(path)} />
      )}
      {page === 'vinyls' && (
        <VinylCollection root={root} setStatus={setVinylsStatus} onAdd={() => goTo('vinyl')} onPrint={() => goTo('stickers')} onChanged={() => void refresh()} />
      )}
      {page === 'stickers' && <PrintStickers root={root} setStatus={setStickersStatus} askPrinted={askPrinted} setAskPrinted={setAskPrinted} />}
      {page === 'vinyl' && <VinylPage root={root} setStatus={setVinylStatus} onFinished={() => void refresh()} />}
      {page === 'settings' && (
        <section className="dupes-page">
          <div className="dupes-head">
            <h2>Settings</h2>
          </div>
          <article className="dupe-card settings-card">
            <header>
              <div>
                <h3>Library folder</h3>
                <p>
                  Holds your genre folders and the incoming folder, <code>00 New</code> or <code>00_NEW_IN</code>.
                </p>
                <code className="settings-path">{root || 'Not set'}</code>
              </div>
              <button type="button" aria-label="Choose library folder" onClick={() => void pickRoot()} disabled={isLoading}>
                Choose…
              </button>
            </header>
            <header>
              <div>
                <h3>Backup folder</h3>
                <p>A folder on your NAS. Connect the file share in Finder first (⌘K).</p>
                <code className="settings-path">{backupFolder || 'Not set'}</code>
              </div>
              <button type="button" aria-label="Choose backup folder" onClick={() => void pickBackupFolder()} disabled={backupProgress !== null}>
                Choose…
              </button>
            </header>
          </article>
        </section>
      )}
      {page === 'duplicates' && (
        <section className="dupes-page">
          <div className="dupes-head">
            <h2>Duplicates</h2>
            <p>
              {duplicates.length
                ? `${duplicates.length} track${duplicates.length > 1 ? 's are' : ' is'} in more than one Genre/Year folder. Listen and keep the right one; the other copies go to _BACKUP_ORGANIZE/_TRASH (⌘Z restores).`
                : 'No duplicates. Every file name exists in only one Genre/Year folder.'}
            </p>
          </div>
          {dupeGroup && (
            <article className="dupe-card">
              <header>
                <div>
                  <h3>{dupeGroup[0].track.title || dupeGroup[0].track.file_name}</h3>
                  <p>{dupeGroup[0].track.artist || 'Unknown artist'}</p>
                </div>
                <nav className="dupe-pager" aria-label="Duplicates">
                  <button type="button" aria-label="Previous duplicate" disabled={dupeIndex <= 0} onClick={() => setDupeIndex((idx) => Math.max(idx - 1, 0))}>
                    ◀
                  </button>
                  <span>
                    {Math.min(dupeIndex, duplicates.length - 1) + 1} / {duplicates.length}
                  </span>
                  <button
                    type="button"
                    aria-label="Next duplicate"
                    disabled={dupeIndex >= duplicates.length - 1}
                    onClick={() => setDupeIndex((idx) => Math.min(idx + 1, duplicates.length - 1))}
                  >
                    ▶
                  </button>
                </nav>
              </header>
              <ul>
                {dupeGroup.map((copy) => (
                  <TrackRow
                    setStatus={setStatus}
                    key={copy.track.path}
                    path={copy.track.path}
                    label={`${copy.genre} ${copy.year}`}
                    info={
                    <div className="dupe-info">
                      <div className="dupe-where">
                        <strong>{copy.genre}</strong>
                        <span>{copy.year}</span>
                      </div>
                      <div className="dupe-facts">
                        <span>{copy.track.bpm || '---'} BPM</span>
                        <span>{copy.track.musical_key || '--'}</span>
                        <span>{formatDuration(copy.track.duration_seconds)}</span>
                        <span>{copy.track.bitrate_kbps ? `${copy.track.bitrate_kbps} kbps` : '-'}</span>
                        <span className="stars-readonly" aria-label={`${copy.track.rating} of 5 stars`}>
                          {'★'.repeat(copy.track.rating)}
                          <span>{'★'.repeat(5 - copy.track.rating)}</span>
                        </span>
                      </div>
                    </div>
                    }
                    action={
                      <button type="button" className="primary dupe-keep" title={`Keep ${copy.genre}/${copy.year}`} onClick={() => void keepDuplicate(dupeGroup, copy)}>
                        Keep {copy.genre}
                      </button>
                    }
                  />
                ))}
              </ul>
              <footer className="dupe-other">
                <span>None of these genres?</span>
                <select
                  aria-label="Move to another genre"
                  title="Keeps the highest-bitrate copy, moves it to this genre (same year) and trashes the others"
                  value=""
                  onChange={(event) => {
                    const best = [...dupeGroup].sort((a, b) => (b.track.bitrate_kbps ?? 0) - (a.track.bitrate_kbps ?? 0))[0]
                    if (event.target.value) void keepDuplicate(dupeGroup, best, event.target.value)
                  }}
                >
                  <option value="">Move to…</option>
                  {genres
                    .filter((genre) => !dupeGroup.some((copy) => copy.genre === genre))
                    .map((genre) => (
                      <option key={genre} value={genre}>
                        {genre}
                      </option>
                    ))}
                </select>
              </footer>
            </article>
          )}
        </section>
      )}
      {page === 'unrated' && (
        <section className="dupes-page">
          <div className="dupes-head">
            <h2>Missing ratings</h2>
            <p>
              {unrated.length
                ? `${unrated.length} sorted MP3${unrated.length > 1 ? 's have' : ' has'} no star rating. Listen and click the stars or press 1–5; the next track follows (⌘Z takes a rating back).`
                : 'No missing ratings. Every sorted MP3 has stars.'}
            </p>
          </div>
          {unratedCopy && (
            <article className="dupe-card">
              <header>
                <div>
                  <h3>{unratedCopy.track.title || unratedCopy.track.file_name}</h3>
                  <p>{unratedCopy.track.artist || 'Unknown artist'}</p>
                </div>
                <nav className="dupe-pager" aria-label="Unrated tracks">
                  <button type="button" aria-label="Previous unrated track" disabled={unratedPos <= 0} onClick={() => setUnratedIndex(unratedPos - 1)}>
                    ◀
                  </button>
                  <span>
                    {unratedPos + 1} / {unrated.length}
                  </span>
                  <button
                    type="button"
                    aria-label="Next unrated track"
                    disabled={unratedPos >= unrated.length - 1}
                    onClick={() => setUnratedIndex(unratedPos + 1)}
                  >
                    ▶
                  </button>
                </nav>
              </header>
              <ul>
                <TrackRow
                  setStatus={setStatus}
                  key={unratedCopy.track.path}
                  path={unratedCopy.track.path}
                  label={unratedCopy.track.title || unratedCopy.track.file_name}
                  info={
                    <div className="dupe-info">
                      <div className="dupe-where">
                        <strong>{unratedCopy.genre}</strong>
                        <span>{unratedCopy.year}</span>
                      </div>
                      <div className="dupe-facts">
                        <span>{unratedCopy.track.bpm || '---'} BPM</span>
                        <span>{unratedCopy.track.musical_key || '--'}</span>
                        <span>{formatDuration(unratedCopy.track.duration_seconds)}</span>
                      </div>
                    </div>
                  }
                  action={<RatingStars rating={0} onRate={(stars) => void rateUnrated(stars)} />}
                />
              </ul>
            </article>
          )}
        </section>
      )}
      <section className="grid" hidden={page !== 'sort'}>
        <aside className="panel list-panel">
          <div className="list-controls">
            <input
              value={search}
              onChange={(event) => {
                setSearch(event.target.value)
                setSelectedIndex(0)
              }}
              placeholder="Filter tracks (name/tag)"
            />
            <select value={sortMode} onChange={(event) => setSortMode(event.target.value as typeof sortMode)}>
              <option value="name">Name</option>
              <option value="genre">Genre</option>
              <option value="created">Newest added</option>
              <option value="modified">Newest modified</option>
            </select>
          </div>
          <div className="count">
            <span>Incoming</span>
            <strong>{filteredTracks.length}</strong>
          </div>
          <ul className="track-list">
            {filteredTracks.map((track, idx) => (
              <li
                key={track.path}
                className={idx === selectedIndex ? 'selected' : ''}
                onClick={() => setSelectedIndex(idx)}
              >
                <div className="track-text">
                  <strong>{track.title || track.file_name}</strong>
                  <span>{track.artist || 'Unknown artist'}</span>
                </div>
                <div className="track-readout">
                  {track.year && /^\d{4}$/.test(track.year) && <span>{track.year}</span>}
                  <span>{formatDuration(track.duration_seconds)}</span>
                </div>
                {recentActionByTrack.get(track.path) && (
                  <span className="action-badge">{recentActionByTrack.get(track.path)?.label}</span>
                )}
              </li>
            ))}
          </ul>
        </aside>

        <section className="panel player-panel">
          <div className="deck-head">
            <div>
              <h2>{selectedTrack ? selectedTrack.title || selectedTrack.file_name : 'No track loaded'}</h2>
              <p>{selectedTrack ? selectedTrack.artist || 'Unknown artist' : 'Drop tracks into the incoming folder and rescan'}</p>
            </div>
            {selectedTrackBadge && <span className="action-badge">{selectedTrackBadge.label}</span>}
          </div>
          <dl className="readout">
            <div>
              <dt>BPM</dt>
              <dd className={selectedTrack?.bpm ? '' : 'empty'}>{selectedTrack?.bpm || '---'}</dd>
            </div>
            <div>
              <dt>Key</dt>
              <dd className={selectedTrack?.musical_key ? '' : 'empty'}>{selectedTrack?.musical_key || '--'}</dd>
            </div>
            <div>
              <dt>Time</dt>
              <dd className={selectedTrack?.duration_seconds ? '' : 'empty'}>{formatDuration(selectedTrack?.duration_seconds)}</dd>
            </div>
            <div>
              <dt>Year</dt>
              <dd className={moveYear ? 'accent' : 'empty'}>{moveYear || '----'}</dd>
            </div>
            <div>
              <dt>Tag genre</dt>
              <dd className={selectedTrack?.genre ? '' : 'empty'}>{selectedTrack?.genre || '--'}</dd>
            </div>
          </dl>
          <div className="wave">
            <canvas ref={bandsCanvasRef} className="wave-bands" />
            <div ref={playedRef} className="wave-played" />
            <div ref={waveRef} className="wave-player" />
          </div>
          <div className="transport">
            <button
              type="button"
              className="primary play"
              onClick={() => wsRef.current?.playPause()}
              disabled={!selectedTrack || !audioReady}
            >
              {isPlaying ? '❚❚ Pause' : '▶ Play'}
            </button>
            <button type="button" aria-label="Previous track" onClick={() => setSelectedIndex((idx) => Math.max(idx - 1, 0))}>
              ◀◀
            </button>
            <button
              type="button"
              aria-label="Next track"
              onClick={() => setSelectedIndex((idx) => Math.min(idx + 1, Math.max(filteredTracks.length - 1, 0)))}
            >
              ▶▶
            </button>
            <div className="hotkeys">
              <span><kbd>Space</kbd> play</span>
              <span><kbd>←</kbd><kbd>→</kbd> seek</span>
              <span><kbd>N</kbd><kbd>P</kbd> next/prev</span>
              <span><kbd>1</kbd>–<kbd>9</kbd> move</span>
              <span><kbd>Del</kbd> delete</span>
              <span><kbd>⌘Z</kbd> undo</span>
            </div>
          </div>

          {selectedTrack && (
            <div className="tag-strip">
              <div className="tag-field">
                <span className="section-label">Rating</span>
                <RatingStars
                  rating={selectedTrack.rating}
                  disabled={selectedTrack.extension !== 'mp3'}
                  onRate={(stars) => void rateSelected(stars)}
                />
              </div>
              <div className="tag-field">
                <span className="section-label">Move year</span>
                <div className="year-controls">
                  <input
                    aria-label="Move year"
                    inputMode="numeric"
                    maxLength={4}
                    placeholder={tagYear ?? 'YYYY'}
                    value={manualMoveYear ?? ''}
                    onChange={(event) => {
                      const year = event.target.value
                      if (/^\d{0,4}$/.test(year)) setManualMoveYear(year || undefined)
                    }}
                  />
                  <button
                    type="button"
                    onClick={() => void lookupReleaseYear()}
                    disabled={isLookingUpRelease}
                    title="Searches MusicBrainz by the title and artist tags and lists first-release years. Missing tags or no match open a Google search."
                  >
                    {isLookingUpRelease ? 'Finding…' : 'Find'}
                  </button>
                  <button type="button" onClick={() => setManualMoveYear(String(new Date().getFullYear()))}>
                    Current year
                  </button>
                  {tagYear && manualMoveYear && (
                    <button type="button" className="ghost" onClick={() => setManualMoveYear(undefined)}>
                      Reset
                    </button>
                  )}
                </div>
              </div>
            </div>
          )}
          {releaseMatches.length > 0 && (
            <div className="release-lookup">
              {releaseMatches.map((match) => (
                <button
                  key={`${match.year}-${match.artist}-${match.title}`}
                  type="button"
                  onClick={() => setManualMoveYear(match.year)}
                >
                  <strong>{match.year}</strong> {match.artist || 'Unknown artist'} — {match.title}{' '}
                  {match.score && `(${match.score}%)`}
                </button>
              ))}
            </div>
          )}

          {selectedTrack && (!moveYear || needsRating) && (
            <p className="move-warning" role="alert">
              {!moveYear && needsRating
                ? 'Set a move year and rate the track above to enable genre selection.'
                : !moveYear
                  ? 'Set a move year above to enable genre selection.'
                  : 'Rate the track above to enable genre selection.'}
            </p>
          )}

          <div className="move-box">
            <h3 className="section-label">Genre</h3>
            <div className="pad-grid">
              {Array.from({ length: SLOT_COUNT }, (_, idx) => quickSlots[idx] ?? '').map((slot, idx) => (
                <button
                  key={`slot-${idx}`}
                  type="button"
                  className="pad"
                  style={{ '--cue': CUE_COLORS[idx] } as CSSProperties}
                  onClick={() => void moveSelected(slot)}
                  disabled={!slot || !selectedTrack || !moveYear || needsRating}
                >
                  <span className="pad-key">{idx + 1}</span>
                  <span className="pad-name">{slot || 'Empty'}</span>
                </button>
              ))}
            </div>
            {moveYear && !needsRating && (
              <p className="move-hint">
                Moves to <strong>Genre/{moveYear}</strong>. <kbd>Enter</kbd> uses pad 1.
              </p>
            )}
            <div className="new-genre-row">
              <input
                aria-label="New genre"
                value={newGenreName}
                onChange={(event) => setNewGenreName(event.target.value)}
                placeholder="New genre name"
              />
              <button type="button" onClick={() => void createGenreFromInput()} disabled={!newGenreName.trim()}>
                Create
              </button>
            </div>
          </div>

          <div className="move-box">
            <h3 className="section-label">Actions</h3>
            <div className="move-actions">
              <button type="button" onClick={() => void undoLastMove()} disabled={undoStack.length === 0}>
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
                title="Deletes the file for good (falls back to _BACKUP_ORGANIZE/_TRASH if it cannot be deleted)"
              >
                <svg viewBox="0 0 16 16" aria-hidden="true">
                  <path d="M2.5 4h11M6 4V2.5h4V4M4 4l.7 9.5h6.6L12 4M6.8 6.5v4.5M9.2 6.5v4.5" />
                </svg>
                Delete <kbd>Del</kbd>
              </button>
            </div>
          </div>

          <div className="move-box">
            <h3 className="section-label">Recent actions</h3>
            {actionLog.length === 0 && <p className="changelog-empty">Nothing moved yet.</p>}
            {actionLog.length > 0 && (
              <ul className="changelog-list">
                {actionLog.slice(0, 8).map((entry) => (
                  <li key={entry.id}>
                    <span className="log-label">{entry.label}</span>
                    <span className="log-main">
                      {entry.trackName && entry.detail
                        ? `${entry.trackName} (${entry.detail})`
                        : entry.trackName || entry.detail || '-'}
                    </span>
                  </li>
                ))}
              </ul>
            )}
          </div>
        </section>

        <aside className="panel meta-panel">
          <h3 className="section-label">Track info</h3>
          {!selectedTrack && <p className="meta-empty">No track loaded.</p>}
          {selectedTrack && (
            <>
              <div className="meta-grid">
                <div>Title</div>
                <div>{selectedTrack.title || '-'}</div>
                <div>Artist</div>
                <div>{selectedTrack.artist || '-'}</div>
                <div>Album</div>
                <div>{selectedTrack.album || '-'}</div>
                <div>Genre</div>
                <div>{selectedTrack.genre || '-'}</div>
                <div>BPM</div>
                <div>{selectedTrack.bpm || '-'}</div>
                <div>Key</div>
                <div>{selectedTrack.musical_key || '-'}</div>
                <div>Length</div>
                <div>{formatDuration(selectedTrack.duration_seconds)}</div>
                <div>Bitrate</div>
                <div>{selectedTrack.bitrate_kbps ? `${selectedTrack.bitrate_kbps} kbps` : '-'}</div>
                <div>Rating</div>
                <div className="stars-readonly" aria-label={`${selectedTrack.rating} of 5 stars`}>
                  {'★'.repeat(selectedTrack.rating)}
                  <span>{'★'.repeat(5 - selectedTrack.rating)}</span>
                </div>
                <div>Tag Year</div>
                <div>{selectedTrack.year || '-'}</div>
                <div>File</div>
                <div className="path">{selectedTrack.path}</div>
              </div>
              <h4 className="section-label">All tags · {selectedTrack.tags.length}</h4>
              <ul className="tag-list">
                {selectedTrack.tags.map((tag) => (
                  <li key={`${tag.key}-${tag.value}`}>
                    <strong>{tag.key}</strong>: {tag.value}
                  </li>
                ))}
              </ul>
            </>
          )}
        </aside>
      </section>
      </div>
      <footer className="status">
        <span className="status-event">{statuses[page] || statusSummary()}</span>
        {backupProgress !== null && <span className="status-backup">Backup: {backupProgress}</span>}
      </footer>
      {toast && <div className="toast">{toast.message}</div>}
    </main>
  )
}

export default App
