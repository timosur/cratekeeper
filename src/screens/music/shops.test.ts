import assert from 'node:assert/strict'
import { test } from 'node:test'
import { bandcampSearch, beatportSearch, googleSearch } from './shops.ts'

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
