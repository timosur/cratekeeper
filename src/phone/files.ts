// What a phone's page needs of the browser to send files: its file picker, and an upload that says how
// far it has got, which `fetch` can't.

import { AUDIO_EXTENSIONS } from '../shared/tracks.ts'

export type Answer = { status: number; ok: boolean; text: string }

export type Files = {
  /** null if nothing was picked. */
  pick: () => Promise<File[] | null>
  /** Sends the file as the body; `progress` gets the part sent, 0 to 1. null if the connection failed. */
  post: (url: string, file: File, progress: (part: number) => void) => Promise<Answer | null>
}

/** Without anything sent or answered for this long, the connection counts as lost. */
const SILENCE_MS = 60_000

export const browserFiles: Files = {
  // Opens in the tap itself, which iOS needs.
  pick: () =>
    new Promise((done) => {
      const input = document.createElement('input')
      input.type = 'file'
      input.multiple = true
      input.accept = ['audio/*', ...AUDIO_EXTENSIONS.map((extension) => `.${extension}`)].join(',')
      input.hidden = true
      const end = (files: File[] | null) => {
        input.remove()
        done(files)
      }
      input.addEventListener('change', () => end(input.files?.length ? [...input.files] : null))
      // shortcut: browsers older than Safari 16.4 send no `cancel`, so "Add files…" stays busy until a reload.
      input.addEventListener('cancel', () => end(null))
      // In the page, so that iOS doesn't drop it before it has answered.
      document.body.append(input)
      input.click()
    }),

  post: (url, file, progress) =>
    new Promise((done) => {
      const request = new XMLHttpRequest()
      let silence: ReturnType<typeof setTimeout>
      const heard = () => {
        clearTimeout(silence)
        silence = setTimeout(() => request.abort(), SILENCE_MS)
      }
      request.open('POST', url)
      // Another website can't send this without asking first.
      request.setRequestHeader('Content-Type', 'application/octet-stream')
      request.upload.addEventListener('progress', (event) => {
        heard()
        if (event.lengthComputable) progress(event.loaded / event.total)
      })
      request.addEventListener('load', () => done({ status: request.status, ok: request.status >= 200 && request.status < 300, text: request.responseText }))
      request.addEventListener('loadend', () => {
        clearTimeout(silence)
        done(null)
      })
      heard()
      request.send(file)
    }),
}
