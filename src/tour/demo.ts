// A made-up library behind the screens, for the tour in the README. Nothing here reads a real file.
import type { Draft } from '../screens/vinyl/drafts'
import type { SetEntry } from '../screens/sets/setViews'
import type { Backend } from '../shared/backend'
import type { TrackInfo } from '../shared/tracks'

const ROOT = '/Users/dj/Music/Library/Electronic'
const GENRES = ['Afro House', 'Breaks', 'Deep House', 'Disco', 'Dub Techno', 'House', 'Melodic Techno', 'Tech House', 'Techno']
const KEYS = ['8A', '9A', '4A', '11B', '5A', '2B', '7A', '12A']

/** The same number for the same text, so that every run gives the same pictures. */
const hash = (text: string) => Array.from(text).reduce((sum, letter) => (sum * 31 + letter.charCodeAt(0)) >>> 0, 7)

function track(folder: string, artist: string, title: string, rating: number, year = '2024', change: Partial<TrackInfo> = {}): TrackInfo {
  const seed = hash(artist + title)
  const file = `${artist} - ${title}.mp3`
  const info: TrackInfo = {
    path: `${ROOT}/${folder}/${file}`,
    file_name: file,
    extension: 'mp3',
    size_bytes: 14_000_000,
    created_epoch: 1_760_000_000 + (seed % 1_000_000),
    modified_epoch: 1_760_000_000,
    duration_seconds: 300 + (seed % 150),
    bitrate_kbps: 320,
    title,
    artist,
    album: `${title} EP`,
    year,
    bpm: String(120 + (seed % 14)),
    musical_key: KEYS[seed % KEYS.length],
    rating,
    tags: [],
    ...change,
  }
  const tags = { TrackTitle: info.title, TrackArtist: info.artist, AlbumTitle: info.album, RecordingDate: info.year, IntegerBpm: info.bpm, InitialKey: info.musical_key }
  return { ...info, tags: Object.entries(tags).map(([key, value]) => ({ key, value: value ?? '' })) }
}

const incoming = [
  track('00 New', 'Alba Norte', 'Copper Sky', 0),
  track('00 New', 'Dockside Trio', 'Night Ferry (Dub)', 0, '2023'),
  track('00 New', 'Ina Falk', 'Slow Orbit', 4, '2024'),
  track('00 New', 'Kessel & Moor', 'Platform 9 (Extended Mix)', 0),
  track('00 New', 'Lowlight Assembly', 'Paper Lanterns', 0, '2022'),
  track('00 New', 'Mira Sand', 'Glasshouse', 0),
  track('00 New', 'North Pier', 'Undertow', 0, '2023'),
  track('00 New', 'Oskar Venn', 'Concrete Garden', 0),
  track('00 New', 'Rosa Quint', 'Saffron', 0),
  track('00 New', 'Tidal Office', 'Blue Hour (Late Version)', 0, '2021'),
]

type Row = [genre: string, year: string, artist: string, title: string, rating: number]
const ROWS: Row[] = [
  ['Afro House', '2024', 'Rosa Quint', 'Harmattan', 5],
  ['Afro House', '2024', 'Sela Moyo', 'River Drum', 4],
  ['Afro House', '2023', 'Tidal Office', 'Red Earth', 4],
  ['Afro House', '2022', 'Kito Arran', 'Morning Market', 3],
  ['Deep House', '2024', 'Ina Falk', 'Velvet Room', 5],
  ['Deep House', '2023', 'Alba Norte', 'Second Balcony', 4],
  ['Deep House', '2021', 'Lowlight Assembly', 'Rain on Tin', 4],
  ['Dub Techno', '2022', 'North Pier', 'Fog Signal', 5],
  ['Dub Techno', '2019', 'Dockside Trio', 'Harbour Echo', 4],
  ['House', '2024', 'Mira Sand', 'Kitchen Floor', 5],
  ['House', '2023', 'Oskar Venn', 'Brass & Bones', 4],
  ['House', '2020', 'Paloma Reyes', 'Sunday Service', 3],
  ['Techno', '2024', 'Kessel & Moor', 'Turbine Hall', 5],
  ['Techno', '2023', 'Vera Stahl', 'Night Shift', 4],
]
const library = ROWS.map(([genre, year, artist, title, rating]) => ({ location: `${genre}/${year}`, track: track(`${genre}/${year}`, artist, title, rating, year) }))

const copy = (genre: string, year: string, artist: string, title: string, rating: number, change?: Partial<TrackInfo>) => ({
  genre,
  year,
  track: track(`${genre}/${year}`, artist, title, rating, year, change),
})
const duplicates = [
  [copy('Deep House', '2023', 'Alba Norte', 'Second Balcony', 4), copy('House', '2023', 'Alba Norte', 'Second Balcony', 0, { bitrate_kbps: 192, size_bytes: 8_400_000 })],
  [copy('Techno', '2023', 'Vera Stahl', 'Night Shift', 4), copy('Melodic Techno', '2023', 'Vera Stahl', 'Night Shift', 3)],
]
const unrated = [copy('Melodic Techno', '2024', 'Halden', 'Northern Relay', 0), copy('Disco', '2022', 'Paloma Reyes', 'Mirrorball Alley', 0), copy('Breaks', '2023', 'Sub Terrace', 'Loose Gravel', 0)]

