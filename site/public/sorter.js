// The sorter at the top of the page: the pads file a made-up track into a crate. No sound, nothing is sent.

export const GENRES = ['Afro House', 'Breaks', 'Deep House', 'Disco', 'Dub Techno', 'House']

// From the made-up library of the app's tour (src/tour/demo.ts). The first one is also written into the index.html of both languages.
export const TRACKS = [
  { title: 'Copper Sky', artist: 'Alba Norte', bpm: 123, key: '2B', year: 2024 },
  { title: '[VINYL 000014-A1] Low Water', artist: 'Dockside Trio', bpm: 120, key: '5A', year: 2019 },
  { title: 'Night Ferry (Dub)', artist: 'Dockside Trio', bpm: 133, key: '12A', year: 2023 },
  { title: 'Slow Orbit', artist: 'Ina Falk', bpm: 128, key: '8A', year: 2024 },
  { title: 'Platform 9 (Extended Mix)', artist: 'Kessel & Moor', bpm: 125, key: '9A', year: 2024 },
  { title: 'Paper Lanterns', artist: 'Lowlight Assembly', bpm: 120, key: '7A', year: 2022 },
  { title: 'Glasshouse', artist: 'Mira Sand', bpm: 126, key: '7A', year: 2024 },
  { title: 'Undertow', artist: 'North Pier', bpm: 126, key: '5A', year: 2023 },
  { title: 'Concrete Garden', artist: 'Oskar Venn', bpm: 126, key: '4A', year: 2024 },
]

/** The pad a key press is for, or null when the press belongs to the browser or to a text field. */
export function padOfKey({ key, metaKey, ctrlKey, altKey, repeat, target }) {
  // Shift is let through: on a French keyboard it is how a digit is typed.
  if (metaKey || ctrlKey || altKey || repeat) return null
  if (target?.isContentEditable || (/^(INPUT|TEXTAREA|SELECT)$/.test(target?.tagName) && target.type !== 'radio')) return null
  return /^[1-6]$/.test(key) ? Number(key) - 1 : null
}

/** Whether any of an element with this place in the window can be seen. */
export const onScreen = ({ top, bottom }, windowHeight) => bottom > 0 && top < windowHeight

/** Some records are filed already, so that the crate looks used. */
export const createCrates = () => ({ loaded: 0, filed: [3, 2, 5, 1, 4, 6] })

/** Files the loaded track under the genre of pad `pad`, loads the next one and returns what happened. */
export function fileNext(crates, pad) {
  const { title, year } = TRACKS[crates.loaded]
  crates.filed[pad] += 1
  crates.loaded = (crates.loaded + 1) % TRACKS.length
  return { title, genre: GENRES[pad], year }
}

/** A waveform made from the title: per column how far low, mid and high reach (0 to 1), with intro, break and outro. */
export function bands(title, columns = 400) {
  const hash = (text) => Array.from(text).reduce((sum, letter) => (sum * 31 + letter.charCodeAt(0)) >>> 0, 7)
  const seed = hash(title)
  const breakAt = 0.4 + (seed % 17) / 100
  return Array.from({ length: columns }, (_, x) => {
    const at = x / columns
    const quiet = at < 0.11 || at > 0.9 || (at > breakAt && at < breakAt + 0.11)
    const beat = x % 4 < 2 ? 1 : 0.62
    const wave = 0.85 + 0.15 * Math.sin((x + seed) / 9)
    const noise = 0.8 + (hash(`${seed}${x}`) % 100) / 500
    return [quiet ? 0.32 : 0.96 * beat * wave, (quiet ? 0.28 : 0.6) * wave * noise, (quiet ? 0.11 : 0.28) * noise]
  })
}

// rekordbox's colours for low, low with mid, and all three.
const BAND_COLOURS = ['#0055e1', '#b4690a', '#f5ebd7']
const SPINES_SHOWN = 14
const SPINE_HEIGHTS = [44, 40, 36, 40, 42]

function drawWave(canvas, columns) {
  const ratio = window.devicePixelRatio || 1
  canvas.width = Math.round(canvas.clientWidth * ratio)
  canvas.height = Math.round(canvas.clientHeight * ratio)
  const ctx = canvas.getContext('2d')
  if (!ctx) return
  const centre = canvas.height / 2
  for (let x = 0; x < canvas.width; x++) {
    const levels = columns[Math.floor((x * columns.length) / canvas.width)]
    levels.forEach((level, band) => {
      ctx.fillStyle = BAND_COLOURS[band]
      ctx.fillRect(x, centre - level * centre, 1, level * centre * 2)
    })
  }
  // The picture of the first waveform behind the canvas is only for a page without scripts.
  canvas.classList.add('drawn')
}

function start(root) {
  const crates = createCrates()
  const pads = [...root.querySelectorAll('.pad')]
  const stacks = [...root.querySelectorAll('.spines')]
  const counts = [...root.querySelectorAll('.count')]
  const canvas = root.querySelector('canvas')
  const said = root.querySelector('.said') // its data-filed is the message in the page's language
  const still = window.matchMedia('(prefers-reduced-motion: reduce)')

  const load = () => {
    const track = TRACKS[crates.loaded]
    for (const field of root.querySelectorAll('[data-field]')) field.textContent = track[field.dataset.field]
    drawWave(canvas, bands(track.title))
  }

  // Set once per spine: a full crate drops its oldest, and the others must not change.
  let made = 0
  const addSpine = (pad) => {
    const spine = document.createElement('i')
    spine.style.height = `${SPINE_HEIGHTS[made++ % SPINE_HEIGHTS.length]}px`
    stacks[pad].append(spine)
    if (stacks[pad].children.length > SPINES_SHOWN) stacks[pad].firstElementChild.remove()
    counts[pad].textContent = crates.filed[pad]
    return spine
  }

  const file = (pad) => {
    const filed = fileNext(crates, pad)
    said.textContent = said.dataset.filed.replace(/\{(\w+)\}/g, (_, field) => filed[field])
    root.querySelector('.latest')?.classList.remove('latest')
    const spine = addSpine(pad)
    spine.className = 'latest'
    if (!still.matches)
      spine.animate([{ transform: 'translateY(-28px)', opacity: 0 }, { transform: 'none', opacity: 1 }], { duration: 250, easing: 'cubic-bezier(0.23, 1, 0.32, 1)' })
    load()
  }

  // The HTML's spines are for a page without scripts.
  stacks.forEach((stack) => stack.replaceChildren())
  crates.filed.forEach((filed, pad) => {
    for (let i = 0; i < filed; i++) addSpine(pad)
  })
  pads.forEach((pad, index) => {
    pad.disabled = false
    pad.addEventListener('click', () => file(index))
  })
  root.querySelector('.hint').hidden = false
  window.addEventListener('keydown', (event) => {
    const pad = padOfKey(event)
    // A number pressed while reading further down is not for the sorter.
    if (pad === null || !onScreen(root.getBoundingClientRect(), window.innerHeight)) return
    event.preventDefault()
    file(pad)
  })
  new ResizeObserver(() => drawWave(canvas, bands(TRACKS[crates.loaded].title))).observe(canvas)
  load()
}

// Not in the tests, which have no page.
if (typeof document !== 'undefined') start(document.querySelector('.sorter'))
