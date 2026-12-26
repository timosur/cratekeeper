// The tour in the README: `scripts/tour.swift` opens this page, asks for one step after the other and takes its picture.
import { createRoot } from 'react-dom/client'
import '../styles/theme.css'
import '../styles/base.css'
import '../styles/shared.css'
import './tour.css'
import { installBackend } from '../shared/backend.ts'
import { demoBackend } from './demo.ts'

const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms))

async function until<T>(what: string, find: () => T | null | undefined | false): Promise<T> {
  const end = performance.now() + 20_000
  while (performance.now() < end) {
    const found = find()
    if (found) return found
    await wait(100)
  }
  throw new Error(`The tour waited in vain for ${what}. Shown: ${document.body.innerText.slice(0, 600)}`)
}

/** Waits until the screen has followed: the hotkeys act on what is shown. */
const press = async (key: string, metaKey = false) => {
  document.body.dispatchEvent(new KeyboardEvent('keydown', { key, metaKey, bubbles: true }))
  await wait(60)
}
/** Clicks the first shown button with this text or label. */
const click = async (name: string) =>
  (
    await until(`the button "${name}"`, () =>
      [...document.querySelectorAll<HTMLButtonElement>('button:enabled')].find((button) => button.offsetParent && (button.ariaLabel ?? button.textContent).includes(name)),
    )
  ).click()
const text = (part: string) => until(`"${part}"`, () => document.body.innerText.includes(part))

// The web page's pictures are steps 02 and 06 by position (scripts/tour.ts): a step inserted before them moves them.
const STEPS: [caption: string, act: () => Promise<unknown>][] = [
  [
    'Library: browse, play and rate everything you have sorted',
    async () => {
      await press('1', true)
      await click('Play Ina Falk - Velvet Room')
    },
  ],
  [
    'Playlists: collect tracks and play them as a queue',
    () => click('Playlists'),
  ],
  [
    'Sort: listen to new tracks, check their tags and rate them',
    async () => {
      await press('2', true)
      await press('n')
      await press('n')
      await text('Loaded: Ina Falk')
      await press(' ')
      for (let i = 0; i < 12; i++) await press('ArrowRight')
    },
  ],
  [
    'Sort: one key files the track into its genre and year',
    async () => {
      await press('3')
      await text('Moved: Ina Falk')
      await text('Loaded: Kessel')
      await press(' ')
    },
  ],
  [
    'Duplicates: keep the better copy',
    async () => {
      await press('3', true)
      await until('the end of the message', () => !document.body.innerText.includes('Moved: Ina Falk'))
    },
  ],
  ['Unrated: catch up on missing stars', () => press('4', true)],
  [
    'Add vinyl: turn a record into tagged snippets',
    async () => {
      await press('6', true)
      await click('Signal Fires EP')
    },
  ],
  ['Vinyls: find every record you own by its number', () => press('5', true)],
  [
    'Print stickers: the number, key and BPM on the sleeve',
    async () => {
      await click('Print stickers')
      await click('Select not printed')
    },
  ],
  [
    'Get music: what you lack of a Spotify playlist, and where to buy it',
    async () => {
      await press('7', true)
      await click('Load')
      await text('12 for sale')
      await until('the end of the lookups', () => !document.body.innerText.includes('Checking '))
    },
  ],
  [
    'Sets: your recorded sets with their track lists',
    async () => {
      await press('8', true)
      await click('Track list of Harbour Open Air')
    },
  ],
  ['Settings: back up to a NAS, and work from your phone', () => press(',', true)],
  [
    'Write to rekordbox: a folder per genre, a playlist per year',
    async () => {
      await press('1', true)
      await click('Write to Rekordbox DB')
      await text('written to rekordbox DB')
    },
  ],
]

localStorage.clear()
localStorage.setItem('theme', 'dark')
localStorage.setItem('backupFolder', '/Volumes/music')
localStorage.setItem('spotifyPlaylist', 'https://open.spotify.com/playlist/summer-crate')
installBackend(demoBackend)
// After the settings above: the theme is read when the module loads.
const { default: App } = await import('../App.tsx')
createRoot(document.getElementById('root')!).render(<App />)

const failures: string[] = []
window.addEventListener('unhandledrejection', (event) => failures.push(String(event.reason)))

/** Shows step `index`; gives false after the last one. */
async function show(index: number) {
  if (!index) await text('19 sorted')
  const step = STEPS[index]
  if (!step) return false
  document.getElementById('caption')!.textContent = step[0]
  await step[1]()
  // Covers and waveforms are drawn a moment later.
  await wait(700)
  const missing = /The tour has no answer for \w+/.exec(document.body.innerText)?.[0]
  if (missing ?? failures[0]) throw new Error(missing ?? failures[0])
  return true
}
Object.assign(window, { show })
