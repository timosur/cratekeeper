// What only the phone's Sort screen has: the list and the tags behind buttons, and the thumb's bar.
import { useEffect, useRef, useState, type ReactNode, type RefObject } from 'react'
import { filterTracks, pickedIndex, type ActionEntry, type TrackInfo } from '../../shared/tracks'
import { TrackList, type TrackListState } from './TrackList'
import { TrackMeta } from './TrackMeta'
import styles from './PhoneSort.module.css'

const cover = (dialog: HTMLDialogElement | null) => {
  if (dialog && !dialog.open) dialog.showModal()
}

/** Covers the screen until closed. */
function Sheet({ title, className = '', onClose, children }: { title: string; className?: string; onClose: () => void; children: ReactNode }) {
  return (
    <dialog ref={cover} className={`${styles.sheet} ${className}`} aria-label={title} onCancel={onClose}>
      <header>
        <h3>{title}</h3>
        <button type="button" onClick={onClose}>
          Close
        </button>
      </header>
      {children}
    </dialog>
  )
}

type Props = {
  /** Every incoming track. */
  all: TrackInfo[]
  list: TrackListState
  selectedTrack: TrackInfo | undefined
  setSelectedIndex: (index: number) => void
  recentActionByTrack: Map<string, ActionEntry>
  /** The shown track's title, focused after picking one. */
  headingRef: RefObject<HTMLHeadingElement | null>
}

/** How many tracks wait, and the buttons that open the list and the tags. */
export function PhoneListBar({ all, list, selectedTrack, setSelectedIndex, recentActionByTrack, headingRef }: Props) {
  const [sheet, setSheet] = useState<'list' | 'info' | null>(null)
  // Its own: searching the list leaves the shown track, and its playback, alone.
  const [search, setSearch] = useState('')
  // Where the focus goes once the sheet is gone; iOS does not focus a tapped button by itself.
  const back = useRef<HTMLElement | null>(null)
  useEffect(() => {
    if (sheet) return
    back.current?.focus()
    back.current = null
  }, [sheet])

  const open = (which: 'list' | 'info', button: HTMLElement) => {
    back.current = button
    setSearch('')
    setSheet(which)
  }
  const show = (path: string | undefined, sortMode = list.sortMode) => setSelectedIndex(pickedIndex(all, sortMode, path))
  const found = sheet === 'list' ? filterTracks(all, search, list.sortMode) : []
  const at = list.tracks.findIndex((track) => track.path === selectedTrack?.path)

  return (
    <div className={styles.listBar}>
      <span className={styles.count}>{at < 0 ? '' : `Track ${at + 1} of ${list.tracks.length}`}</span>
      <button type="button" aria-haspopup="dialog" onClick={(event) => open('list', event.currentTarget)}>
        List
      </button>
      <button type="button" aria-haspopup="dialog" disabled={!selectedTrack} onClick={(event) => open('info', event.currentTarget)}>
        Info
      </button>
      {sheet === 'list' && (
        <Sheet title="Incoming tracks" onClose={() => setSheet(null)}>
          <TrackList
            search={search}
            setSearch={setSearch}
            sortMode={list.sortMode}
            setSortMode={(mode) => {
              list.setSortMode(mode)
              show(selectedTrack?.path, mode)
            }}
            tracks={found}
            selectedIndex={found.findIndex((track) => track.path === selectedTrack?.path)}
            setSelectedIndex={(index) => {
              show(found[index]?.path)
              back.current = headingRef.current
              setSheet(null)
            }}
            recentActionByTrack={recentActionByTrack}
          />
        </Sheet>
      )}
      {sheet === 'info' && (
        <Sheet title="Info" className={styles.info} onClose={() => setSheet(null)}>
          <TrackMeta track={selectedTrack} />
        </Sheet>
      )}
    </div>
  )
}

type ThumbProps = { hasTrack: boolean; locked: boolean; onPrevious: () => void; onTrash: () => void; onNext: () => void }

/** Fixed above the screens' bar. */
export function ThumbBar({ hasTrack, locked, onPrevious, onTrash, onNext }: ThumbProps) {
  return (
    <div className={styles.thumbBar}>
      <button type="button" disabled={!hasTrack} onClick={onPrevious}>
        Previous
      </button>
      <button type="button" className="danger" disabled={!hasTrack || locked} onClick={onTrash}>
        Trash
      </button>
      <button type="button" disabled={!hasTrack} onClick={onNext}>
        Next
      </button>
    </div>
  )
}
