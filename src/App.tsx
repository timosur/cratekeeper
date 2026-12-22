import { convertFileSrc, invoke } from '@tauri-apps/api/core'
import { listen } from '@tauri-apps/api/event'
import { open } from '@tauri-apps/plugin-dialog'
import { openUrl } from '@tauri-apps/plugin-opener'
import { useEffect, useMemo, useRef, useState, type CSSProperties } from 'react'
import WaveSurfer from 'wavesurfer.js'
import './App.css'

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
const cssVar = (name: string) => getComputedStyle(document.documentElement).getPropertyValue(name).trim()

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
const ROOT_STORAGE_KEY = 'libraryRoot'

function formatDuration(seconds?: number) {
  if (!seconds || seconds < 0) return '-'
  const total = Math.round(seconds)
  return `${Math.floor(total / 60)}:${String(total % 60).padStart(2, '0')}`
}

function App() {
  const waveRef = useRef<HTMLDivElement | null>(null)
  const wsRef = useRef<WaveSurfer | null>(null)
  const [root, setRoot] = useState('')
  const [theme, setTheme] = useState<Theme>(storedTheme)
  const [hoverRating, setHoverRating] = useState(0)
  const [incomingName, setIncomingName] = useState('00 New')
  const [tracks, setTracks] = useState<TrackInfo[]>([])
  const [genres, setGenres] = useState<string[]>([])
  const [selectedIndex, setSelectedIndex] = useState(0)
  const [search, setSearch] = useState('')
  const [newGenreName, setNewGenreName] = useState('')
  const [sortMode, setSortMode] = useState<'name' | 'genre' | 'created' | 'modified'>('name')
  const [status, setStatus] = useState('Ready')
  const [isLoading, setIsLoading] = useState(true)
  const [isPlaying, setIsPlaying] = useState(false)
  const [audioReady, setAudioReady] = useState(false)
  const [undoStack, setUndoStack] = useState<MoveAction[]>([])
  const [actionLog, setActionLog] = useState<ActionEntry[]>([])
  const [toast, setToast] = useState<{ id: number; message: string } | null>(null)
  const [releaseMatches, setReleaseMatches] = useState<ReleaseMatch[]>([])
  const [manualMoveYear, setManualMoveYear] = useState<string | undefined>()
  const [isLookingUpRelease, setIsLookingUpRelease] = useState(false)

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
    const update = () => {
      applyTheme(theme)
      wsRef.current?.setOptions({
        waveColor: cssVar('--wave'),
        progressColor: cssVar('--wave-progress'),
        cursorColor: cssVar('--wave-cursor'),
      })
    }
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
    setStatus(`Loading audio: ${selectedTrack.file_name}`)

    const ws = WaveSurfer.create({
      container: waveRef.current,
      height: 140,
      waveColor: cssVar('--wave'),
      progressColor: cssVar('--wave-progress'),
      cursorColor: cssVar('--wave-cursor'),
      cursorWidth: 2,
      url: src,
      normalize: true,
      barWidth: 2,
      barGap: 1,
      barRadius: 3,
    })

    ws.on('play', () => setIsPlaying(true))
    ws.on('pause', () => setIsPlaying(false))
    ws.on('finish', () => setIsPlaying(false))
    ws.on('ready', () => {
      setAudioReady(true)
      setStatus(`Loaded: ${selectedTrack.file_name} (autoplay)`)
      void Promise.resolve(ws.play()).catch((error) => {
        setStatus(`Loaded: ${selectedTrack.file_name}. Autoplay blocked: ${String(error)}`)
      })
    })
    ws.on('error', (message) => {
      setAudioReady(false)
      setStatus(
        `Playback failed for ${selectedTrack.file_name}. Check tauri asset protocol scope and file format. ${String(message)}`,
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
    setReleaseMatches([])
    setManualMoveYear(undefined)
  }, [selectedTrack?.path])

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      const tag = (event.target as HTMLElement)?.tagName
      if (tag === 'INPUT' || tag === 'TEXTAREA') return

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
      if (!Number.isNaN(parsed) && parsed >= 1 && parsed <= 9) {
        event.preventDefault()
        const genre = quickSlots[parsed - 1]
        if (genre) {
          void moveSelected(genre)
        }
      }

      if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === 'z') {
        event.preventDefault()
        void undoLastMove()
      }
    }

    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [filteredTracks.length, quickSlots, selectedTrack, undoStack, moveYear])

  const refresh = async (rootPath = root) => {
    const result = await invoke<ScanResult>('scan_library', { request: { root: rootPath } })
    setTracks(result.tracks)
    setGenres(result.genres)
    setSelectedIndex(0)
    setStatus(`Loaded ${result.tracks.length} tracks from ${result.incoming_path}`)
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
      setStatus(`${reason} Opened Google search.`)
    }
    setReleaseMatches([])
    // MusicBrainz needs both tags; without them Google is the only useful search.
    if (!artist || !title) {
      await googleFallback('No artist or title tag for MusicBrainz.')
      return
    }
    setIsLookingUpRelease(true)
    const unlisten = await listen<string>('release-lookup-progress', (event) => setStatus(event.payload))
    try {
      const matches = await invoke<ReleaseMatch[]>('lookup_release_year', { request: { artist, title } })
      setReleaseMatches(matches)
      if (matches.length) setStatus(`Found ${matches.length} MusicBrainz matches. Choose one.`)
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
      setStatus('Last move undone.')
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

      const dotIndex = selectedTrack.file_name.lastIndexOf('.')
      const uniqueName =
        dotIndex > 0
          ? `${selectedTrack.file_name.slice(0, dotIndex)} (${Date.now()})${selectedTrack.file_name.slice(dotIndex)}`
          : `${selectedTrack.file_name} (${Date.now()})`
      const trashTarget = `${root}/_BACKUP_ORGANIZE/_TRASH/${uniqueName}`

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
    } catch (error) {
      setStatus(String(error))
    }
  }

  // Clicking the current star count clears the rating.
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
        favorite_count: number
        refused: string[]
      }>('export_rekordbox_db', { request: { root } })
      setStatus(
        `rekordbox DB updated: ${result.added_count} added, ${result.existing_count} already there, ${result.playlist_count} playlists, ${result.favorite_count} alltime favs, ${result.deleted_count} stale playlists deleted` +
          (result.refused.length ? ` | refused: ${result.refused.join('; ')}` : ''),
      )
    } catch (error) {
      setStatus(String(error))
    }
  }

  return (
    <main className="app-shell">
      <header className="topbar">
        <div className="brand">
          <Logo live={isPlaying} />
          <h1>Genre Sorter</h1>
        </div>
        <div className="root-form">
          <span className="root-label">Root</span>
          <button
            type="button"
            className="root-path"
            onClick={() => void pickRoot()}
            disabled={isLoading}
            title="Choose the library folder (it must contain 00 New or 00_NEW_IN)"
          >
            {root || 'Choose folder…'}
          </button>
          <span className="source">
            in <code>{incomingName}</code>
          </span>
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
          <button type="button" className="ghost" onClick={() => void refresh()} disabled={isLoading}>
            Rescan
          </button>
          <button type="button" className="ghost" onClick={() => void exportXml()}>
            Export XML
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

      <section className="grid">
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
          <div ref={waveRef} className="wave" />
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
                <div className="stars" role="group" aria-label="Rating" onMouseLeave={() => setHoverRating(0)}>
                  {[1, 2, 3, 4, 5].map((stars) => (
                    <button
                      key={stars}
                      type="button"
                      className={(hoverRating || selectedTrack.rating) >= stars ? 'star lit' : 'star'}
                      aria-label={`${stars} star${stars > 1 ? 's' : ''}`}
                      aria-pressed={selectedTrack.rating >= stars}
                      disabled={selectedTrack.extension !== 'mp3'}
                      title={
                        selectedTrack.extension !== 'mp3'
                          ? 'Ratings can only be saved to MP3 files'
                          : stars === 5
                            ? '5 stars: goes into Alltime Favs on rekordbox export'
                            : undefined
                      }
                      onMouseEnter={() => setHoverRating(stars)}
                      onClick={() => void rateSelected(selectedTrack.rating === stars ? 0 : stars)}
                    >
                      {(hoverRating || selectedTrack.rating) >= stars ? '★' : '☆'}
                    </button>
                  ))}
                </div>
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
      <footer className="status">{status}</footer>
      {toast && <div className="toast">{toast.message}</div>}
    </main>
  )
}

export default App
