// The phone's version of shared/backend.ts: every command is a call to the Mac with its own ID. After a
// lost connection the result is asked for under that ID; an action is never sent again by itself.

import type { Backend } from '../shared/backend.ts'
import { AUDIO_EXTENSIONS } from '../shared/tracks.ts'
import { browserFiles, type Answer, type Files } from './files.ts'

export const UNREACHABLE = "Can't reach Cratekeeper. Check that the Mac is awake, the app is open and the VPN is on."
export const NOT_KNOWN = 'The connection was lost. Check the list before you try again.'

/** Commands that change nothing, so asking again is harmless. */
const READS = new Set([
  'detect_library_root',
  'check_library_root',
  'scan_library',
  'library_mp3s',
  'find_unrated',
  'find_duplicates',
  'list_sets',
  'track_waveform',
  'track_cover',
  'playlists_load',
  'lookup_release_year',
  'load_playlist',
  'bandcamp_search',
  'bandcamp_price',
  'vinyl_candidates',
  'vinyl_offer',
  'vinyl_price',
  'vinyl_search',
  'vinyl_list_drafts',
  'vinyl_tools',
  'vinyl_has_token',
  'vinyl_audio_inputs',
  'vinyl_record_state',
])

/** 1 GB, as the Mac has it. */
const MAX_UPLOAD = 1_000_000_000

/** Why the phone won't send a file, so that none is sent for nothing. */
function refusal({ name, size }: File) {
  if (!AUDIO_EXTENSIONS.includes(name.slice(name.lastIndexOf('.') + 1).toLowerCase()) || !name.includes('.')) return 'not an audio file'
  return size > MAX_UPLOAD ? 'larger than 1 GB' : null
}

/** Every request is answered within seconds: a call that takes longer is asked for again. */
const TIMEOUTS = { readMs: 15_000, pollMs: 2000 }

/** `randomUUID` is missing on a page served over plain HTTP. */
const newId = () => Array.from(crypto.getRandomValues(new Uint8Array(16)), (byte) => byte.toString(16).padStart(2, '0')).join('')

type Fetch = (url: string, init?: RequestInit) => Promise<Response>

type State = {
  /** The Mac can't be reached. */
  lost: boolean
  unpaired: boolean
  /** A pairing code is on its way. */
  pairing: boolean
  /** Why pairing failed. */
  message: string
}

export function createPhoneBackend(fetch: Fetch, { readMs, pollMs } = TIMEOUTS, files: Files = browserFiles) {
  let state: State = { lost: false, unpaired: false, pairing: false, message: '' }
  const listeners = new Set<() => void>()
  const set = (change: Partial<State>) => {
    state = { ...state, ...change }
    listeners.forEach((listener) => listener())
  }

  const handlers = new Map<string, Set<(payload: never) => void>>()
  const emit = (event: string) => handlers.get(event)?.forEach((handler) => handler(undefined as never))

  const sleepers = new Set<() => void>()
  const pause = () =>
    new Promise<void>((done) => {
      const end = () => {
        clearTimeout(timer)
        sleepers.delete(end)
        done()
      }
      const timer = setTimeout(end, pollMs)
      sleepers.add(end)
    })
  const wake = () => [...sleepers].forEach((end) => end())

  /** One request with its whole answer; null if the connection failed. */
  const request = async (url: string, body?: object) => {
    const post = body && { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }
    try {
      const response = await fetch(url, { ...post, signal: AbortSignal.timeout(readMs) })
      const answer = { status: response.status, ok: response.ok, text: await response.text() }
      if (state.lost) set({ lost: false })
      return answer
    } catch {
      set({ lost: true })
      return null
    }
  }

  /**
   * What became of the request with `id`, however long the Mac is away: `response` is its first answer.
   * For a read that is not known, `again` sends it once more.
   */
  const settle = async (id: string, response: Answer | null, again?: () => Promise<unknown>): Promise<unknown> => {
    let asked = false
    while (!response || response.status === 202) {
      await pause()
      response = await request(`/api/call/${id}`)
      asked = true
    }
    const { status, ok, text } = response
    if (status === 401) {
      set({ unpaired: true })
      throw 'Pair this phone again.'
    }
    // Not arrived, or the app was restarted since.
    if (status === 404 && asked) {
      if (again) return again()
      emit('phone-reread')
      throw NOT_KNOWN
    }
    if (!ok) {
      if (!again) emit('phone-reread')
      throw text || `Cratekeeper answered ${status}.`
    }
    if (!again) emit('phone-changed')
    return text ? (JSON.parse(text) as unknown) : null
  }

  /** Sends a command once and waits for its answer. */
  const send = async (command: string, args: unknown): Promise<unknown> => {
    const id = newId()
    const response = await request('/api/call', { id, command, args })
    return settle(id, response, READS.has(command) ? () => send(command, args) : undefined)
  }

  /** Changes under way, so that a second tap gets the first one's answer. */
  const changing = new Map<string, Promise<unknown>>()
  let waiting = 0

  const call = (command: string, args: unknown) => {
    const key = JSON.stringify([command, args])
    const running = changing.get(key)
    if (running) return running
    waiting++
    const sent = send(command, args).finally(() => {
      waiting--
      changing.delete(key)
    })
    if (!READS.has(command)) changing.set(key, sent)
    return sent
  }

  const upload = async (root: string, file: File, progress: (part: number) => void) => {
    const refused = refusal(file)
    if (refused) throw refused
    const id = newId()
    const query = new URLSearchParams({ name: file.name, size: String(file.size), id })
    waiting++
    try {
      const response = await files.post(`/api${root}/upload?${query.toString()}`, file, progress)
      return await settle(id, response)
    } finally {
      waiting--
    }
  }

  const backend: Backend = {
    onMac: false,
    call: <T>(command: string, args?: Record<string, unknown>) => call(command, args ?? {}) as Promise<T>,
    fileUrl: (path) => `/api/audio?path=${encodeURIComponent(path)}`,
    openLink: async (url) => void window.open(url, '_blank', 'noopener,noreferrer'),
    pickAudio: () => files.pick(),
    upload: <T>(root: string, file: File, progress: (part: number) => void) => upload(root, file, progress) as Promise<T>,
    pickFolder: async () => null,
    onEvent: async (event, handler) => {
      const all = handlers.get(event) ?? new Set()
      handlers.set(event, all.add(handler))
      return () => void all.delete(handler)
    },
  }

  /** Asks at once for what is waiting; without anything waiting, the list is read again. */
  const wakeAndRead = () => {
    if (waiting) wake()
    else emit('phone-reread')
  }

  return {
    backend,
    subscribe: (listener: () => void) => {
      listeners.add(listener)
      return () => void listeners.delete(listener)
    },
    snapshot: () => state,
    /** The page is back: what waits asks at once, and the list is read unless the Mac is known to be away. */
    wake: () => {
      wake()
      if (!(state.lost && waiting)) emit('phone-reread')
    },
    retry: () => {
      set({ lost: false })
      wakeAndRead()
    },
    pair: async (code: string) => {
      set({ pairing: true, message: '' })
      const response = await request('/api/pair', { code })
      if (response?.ok) set({ unpaired: false, pairing: false })
      else set({ pairing: false, message: response ? response.text || `Cratekeeper answered ${response.status}.` : '' })
    },
  }
}

export type PhoneBackend = ReturnType<typeof createPhoneBackend>
