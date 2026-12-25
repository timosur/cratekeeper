import assert from 'node:assert/strict'
import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { test } from 'node:test'

const PHONE = '@media (max-width: 700px), (pointer: coarse)'

void test('every rule for the phone also holds on a phone held sideways, which is wider than 700 px', () => {
  const src = join(import.meta.dirname, '..')
  const sheets = readdirSync(src, { recursive: true, encoding: 'utf8' }).filter((name) => name.endsWith('.css'))
  const narrowOnly = sheets.flatMap((name) =>
    (readFileSync(join(src, name), 'utf8').match(/@media[^{]*max-width: 700px[^{]*\{/g) ?? []).filter((query) => !query.startsWith(PHONE)).map((query) => `${name}: ${query}`),
  )
  assert.deepEqual(narrowOnly, [])
  assert.ok(sheets.some((name) => readFileSync(join(src, name), 'utf8').includes(PHONE)))
})
