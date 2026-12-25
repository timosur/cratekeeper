import assert from 'node:assert/strict'
import { test } from 'node:test'
import { knownPaths, movePosition, POSITIONS_KEY, readPositions } from './sets.ts'

function memory(stored = new Map<string, string>()) {
  return { getItem: (key: string) => stored.get(key) ?? null, setItem: (key: string, value: string) => void stored.set(key, value) }
}

void test('a moved position follows the new name and replaces what was left under it', () => {
  const storage = memory()
  storage.setItem(POSITIONS_KEY, JSON.stringify({ a: 10, b: 20 }))
  movePosition(storage, 'a', 'b')
  assert.deepEqual(readPositions(storage), { b: 10 })
  movePosition(storage, 'none', 'b')
  assert.deepEqual(readPositions(storage), {})
})

void test('damaged storage counts as empty', () => {
  for (const damaged of ['{', 'null', '7', '"x"', '[1]', '{"a":"b","c":-1}']) {
    assert.deepEqual(readPositions(memory(new Map([[POSITIONS_KEY, damaged]]))), {}, damaged)
  }
})

void test('the player knows the paths once library and sets are both read', () => {
  const [track, set] = [{ track: { path: '/m/House/a.mp3' } }, { track: { path: '/m/01 Sets/b.mp3' } }]
  assert.deepEqual(knownPaths([track], [set]), new Set([track.track.path, set.track.path]))
  assert.equal(knownPaths(null, [set]), null)
  assert.equal(knownPaths([track], null), null)
})
