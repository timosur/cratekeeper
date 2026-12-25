// What the "Sync to SD card…" dialog says and decides, without React so it can be tested on its own.
import { SETS_DIR, yearOfSet, type LibraryId } from '../../shared/tracks.ts'

export type CardChoices = { card: string; genres: string[]; playlists: string[] }
export type CardPlan = { copy: string[]; copy_bytes: number; remove: string[]; free_bytes: number | null }
export type CardResult = { copied: number; removed: number; failed: string[] }
type Call = <T>(command: string, args: Record<string, unknown>) => Promise<T>
type Store = Pick<Storage, 'getItem' | 'setItem'>
type Request = CardChoices & { library: LibraryId; root: string }

/** The card dialog is for the Mac: a phone has no SD card. */
export const offersCardSync = (onMac: boolean) => onMac

const MB = 1024 * 1024
const count = (n: number) => n.toLocaleString('en-US')
const tracks = (n: number) => `${n} track${n === 1 ? '' : 's'}`

export function loadChoices(store: Store, library: LibraryId): CardChoices {
  const empty = { card: '', genres: [], playlists: [] }
  try {
    const saved = JSON.parse(store.getItem(`cardSync.${library}`) ?? 'null') as Partial<CardChoices> | null
    const texts = (list: unknown) => (Array.isArray(list) ? list.filter((item): item is string => typeof item === 'string') : [])
    return saved ? { card: typeof saved.card === 'string' ? saved.card : '', genres: texts(saved.genres), playlists: texts(saved.playlists) } : empty
  } catch {
    return empty
  }
}

export const saveChoices = (store: Store, library: LibraryId, choices: CardChoices) => store.setItem(`cardSync.${library}`, JSON.stringify(choices))

/** Genres with their years; without years (Commercial) the lists are empty. */
export function genreOptions(entries: { genre: string; year: string }[], hasYears: boolean) {
  const years = new Map<string, Set<string>>()
  for (const { genre, year } of entries) {
    const set = years.get(genre) ?? new Set<string>()
    if (hasYears && year) set.add(year)
    years.set(genre, set)
  }
  return [...years].sort(([a], [b]) => a.localeCompare(b)).map(([genre, set]) => ({ genre, years: [...set].sort().reverse() }))
}

/** The sets as entries of the folder "01 Sets": only MP3s are copied, and only a filed one has a year. */
export function setChoices(sets: { filed: boolean; track: { path: string; extension: string } }[] | null) {
  return (sets ?? [])
    .filter(({ track }) => track.extension.toLowerCase() === 'mp3')
    .map(({ filed, track }) => ({ genre: SETS_DIR, year: filed ? yearOfSet(track.path) : '' }))
}

/** A genre is picked whole as `Genre`, or by year as `Genre/Year`. */
export const genrePicked = (picked: string[], genre: string) => picked.includes(genre)
export const yearPicked = (picked: string[], genre: string, year: string) => picked.includes(genre) || picked.includes(`${genre}/${year}`)

export function toggleGenre(picked: string[], genre: string) {
  const some = picked.includes(genre) || picked.some((item) => item.startsWith(`${genre}/`))
  const rest = picked.filter((item) => item !== genre && !item.startsWith(`${genre}/`))
  return some ? rest : [...rest, genre]
}

export function toggleYear(picked: string[], genre: string, year: string, allYears: string[]) {
  const key = `${genre}/${year}`
  if (picked.includes(genre)) return [...picked.filter((item) => item !== genre), ...allYears.filter((other) => other !== year).map((other) => `${genre}/${other}`)]
  return picked.includes(key) ? picked.filter((item) => item !== key) : [...picked, key]
}

const needed = (plan: CardPlan) => Math.ceil(plan.copy_bytes / MB)

export function summaryText(plan: CardPlan) {
  const free = plan.free_bytes === null ? 'Free space unknown.' : `${count(Math.floor(plan.free_bytes / MB))} MB free.`
  return `Copies ${tracks(plan.copy.length)} (${count(needed(plan))} MB), removes ${plan.remove.length} from the card. ${free}`
}

/** Unknown free space doesn't stop the sync. */
export const fits = (plan: CardPlan) => plan.free_bytes === null || plan.copy_bytes <= plan.free_bytes

export const notEnoughText = (plan: CardPlan) => `Not enough space on the card: ${count(needed(plan))} MB needed, ${count(Math.floor((plan.free_bytes ?? 0) / MB))} MB free.`

export const resultText = (result: CardResult, total: number) =>
  `Synced ${result.copied} of ${total} tracks.` + (result.failed.length ? ` ${result.failed.length} failed: ${result.failed.join('; ')}` : '')

/** Only `card_plan` runs here; nothing is written. */
export async function checkCard(call: Call, request: Request): Promise<{ plan: CardPlan } | { error: string }> {
  try {
    return { plan: await call<CardPlan>('card_plan', { request }) }
  } catch (error) {
    return { error: String(error) }
  }
}

export async function syncCard(call: Call, request: Request, total: number): Promise<string> {
  try {
    return resultText(await call<CardResult>('card_sync', { request }), total)
  } catch (error) {
    return String(error)
  }
}
