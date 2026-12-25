import assert from 'node:assert/strict'
import { test } from 'node:test'
import { createCovers } from './covers.ts'

void test('a track without a picture gives none', async () => {
  const cover = createCovers(async () => null)
  assert.equal(await cover('/a.mp3'), null)
})

void test('a picture that fails to load gives none and is asked for again next time', async () => {
  let calls = 0
  const cover = createCovers(async () => {
    if (++calls === 1) throw new Error('broken')
    return { mime: 'image/png', data: 'AAAA' }
  })
  assert.equal(await cover('/a.mp3'), null)
  assert.equal(await cover('/a.mp3'), 'data:image/png;base64,AAAA')
})

void test('a picture already read is returned without a second call', async () => {
  let calls = 0
  const cover = createCovers(async () => (++calls, { mime: 'image/jpeg', data: 'QQ==' }))
  assert.equal(await cover('/a.mp3'), 'data:image/jpeg;base64,QQ==')
  assert.equal(await cover('/a.mp3'), 'data:image/jpeg;base64,QQ==')
  assert.equal(calls, 1)
})

void test('the cache keeps the newest pictures only', async () => {
  let calls = 0
  const cover = createCovers(async () => (++calls, { mime: 'image/png', data: 'AA' }), 2)
  for (const path of ['/a', '/b', '/c']) await cover(path)
  await cover('/a')
  assert.equal(calls, 4)
})

void test('at most three pictures are read at a time and a row that left the screen is not read', async () => {
  let running = 0
  let most = 0
  const release: (() => void)[] = []
  const loaded: string[] = []
  const cover = createCovers(async (path) => {
    loaded.push(path)
    most = Math.max(most, ++running)
    await new Promise<void>((resolve) => release.push(resolve))
    running--
    return null
  })
  const all = ['/1', '/2', '/3', '/4'].map((path) => cover(path))
  const gone = cover('/5', () => false)
  await new Promise((resolve) => setImmediate(resolve))
  assert.equal(running, 3)
  while (release.length) release.shift()!()
  await new Promise((resolve) => setImmediate(resolve))
  while (release.length) release.shift()!()
  await Promise.all([...all, gone])
  assert.equal(most, 3)
  assert.ok(!loaded.includes('/5'))
})
