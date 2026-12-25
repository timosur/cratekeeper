import assert from 'node:assert/strict'
import { test } from 'node:test'
import { bandcampPriceLine, bandcampSearch, beatportSearch, checkingLine, discogsButton, googleSearch, stoppedLine, tokenNote, vinylLine } from './shops.ts'

const query = (address: string) => new URL(address).searchParams.get('q')
const where = (address: string) => address.split('?')[0]
const artists = 'Tyler, The Creator,\u00a0-M-'
const title = 'A&B #1? "Loud" (VIP) [x] -Dub'

void test('Beatport is searched for artists and title', () => {
  const address = beatportSearch('Charlotte de Witte', 'The Portal')
  assert.equal(where(address), 'https://www.beatport.com/search/tracks')
  assert.equal(query(address), 'Charlotte de Witte The Portal')
})

void test('Beatport and Bandcamp searches keep special characters as text', () => {
  for (const address of [beatportSearch(artists, title), bandcampSearch(artists, title)]) {
    assert.equal(query(address), 'Tyler, The Creator -M- A&B #1? "Loud" (VIP) [x] -Dub')
    assert.equal(new URL(address).hash, '')
  }
})

void test('Bandcamp is searched for tracks', () => {
  const address = bandcampSearch('A', 'B')
  assert.equal(where(address), 'https://bandcamp.com/search')
  assert.equal(new URL(address).searchParams.get('item_type'), 't')
})

void test('Google is asked for the track in the shops', () => {
  const address = googleSearch('Charlotte de Witte', 'The Portal')
  assert.equal(where(address), 'https://www.google.com/search')
  assert.equal(query(address), 'Charlotte de Witte The Portal buy (beatport OR bandcamp OR traxsource OR junodownload)')
})

void test('quotes, brackets and a leading minus reach Google as plain words', () => {
  assert.equal(
    query(googleSearch(artists, title)),
    'Tyler The Creator M A B 1 Loud VIP x Dub buy (beatport OR bandcamp OR traxsource OR junodownload)',
  )
  assert.equal(query(googleSearch('Кино', 'Déjà')), 'Кино Déjà buy (beatport OR bandcamp OR traxsource OR junodownload)')
})

void test('a Bandcamp price is named in the currency of its page', () => {
  assert.equal(bandcampPriceLine({ amount: 1, currency: 'GBP' }), 'MP3: £1.00 on Bandcamp')
  assert.equal(bandcampPriceLine({ amount: 2.5, currency: 'USD' }), 'MP3: $2.50 on Bandcamp')
})

void test('a page without a minimum price is free or name your price', () => {
  assert.equal(bandcampPriceLine({ amount: 0, currency: 'GBP' }), 'MP3: free or name your price on Bandcamp')
})

void test('a vinyl for sale is named with its worldwide price and the number of copies', () => {
  const vinyl = { id: 1, title: 'Lux EP', offer: { price: { amount: 8.5, currency: 'EUR' }, count: 12 } }
  assert.equal(vinylLine(vinyl).join(''), 'Vinyl: Lux EP · from €8.50 worldwide, 12 for sale')
})

void test('a vinyl without copies is none for sale', () => {
  assert.equal(vinylLine({ id: 1, title: 'Lux EP' }).join(''), 'Vinyl: Lux EP · none for sale')
})

void test('a matched release opens its offers that ship from Germany', () => {
  assert.deepEqual(discogsButton({ id: 2890849, title: 'ISAM' }, 'Amon Tobin', 'Lost & Found'), {
    label: 'Vinyl in Germany',
    address: 'https://www.discogs.com/sell/release/2890849?ships_from=Germany',
  })
})

void test('without a match the marketplace is searched for vinyl that ships from Germany', () => {
  const { label, address } = discogsButton(undefined, 'Charlotte de Witte', 'The Portal')
  assert.equal(label, 'Search Discogs')
  assert.equal(where(address), 'https://www.discogs.com/sell/list')
  assert.deepEqual([...new URL(address).searchParams], [['q', 'Charlotte de Witte The Portal'], ['format', 'Vinyl'], ['ships_from', 'Germany']])
})

void test('the Discogs search keeps special characters as text', () => {
  const { address } = discogsButton(undefined, artists, title)
  assert.equal(query(address), 'Tyler, The Creator -M- A&B #1? "Loud" (VIP) [x] -Dub')
  assert.equal(new URL(address).searchParams.get('ships_from'), 'Germany')
  assert.equal(new URL(address).hash, '')
})

void test('the progress and the reason of a stopped check name the shop', () => {
  assert.equal(checkingLine('Discogs', { done: 12, total: 40 }), 'Checking Discogs… 12 of 40')
  assert.equal(stoppedLine('Discogs', 'Discogs rejected the token.'), 'Discogs check stopped: Discogs rejected the token.')
})

void test('without a token the note says where to enter it, on the Mac and on a phone', () => {
  assert.equal(tokenNote(true), 'Enter a Discogs token under Add vinyl to see vinyls and their prices.')
  assert.equal(tokenNote(false), 'Enter the Discogs token on the Mac under Add vinyl to see vinyls and their prices.')
})
