// Where to search for a playlist track. `artists` is Spotify's list, joined by a comma and a no-break space.

import { artistNames } from '../../shared/tracks.ts'

const words = (artists: string, title: string) => `${artistNames(artists).join(' ')} ${title}`
const search = (address: string, params: Record<string, string>) => `${address}?${new URLSearchParams(params).toString()}`

export const beatportSearch = (artists: string, title: string) => search('https://www.beatport.com/search/tracks', { q: words(artists, title) })

export const bandcampSearch = (artists: string, title: string) => search('https://bandcamp.com/search', { q: words(artists, title), item_type: 't' })

export function googleSearch(artists: string, title: string) {
  // Without punctuation nothing is read as an operator, such as quotes or a leading "-".
  const plain = words(artists, title).replace(/[^\p{L}\p{M}\p{N}]+/gu, ' ').trim()
  return search('https://www.google.com/search', { q: `${plain} buy (beatport OR bandcamp OR traxsource OR junodownload)` })
}

export type Price = { amount: number; currency: string }

const money = ({ amount, currency }: Price) => new Intl.NumberFormat('en-US', { style: 'currency', currency }).format(amount)

export function bandcampPriceLine({ amount, currency }: Price) {
  const price = amount === 0 ? 'free or name your price' : money({ amount, currency })
  return `MP3: ${price} on Bandcamp`
}

/** A release that has the track; `offer` only when copies are for sale. */
export type Vinyl = { id: number; title: string; offer?: { price: Price; count: number } }

/** In two parts, so that a long release title can be cut and the price stays whole. */
export function vinylLine({ title, offer }: Vinyl): [string, string] {
  const sale = offer ? `from ${money(offer.price)} worldwide, ${offer.count} for sale` : 'none for sale'
  return [`Vinyl: ${title}`, ` · ${sale}`]
}

/** Discogs' offers of the matched release, or its marketplace search; both only for copies that ship from Germany. */
export function discogsButton(vinyl: Vinyl | undefined, artists: string, title: string) {
  if (vinyl) return { label: 'Vinyl in Germany', address: search(`https://www.discogs.com/sell/release/${vinyl.id}`, { ships_from: 'Germany' }) }
  return { label: 'Search Discogs', address: search('https://www.discogs.com/sell/list', { q: words(artists, title), format: 'Vinyl', ships_from: 'Germany' }) }
}

export const checkingLine = (shop: string, { done, total }: { done: number; total: number }) => `Checking ${shop}… ${done} of ${total}`

export const stoppedLine = (shop: string, reason: string) => `${shop} check stopped: ${reason}`

export const tokenNote = (onMac: boolean) => `Enter ${onMac ? 'a Discogs token' : 'the Discogs token on the Mac'} under Add vinyl to see vinyls and their prices.`
