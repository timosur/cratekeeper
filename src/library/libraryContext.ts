import type { RefObject } from 'react'
import type { SetStatus as RowSetStatus } from '../shared/TrackRow'
import type { ActionEntry, LibraryId, Page, UndoEntry } from '../shared/tracks'
import type { LibraryData } from './useLibraryData'

/** Reports on the shown screen, or on the one named in `on`. */
export type SetStatus = (message: Parameters<RowSetStatus>[0], on?: Page) => void

/** What the screens and actions of the open library work with; made anew on every render. */
export type LibraryContext = {
  libraryId: LibraryId
  root: string
  page: Page
  data: LibraryData
  undoStack: UndoEntry[]
  setUndoStack: (update: (stack: UndoEntry[]) => UndoEntry[]) => void
  appendAction: (entry: Omit<ActionEntry, 'id' | 'at'>) => void
  showToast: (message: string) => void
  setStatus: SetStatus
  /** False once the user switched to the other library. */
  mountedRef: RefObject<boolean>
}
