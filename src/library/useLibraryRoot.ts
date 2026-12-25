import { call, onEvent, onMac, pickFolder } from '../shared/backend.ts'
import { reread } from './libraryActions'
import { useEffect, useRef, useState } from 'react'
import type { SetStatus } from './libraryContext'
import { LIBRARIES, statusAfterRescan, type LibraryId } from '../shared/tracks'

type DetectedRoot = { root: string; incoming_dir_name: string; status: 'ready' | 'no_incoming' | 'missing' }

/** Why a folder can't be opened as the library, and what to load once that is solved. */
export type RootProblem = { status: 'no_incoming' | 'missing' | 'refused'; root: string; message: string; configured: string; picked: boolean }

type Options = {
  libraryId: LibraryId
  root: string
  setRoot: (root: string) => void
  /** Reads everything from a root that was just opened, or again from the open one. */
  refresh: (rootPath?: string) => Promise<void>
  setStatus: SetStatus
  /** Another folder was picked and opened. */
  onPicked: () => void
  /** On the phone: the open library can't be read any more. */
  onUnavailable: () => void
}

/** Opens the library folder on mount, and another one when the user picks it. */
export function useLibraryRoot({ libraryId, root, setRoot, refresh, setStatus, onPicked, onUnavailable }: Options) {
  const { label, rootKey, other } = LIBRARIES[libraryId]
  const [rootProblem, setRootProblem] = useState<RootProblem | null>(null)
  const [incomingName, setIncomingName] = useState('00 New')
  const [isLoading, setIsLoading] = useState(true)

  // Empty `configured` means: use the default root or auto-detect. A `picked` root replaces the current one only once it can be used.
  const loadRoot = async (configured: string, picked = false) => {
    const problem = (status: RootProblem['status'], problemRoot: string, message = '') =>
      setRootProblem({ status, root: problemRoot, message, configured, picked })
    setIsLoading(true)
    try {
      const detected = await call<DetectedRoot>('detect_library_root', { library: libraryId, root: configured || null })
      // Electronic's remembered root predates Commercial, so only a new pick can be refused there.
      // A phone asks in every case: the check says why a library can't be opened.
      if (picked || libraryId === 'commercial' || !onMac) {
        try {
          await call('check_library_root', {
            library: libraryId,
            root: detected.root,
            otherRoot: localStorage.getItem(LIBRARIES[other].rootKey),
          })
        } catch (error) {
          problem('refused', detected.root, String(error))
          return
        }
      }
      if (detected.status !== 'ready') {
        problem(detected.status, detected.root)
        return
      }
      setRootProblem(null)
      setStatus('')
      if (configured) localStorage.setItem(rootKey, configured)
      else localStorage.removeItem(rootKey)
      setRoot(detected.root)
      if (picked) onPicked()
      setIncomingName(detected.incoming_dir_name)
      await refresh(detected.root)
    } catch (error) {
      setStatus((current) => statusAfterRescan(current, String(error)))
    } finally {
      setIsLoading(false)
    }
  }

  const loadStoredRoot = () => loadRoot(localStorage.getItem(rootKey) ?? '')

  useEffect(() => {
    void loadStoredRoot()
    // oxlint-disable-next-line react/exhaustive-deps -- once per mount; switching libraries remounts
  }, [])

  const createIncoming = async ({ root: target, configured, picked }: RootProblem) => {
    try {
      await call('create_incoming_dir', { root: target })
      await loadRoot(configured, picked)
    } catch (error) {
      setStatus(String(error))
    }
  }

  const pickRoot = async () => {
    const dir = await pickFolder(`Choose the ${label} folder`, root || undefined)
    if (typeof dir === 'string') await loadRoot(dir, true)
  }

  const rescan = async () => {
    if (!root) return loadStoredRoot()
    setStatus('Rescanning…')
    try {
      await refresh()
      setStatus((current) => statusAfterRescan(current, ''))
    } catch (error) {
      setStatus((current) => statusAfterRescan(current, String(error)))
    }
  }

  // On the phone, at a return to the page or after a change: whether the library is still there, and what it holds now.
  const reopen = async (lists: boolean) => {
    if (isLoading) return
    if (!root) return lists ? loadStoredRoot() : undefined
    try {
      await call('check_library_root', { library: libraryId, root })
    } catch (error) {
      setRoot('')
      setStatus('')
      onUnavailable()
      return setRootProblem({ status: 'refused', root, message: String(error), configured: '', picked: false })
    }
    try {
      await reread(lists)
    } catch (error) {
      setStatus(`Reading the library failed: ${String(error)}`)
    }
  }
  const reopenRef = useRef(reopen)
  reopenRef.current = reopen
  useEffect(() => {
    if (onMac) return
    const listening = [onEvent('phone-reread', () => void reopenRef.current(true)), onEvent('phone-changed', () => void reopenRef.current(false))]
    return () => listening.forEach((started) => void started.then((stop) => stop()))
  }, [])

  return { rootProblem, setRootProblem, incomingName, isLoading, createIncoming, pickRoot, rescan }
}
