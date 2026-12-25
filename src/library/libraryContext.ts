import type { RefObject } from 'react'
import type { SetStatus as RowSetStatus } from '../shared/TrackRow'
import type { ActionEntry, LibraryId, Page, SortMode, TrackInfo, UndoEntry } from '../shared/tracks'
import type { LibraryData } from './useLibraryData'

/** Reports on the shown screen, or on the one named in `on`. */
export type SetStatus = (message: Parameters<RowSetStatus>[0], on?: Page) => void

/** The window's undo stack of one library. */
export type UndoStack = { undoStack: UndoEntry[]; setUndoStack: (update: (stack: UndoEntry[]) => UndoEntry[]) => void }

/** What the screens and actions of the open library work with; made anew on every render. */
export type LibraryContext = {
  libraryId: LibraryId
  root: string
  page: Page
  data: LibraryData
  /** The Sort screen's list as last rendered, for actions that finish long after they started. */
  shownTracksRef: RefObject<TrackInfo[]>
  /** The open folder and how the Sort list shows it, as last rendered. */
  listViewRef: RefObject<{ root: string; search: string; sortMode: SortMode }>
  canUndo: boolean
  /** Takes back the last step: the window's own, or on the phone the Mac's for phones. */
  undo: () => void
  /** Keeps a step for the window's undo; the Mac keeps a phone's itself. */
  pushUndo: (entry: UndoEntry) => void
  appendAction: (entry: Omit<ActionEntry, 'id' | 'at'>) => void
  showToast: (message: string) => void
  setStatus: SetStatus
  /** A toast that also shows after the user switched libraries; for failures that must not get lost. */
  onToast: (message: string) => void
  /** False once the user switched to the other library. */
  mountedRef: RefObject<boolean>
}
