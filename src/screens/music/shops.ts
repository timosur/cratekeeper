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
