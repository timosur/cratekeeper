// The open question about a name conflict. Outside React, like `downloading` in libraryActions.

export type ConflictChoice = 'rename' | 'overwrite' | null

type Conflict = { fileName: string; answer: (choice: ConflictChoice) => void }

let open: Conflict | null = null
const listeners = new Set<() => void>()
const show = (next: Conflict | null) => {
  open = next
  listeners.forEach((listener) => listener())
}

export const currentConflict = () => open
export const subscribeConflict = (listener: () => void) => {
  listeners.add(listener)
  return () => void listeners.delete(listener)
}

/** Asks what to do about a taken name; null moves nothing, also while another question is open. */
export function askAboutConflict(fileName: string) {
  if (open) return Promise.resolve(null)
  return new Promise<ConflictChoice>((resolve) =>
    show({
      fileName,
      answer: (choice) => {
        show(null)
        resolve(choice)
      },
    }),
  )
}
