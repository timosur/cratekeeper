export type StickerTrack = { path: string; position: string; stars: number; key: string; bpm: string; genre: string; artist: string; title: string }
export type StickerRecord = { id: string; label: string; release: string; tracks: StickerTrack[] }
export type Sticker = { header: string; lines: string[]; pt: number }

export const PER_SHEET = 12
const MAX_PT = 9
const MIN_PT = 6

/** Missing fields go together with their separator. */
const joined = (fields: string[]) => fields.filter(Boolean).join(' - ')

export const trackLine = (track: StickerTrack) =>
  joined([track.position, track.stars ? `${track.stars}✳` : '', track.key, track.bpm, track.genre, track.artist, track.title])

/** One sticker at the largest size that fits, or several at the smallest size, marked (1/2), (2/2). */
export function stickersFor(record: StickerRecord, fits: (sticker: Sticker) => boolean): Sticker[] {
  const header = joined([record.id, record.label, record.release])
  const lines = record.tracks.map(trackLine)
  for (let pt = MAX_PT; pt >= MIN_PT; pt -= 0.5) {
    const sticker = { header, lines, pt }
    if (fits(sticker)) return [sticker]
  }
  const parts: string[][] = [[]]
  for (const line of lines) {
    const part = parts[parts.length - 1]!
    // "(99/99)" is at least as wide as the real marker, which is only known once all parts are.
    if (part.length && !fits({ header: `${header} (99/99)`, lines: [...part, line], pt: MIN_PT })) parts.push([line])
    else part.push(line)
  }
  if (parts.length === 1) return [{ header, lines, pt: MIN_PT }]
  return parts.map((part, index) => ({ header: `${header} (${index + 1}/${parts.length})`, lines: part, pt: MIN_PT }))
}

/** Sheets of 12 positions; the ones before `start` (1–12) stay blank on the first sheet. */
export function toSheets(stickers: Sticker[], start: number): (Sticker | null)[][] {
  const slots = [...Array<null>(start - 1).fill(null), ...stickers]
  return Array.from({ length: Math.ceil(slots.length / PER_SHEET) }, (_, sheet) => slots.slice(sheet * PER_SHEET, (sheet + 1) * PER_SHEET))
}