const set = (file: string, title: string, date: string | null, change: Partial<TrackInfo>, tracks: string[] = []): SetEntry => ({
  track: track(date ? `01 Sets/${date.slice(0, 4)}` : '01 Sets', '', title, 0, date ?? '', { file_name: file, path: `${ROOT}/01 Sets/${date ? `${date.slice(0, 4)}/` : ''}${file}`, ...change }),
  date,
  track_list: tracks.join('\n'),
  filed: !!date,
})
const sets = [
  set('22-11-24 closing.mp3', '', null, { title: undefined, album: undefined, artist: undefined, duration_seconds: 7260 }),
  set('2024-09-14 Harbour Open Air.mp3', 'Harbour Open Air', '2024-09-14', { artist: 'DJ Demo', album: 'Pier 7', genre: 'House', rating: 5, duration_seconds: 7815 }, [
    '0:00 Ina Falk - Velvet Room',
    '6:10 Mira Sand - Kitchen Floor',
    '12:45 Rosa Quint - Harmattan',
    '19:20 Juno Park - Long Way Home',
    '25:05 Kessel & Moor - Turbine Hall',
  ]),
  set('2023-12-31 New Year.mp3', 'New Year', '2023-12-31', { artist: 'DJ Demo b2b Vera Stahl', album: 'Cellar Club', genre: 'Techno', rating: 4, duration_seconds: 10_920 }),
]

const vinylTrack = (id: string, position: string, genre: string, artist: string, title: string, stars: number) => ({
  ...{ path: `${ROOT}/${genre}/2019/[VINYL ${id}-${position}] ${artist} - ${title}.mp3`, location: `${genre}/2019` },
  ...{ position, stars, key: KEYS[hash(title) % KEYS.length]!, bpm: String(120 + (hash(title) % 12)), genre, artist, title },
})
const records = [
  {
    ...{ id: '000014', label: 'Quayside', release: 'Dockside Trio - Low Water EP', catno: 'QUAY 07', year: '2019' },
    tracks: [vinylTrack('000014', 'A1', 'Dub Techno', 'Dockside Trio', 'Low Water', 5), vinylTrack('000014', 'A2', 'Dub Techno', 'Dockside Trio', 'Silt', 4), vinylTrack('000014', 'B1', 'Deep House', 'Dockside Trio', 'Breakwater', 4)],
  },
  {
    ...{ id: '000015', label: 'Paper Moon', release: 'Paloma Reyes - Late Checkout', catno: 'PM 021', year: '2021' },
    tracks: [vinylTrack('000015', 'A', 'House', 'Paloma Reyes', 'Late Checkout', 5), vinylTrack('000015', 'B', 'Disco', 'Paloma Reyes', 'Room Service', 3)],
  },
]
const pressed = records.flatMap(({ id, year, tracks }) =>
  tracks.map(({ path, location, position, artist, title, stars }) => ({ location, track: track(location, artist, `[VINYL ${id}-${position}] ${title}`, stars, year, { path, file_name: path.split('/').pop()! }) })),
)
const draft: Draft = {
  ...{ id: '000016', discogs_url: '', artist: 'North Pier', title: 'Signal Fires EP', label: 'Breakwater', catno: 'BRK 012', year: '2022' },
  ...{ format: 'Vinyl, 12", EP', styles: 'Dub Techno', notes: '', cover_url: '', revision: 1, created: 1 },
  tracks: [
    { position: 'A1', artist: 'North Pier', title: 'Signal Fires', snippet: 'snippet-1.mp3' },
    { position: 'A2', artist: 'North Pier', title: 'Leeward', snippet: 'snippet-2.mp3' },
    { position: 'B1', artist: 'North Pier', title: 'Cold Anchor', snippet: null },
  ],
}

const playlist = {
  ...{ name: 'Summer crate', capped: false, total: null },
  tracks: [
    ['Ina Falk', 'Velvet Room'],
    ['Juno Park', 'Long Way Home'],
    ['Mira Sand', 'Kitchen Floor'],
    ['Halcyon Works', 'Tramlines'],
  ].map(([artists, title]) => ({ artists: artists!, title: title!, duration_seconds: 300 + (hash(title!) % 120) })),
}

/** 1,200 columns of low, mid and high: beats, with an intro, a break and an outro. */
function waveform(path: string) {
  const seed = hash(path)
  const breakAt = 480 + (seed % 200)
  const bands = Array.from({ length: 1200 }, (_, x) => {
    const quiet = x < 130 || x > 1080 || (x > breakAt && x < breakAt + 130)
    const beat = x % 6 < 2 ? 1 : 0.62
    const wave = 0.85 + 0.15 * Math.sin((x + seed) / 23)
    const noise = 0.8 + (hash(`${seed}${x}`) % 100) / 500
    return [quiet ? 38 : 118 * beat * wave, (quiet ? 34 : 72) * wave * noise, (quiet ? 14 : 34) * noise].map(Math.round)
  }).flat()
  return { bands, seconds: 360 }
}

