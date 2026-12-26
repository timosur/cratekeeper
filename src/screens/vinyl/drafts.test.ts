import assert from 'node:assert/strict'
import { test } from 'node:test'
import { clock, draftMatches, missingCount, ofNeedSnippet, releaseIdFromUrl, stillNeedSnippet, type Draft } from './drafts.ts'

const draft: Draft = {
  id: '000016',
  discogs_url: '',
  artist: 'Definition',
  title: 'Lux EP',
  label: 'Definition:Music',
  catno: 'DEF 01',
  year: '2020',
  format: '12"',
  styles: '',
  notes: '',
  cover_url: '',
  tracks: [
    { position: 'A1', artist: 'Definition', title: 'Raven', snippet: 'a1.wav' },
    { position: 'B1', artist: 'Definition', title: 'Lux', snippet: null },
  ],
}

void test('pasted Discogs release URLs give the release, anything else is a search', () => {
  assert.equal(releaseIdFromUrl('https://www.discogs.com/release/123-Definition-Lux'), 123)
  assert.equal(releaseIdFromUrl('https://www.discogs.com/de/release/123'), 123)
  assert.equal(releaseIdFromUrl('https://www.discogs.com/master/123'), undefined)
  assert.equal(releaseIdFromUrl('DEF 01'), undefined)
})

void test('drafts are filtered by ID, release and track titles', () => {
  for (const filter of ['', ' 000016 ', 'lux ep', 'def 01', 'RAVEN']) assert.equal(draftMatches(draft, filter), true, filter)
  assert.equal(draftMatches(draft, 'other'), false)
})

void test('tracks without a snippet are counted as missing', () => {
  assert.equal(missingCount(draft), 1)
})

void test('times are shown to a tenth of a second', () => {
  assert.equal(clock(65.25), '1:05.3')
  assert.equal(clock(-1), '0:00.0')
  assert.equal(clock(null), '')
})

void test('the count of tracks without a snippet takes the verb of one or several', () => {
  assert.equal(stillNeedSnippet(1), '1 track still needs a snippet')
  assert.equal(stillNeedSnippet(2), '2 tracks still need a snippet')
  assert.equal(ofNeedSnippet(1, 3), '1 of 3 needs a snippet')
  assert.equal(ofNeedSnippet(2, 3), '2 of 3 need a snippet')
})
