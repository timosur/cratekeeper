import assert from 'node:assert/strict'
import { existsSync, readFileSync } from 'node:fs'
import { test } from 'node:test'

const PAGES = ['index', 'coffee', 'legal', 'privacy']
const file = (path) => new URL(`public/${path}`, import.meta.url)
const read = (language, page) => readFileSync(file(`${language}/${page}.html`), 'utf8')
const links = (html) => [...html.matchAll(/<a [^>]*href="([^"]+)"/g)].map((match) => match[1])

test('every link inside the site leads to a page that exists', () => {
  for (const language of ['de', 'en'])
    for (const page of PAGES)
      for (const link of links(read(language, page)).filter((href) => href.startsWith('/')))
        assert.ok(existsSync(file(link.endsWith('/') ? `${link.slice(1)}index.html` : `${link.slice(1)}.html`)), `${language}/${page}: ${link}`)
})

test('both languages have the same links, and the switch leads to the same page', () => {
  const swapped = { '/de/': '/en/', '/en/': '/de/' }
  for (const page of PAGES)
    assert.deepEqual(links(read('de', page)).map((href) => href.replace(/^\/(de|en)\//, (start) => swapped[start])), links(read('en', page)))
})

test('every page has the legal notice and the privacy note in its footer', () => {
  for (const language of ['de', 'en'])
    for (const page of PAGES) {
      const footer = links(read(language, page).split('<footer>')[1])
      assert.ok(footer.includes(`/${language}/legal`) && footer.includes(`/${language}/privacy`), `${language}/${page}`)
    }
})
