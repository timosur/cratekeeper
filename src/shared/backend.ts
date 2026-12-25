// What the screens ask of the app behind them. The window installs the version that uses Tauri, a
// phone's browser the one that asks the Mac over the network; only those two know the difference.

export type Backend = {
  /** False in a phone's browser, which hides what only the Mac has. */
  onMac: boolean
  /** Runs a command of the app; rejects with the text to show. */
  call: <T>(command: string, args?: Record<string, unknown>) => Promise<T>
  /** What a player loads for a file of the library. */
  fileUrl: (path: string) => string
  openLink: (url: string) => Promise<void>
  /** Audio files to add, as paths on the Mac or files of the phone; null if the user picked none. `only` narrows the Mac's dialog. */
  pickAudio: (only?: { title: string; extensions: string[] }) => Promise<string[] | File[] | null>
  /** Sends a file of the phone to the incoming folder below `root`; gives its `TrackInfo`. */
  upload?: <T>(root: string, file: File, progress: (part: number) => void) => Promise<T>
  pickFolder: (title: string, from?: string) => Promise<string | null>
  onEvent: (event: string, handler: (payload: never) => void) => Promise<() => void>
}

let installed: Backend

/** Known before the first screen renders. */
export let onMac = true

export function installBackend(backend: Backend) {
  installed = backend
  onMac = backend.onMac
}

export const call = <T = void>(command: string, args?: Record<string, unknown>) => installed.call<T>(command, args)
export const fileUrl = (path: string) => installed.fileUrl(path)
export const openLink = (url: string) => installed.openLink(url)
export const pickAudio = (only?: { title: string; extensions: string[] }) => installed.pickAudio(only)
// Only the phone's version picks files, and it has this.
// oxlint-disable-next-line typescript/no-unnecessary-type-parameters -- as `call` does
export const uploadFile = <T>(root: string, file: File, progress: (part: number) => void) => installed.upload!<T>(root, file, progress)
export const pickFolder = (title: string, from?: string) => installed.pickFolder(title, from)
// oxlint-disable-next-line typescript/no-unnecessary-type-parameters -- names the payload, as `listen<T>` does
export const onEvent = <T>(event: string, handler: (payload: T) => void) => installed.onEvent(event, handler)