/** Two soft shapes on a colour of the track's own. */
function cover(path: string) {
  const hue = hash(path) % 360
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64"><rect width="64" height="64" fill="hsl(${hue} 55% 32%)"/><circle cx="${18 + (hue % 28)}" cy="26" r="17" fill="hsl(${(hue + 50) % 360} 70% 58%)"/><path d="M0 64 64 ${30 + (hue % 20)}V64z" fill="hsl(${(hue + 200) % 360} 45% 22%)"/></svg>`
  return { mime: 'image/svg+xml', data: btoa(svg) }
}

/** Six minutes of silence, 8 bit at 8 kHz, for every player. */
function silence() {
  const samples = 8000 * 360
  const header = new DataView(new ArrayBuffer(44))
  const text = (at: number, value: string) => Array.from(value).forEach((letter, i) => header.setUint8(at + i, letter.charCodeAt(0)))
  text(0, 'RIFF')
  header.setUint32(4, 36 + samples, true)
  text(8, 'WAVEfmt ')
  header.setUint32(16, 16, true)
  header.setUint16(20, 1, true)
  header.setUint16(22, 1, true)
  header.setUint32(24, 8000, true)
  header.setUint32(28, 8000, true)
  header.setUint16(32, 1, true)
  header.setUint16(34, 8, true)
  text(36, 'data')
  header.setUint32(40, samples, true)
  return URL.createObjectURL(new Blob([header, new Uint8Array(samples).fill(128)], { type: 'audio/wav' }))
}

type Args = { path?: string; query?: string; title?: string; id?: number; request?: { path: string; genre: string; year: string } }
const phone = { on: true, url: 'http://192.168.1.20:4710', phones: 1 }
const answers: Record<string, (args: Args) => unknown> = {
  detect_library_root: () => ({ root: ROOT, incoming_dir_name: '00 New', status: 'ready' }),
  check_library_root: () => null,
  scan_library: () => ({ tracks: incoming, genres: GENRES, incoming_path: `${ROOT}/00 New` }),
  library_mp3s: () => [...library, ...pressed, ...incoming.map((found) => ({ location: '00 New', track: found }))],
  find_duplicates: () => duplicates,
  find_unrated: () => unrated,
  list_sets: () => sets,
  playlists_load: () => ({ revision: 1, playlists: [{ name: 'Warm-up', tracks: library.slice(4, 8).map((entry) => entry.track.path.slice(ROOT.length + 1)) }] }),
  track_waveform: ({ path }) => waveform(path ?? ''),
  track_cover: ({ path }) => cover(path ?? ''),
  track_beats: () => null,
  set_track_rating: () => null,
  sort_track: ({ request }) => ({ status: 'moved', moved_to: request!.path.replace('00 New', `${request!.genre}/${request!.year}`) }),
  export_rekordbox_db: () => ({ playlist_count: 13, added_count: 1, existing_count: 19, deleted_count: 0, relocated_count: 0, removed_count: 0, favorite_count: 5, refused: [] }),
  phone_configure: () => phone,
  phone_state: () => phone,
  vinyl_tools: () => ({ ffmpeg: true }),
  vinyl_has_token: () => true,
  vinyl_list_drafts: () => [draft],
  vinyl_records: () => records,
  vinyl_stickers: () => ({ records, printed: ['000014'] }),
  load_playlist: () => playlist,
  bandcamp_search: ({ query }) => (query === 'Juno Park Long Way Home' ? [{ artist: 'Juno Park', title: 'Long Way Home', url: 'https://junopark.bandcamp.com/track/long-way-home' }] : []),
  bandcamp_price: () => ({ amount: 1.5, currency: 'EUR' }),
  vinyl_candidates: ({ title }) => (title === 'Tramlines' ? [1] : []),
  vinyl_offer: () => ({ title: 'Tramlines EP', tracks: [{ artist: 'Halcyon Works', title: 'Tramlines' }], for_sale: 12 }),
  vinyl_price: () => ({ amount: 8.5, currency: 'EUR' }),
}

const audio = silence()

export const demoBackend: Backend = {
  onMac: true,
  call: async <T>(command: string, args: Record<string, unknown> = {}) => {
    const answer = answers[command]
    // Stops the tour: a picture of an error message must not end up in the README.
    if (!answer) throw new Error(`The tour has no answer for ${command}: add one in src/tour/demo.ts.`)
    return structuredClone(answer(args)) as T
  },
  fileUrl: () => audio,
  openLink: async () => {},
  pickAudio: async () => null,
  pickFolder: async () => null,
  onEvent: async () => () => {},
}
