// The window's version of backend.ts. Besides tests, the only file that may import Tauri.

import { convertFileSrc, invoke } from '@tauri-apps/api/core'
import { listen } from '@tauri-apps/api/event'
import { open } from '@tauri-apps/plugin-dialog'
import { openUrl } from '@tauri-apps/plugin-opener'
import type { Backend } from './backend.ts'
import { AUDIO_EXTENSIONS } from './tracks.ts'

export const tauriBackend: Backend = {
  onMac: true,
  call: (command, args) => invoke(command, args),
  fileUrl: (path) => convertFileSrc(path),
  openLink: (url) => openUrl(url),
  pickAudio: (only) => open({ multiple: true, title: only?.title ?? 'Add audio files', filters: [{ name: 'Audio', extensions: only?.extensions ?? AUDIO_EXTENSIONS }] }),
  pickFolder: (title, from) => open({ directory: true, defaultPath: from, title }),
  onEvent: (event, handler) => listen(event, (received) => handler(received.payload as never)),
}
