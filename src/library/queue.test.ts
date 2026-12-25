import assert from 'node:assert/strict'
import { test } from 'node:test'
import { current, next, played, previous, skip, start, startShuffled, toggleShuffle, type Queue, type QueueItem } from './queue.ts'

const item = (name: string): QueueItem => ({ path: `/electronic/${name}.mp3`, label: name })
const names = (queue: Queue) => queue.order.map((index) => queue.items[index]!.label).join('')
const seeded = () => {
  let seed = 7
  return () => ((seed = (seed * 48271) % 2147483647) / 2147483647)
}

void test('the next track follows, and the end of the list ends the queue on the last track', () => {
  const queue = start(['A', 'B', 'C'].map(item), 0, false)
  const second = next(queue)!
  assert.equal(current(second).label, 'B')
  const last = next(second)!
  assert.equal(current(last).label, 'C')
  assert.equal(next(last), null)
  assert.equal(current(last).label, 'C')
})

void test('a filtered list plays in the order it was shown', () => {
  const queue = start(['B', 'D'].map(item), 0, false)
  assert.equal(current(next(queue)!).label, 'D')
})

void test('the queue keeps its tracks when the list it came from changes', () => {
  const list = ['A', 'B', 'C'].map(item)
  const queue = start(list, 0, false)
  list.splice(1, 1)
  assert.equal(current(next(queue)!).label, 'B')
})

const rest = (queue: Queue) => {
  const seen: string[] = []
  for (let at: Queue | null = queue; at; at = next(at)) seen.push(current(at).label)
  return seen
}
const twenty = Array.from({ length: 20 }, (_, index) => item(String.fromCharCode(65 + index)))

void test('a shuffled start plays the current track then only the tracks after it, each once', () => {
  const queue = start(twenty, 5, true, seeded())
  const labels = rest(queue)
  assert.equal(labels[0], 'F')
  assert.deepEqual([...labels].sort(), 'FGHIJKLMNOPQRST'.split(''))
})

void test('shuffle turned on halfway shuffles only what comes after and plays each of it once', () => {
  let queue = start(twenty, 0, false)
  for (let i = 0; i < 14; i++) queue = next(queue)!
  assert.equal(current(queue).label, 'O')
  const on = toggleShuffle(queue, seeded())
  assert.deepEqual(on.order.slice(0, 15), queue.order.slice(0, 15))
  const labels = rest(on).slice(1)
  assert.deepEqual([...labels].sort(), 'PQRST'.split(''))
})

void test('shuffle all plays every track once whichever comes first', () => {
  const labels = rest(startShuffled(twenty, seeded()))
  assert.deepEqual([...labels].sort(), twenty.map((entry) => entry.label))
})

void test('turning shuffle off continues with the track after the current one in list order', () => {
  const shuffledQueue = toggleShuffle(start(['A', 'B', 'C', 'D'].map(item), 1, false), seeded())
  assert.equal(shuffledQueue.shuffle, true)
  assert.equal(current(shuffledQueue).label, 'B')
  const plain = toggleShuffle(shuffledQueue)
  assert.equal(plain.shuffle, false)
  assert.equal(names(plain), 'ABCD')
  assert.equal(current(plain).label, 'B')
  assert.equal(current(next(plain)!).label, 'C')
})

void test('previous restarts after 3 seconds and goes back before that', () => {
  const second = next(start(['A', 'B'].map(item), 0, false))!
  assert.equal(previous(second, 4).restart, true)
  const back = previous(second, 2)
  assert.equal(back.restart, false)
  assert.equal(current(back.queue).label, 'A')
  assert.equal(previous(back.queue, 1).restart, true)
})

void test('three skips in a row stop the queue and a track that played starts the count again', () => {
  let queue: Queue | null = start(['A', 'B', 'C', 'D', 'E'].map(item), 0, false)
  queue = skip(queue)
  queue = skip(queue!)
  assert.equal(current(queue!).label, 'C')
  assert.equal(skip(queue!), null)
  assert.equal(current(skip(played(queue!))!).label, 'D')
})
