// The date and name the form offers for a set, without React so it can be tested on its own.
import type { TrackInfo } from '../../shared/tracks.ts'

/** `fromFile` is true when the date is only the file's modification date. */
export type Suggestion = { date: string; name: string; fromFile: boolean }

// Year first, or day first with a two- or four-digit year; one separator throughout.
const DATE = /(?<!\d)(?:(\d{4})([-._])(\d\d)\2(\d\d)|(\d\d)([-._])(\d\d)\6(\d{4}|\d\d))(?!\d)/g

const pad = (number: number) => String(number).padStart(2, '0')

/** "2024-11-22", or null for a day the calendar doesn't have. */
function realDay(year: number, month: number, day: number) {
  const date = new Date(Date.UTC(year, month - 1, day))
  return date.getUTCMonth() === month - 1 && date.getUTCDate() === day ? `${year}-${pad(month)}-${pad(day)}` : null
}

export const stem = (fileName: string) => fileName.replace(/\.[^.]+$/, '')

function fromName(name: string) {
  for (const match of name.matchAll(DATE)) {
    const [text, year, , month, day, dayFirst, , monthSecond, yearLast] = match
    const date = year ? realDay(Number(year), Number(month), Number(day)) : realDay(Number(yearLast!.length === 2 ? `20${yearLast}` : yearLast), Number(monthSecond), Number(dayFirst))
    if (!date) continue
    const around = [name.slice(0, match.index).replace(/[\s\-._]+$/, ''), name.slice(match.index + text.length).replace(/^[\s\-._]+/, '')]
    return { date, name: around.filter(Boolean).join(' ') }
  }
  return null
}

/** From the tags of a set filed before (`date`), else from the file name, else the file's own date. */
export function suggest(track: Pick<TrackInfo, 'file_name' | 'title' | 'modified_epoch'>, date: string | null): Suggestion {
  const named = fromName(stem(track.file_name))
  const name = named ? named.name : stem(track.file_name)
  if (date) return { date, name: track.title || name, fromFile: false }
  if (named) return { ...named, fromFile: false }
  const modified = new Date(track.modified_epoch * 1000)
  return { date: `${modified.getFullYear()}-${pad(modified.getMonth() + 1)}-${pad(modified.getDate())}`, name, fromFile: true }
}
