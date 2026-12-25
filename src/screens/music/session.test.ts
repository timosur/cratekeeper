import assert from 'node:assert/strict'
import { test } from 'node:test'
import { libraryFolders } from './match.ts'
import { createSession } from './session.ts'
import { installBackend } from '../../shared/backend.ts'
import { tauriBackend } from '../../shared/tauriBackend.ts'

installBackend(tauriBackend)

type Call = { command: string; args: Record<string, string>; answer: (value: unknown) => void; fail: (error: string) => void }

/** Holds every `invoke` until the test answers it, in place of the Tauri backend. */
function mockInvoke() {
  const calls: Call[] = []
  Object.assign(globalThis, {
    window: {
      __TAURI_INTERNALS__: {
        invoke: (command: string, args: Record<string, string>) => new Promise((answer, fail) => calls.push({ command, args, answer, fail })),
      },
    },
  })
  return calls
}

const settle = () => new Promise((done) => setImmediate(done))
const playlist = (name: string, ...titles: string[]) => ({ name, capped: false, total: null, tracks: titles.map((title) => ({ title, artists: 'Oxia,\u00a0Space 92', duration_seconds: 1 })) })
const hit = (title: string, url: string | null = `https://x.bandcamp.com/track/${title}`) => ({ title, artist: 'Oxia', url })
const nothingOwned = () => undefined

/** A session that has loaded these titles and knows what the library has. */
async function loaded(titles: string[], folderOf: (track: { title: string }) => string | undefined = nothingOwned) {
  const calls = mockInvoke()
  const session = createSession()
  void session.setLibrary(folderOf)
  void session.load('link')
  calls[0]!.answer(playlist('P', ...titles))
  await settle()
  const lookups = () => calls.filter((call) => call.command === 'bandcamp_search')
  const answer = async (value: unknown) => {
    lookups().at(-1)!.answer(value)
    await settle()
  }
  return { calls, session, lookups, answer, state: () => session.snapshot() }
}

void test('only missing tracks are looked up, one after the other, with the progress', async () => {
  const { lookups, answer, state } = await loaded(['A - Radio Edit', 'Owned', 'B'], (track) => (track.title === 'Owned' ? 'House' : undefined))
  assert.deepEqual(lookups().map((call) => call.args), [{ query: 'Oxia A' }])
  assert.deepEqual(state().checking, { done: 0, total: 2 })

  await answer([hit('A')])
  assert.deepEqual(lookups().map((call) => call.args.query), ['Oxia A', 'Oxia B'])
  assert.deepEqual(state().checking, { done: 1, total: 2 })
  assert.equal(state().links[0], 'https://x.bandcamp.com/track/A')

  await answer([])
  assert.equal(state().checking, null)
  assert.equal(lookups().length, 2)
})

void test('bootlegs, other tracks and pages on an own domain are not offered', async () => {
  const { answer, state } = await loaded(['A', 'B'])
  await answer([hit('A (Some Bootleg)'), { ...hit('A'), artist: 'Someone' }])
  await answer([hit('B', null)])
  assert.deepEqual([state().links[0], state().links[1]], [undefined, undefined])
})

void test('lookups wait for the library', async () => {
  const calls = mockInvoke()
  const session = createSession()
  void session.load('link')
  calls[0]!.answer(playlist('P', 'A'))
  await settle()
  assert.equal(calls.length, 1)

  void session.setLibrary(nothingOwned)
  assert.equal(calls.length, 2)
})

void test('a track that arrives in the library meanwhile is not looked up, and one that leaves it brings no new request', async () => {
  const { session, lookups, answer, state } = await loaded(['A', 'B', 'C'], (track) => (track.title === 'C' ? 'House' : undefined))
  void session.setLibrary((track) => (track.title === 'B' ? '00 New' : undefined))
  await answer([])
  assert.equal(lookups().length, 1)
  assert.equal(state().checking, null)
})

void test('a failed lookup stops the check, and Continue takes it up at the same track', async () => {
  const { session, lookups, answer, state } = await loaded(['A', 'B'])
  lookups()[0]!.fail('Bandcamp answered 429.')
  await settle()
  assert.equal(state().stopped, 'Bandcamp answered 429.')
  assert.equal(state().checking, null)
  void session.setLibrary(nothingOwned)
  assert.equal(lookups().length, 1)

  void session.resume()
  assert.equal(state().stopped, null)
  assert.equal(lookups()[1]!.args.query, 'Oxia A')
  await answer([])
  assert.equal(lookups()[2]!.args.query, 'Oxia B')
})

void test('another playlist drops the remaining lookups of the previous one', async () => {
  const { calls, session, lookups, state } = await loaded(['A', 'B'])
  const late = lookups()[0]!
  void session.load('other')
  calls.at(-1)!.answer(playlist('Q', 'Z'))
  await settle()
  late.answer([hit('A')])
  await settle()

  assert.deepEqual(lookups().map((call) => call.args.query), ['Oxia A', 'Oxia Z'])
  assert.equal(state().links[0], undefined)
  assert.deepEqual(state().checking, { done: 0, total: 1 })
})

void test('when loading fails the listed playlist, its results and its lookups stay', async () => {
  const { calls, session, lookups, answer, state } = await loaded(['A', 'B'])
  await answer([hit('A')])
  const failing = session.load('broken')
  assert.equal(state().isLoading, true)
  calls.at(-1)!.fail('Spotify says no.')
  await assert.rejects(failing, /Spotify says no/)

  assert.equal(state().isLoading, false)
  assert.equal(state().playlist?.name, 'P')
  assert.equal(state().links[0], 'https://x.bandcamp.com/track/A')
  lookups().at(-1)!.answer([hit('B')])
  await settle()
  assert.equal(state().links[1], 'https://x.bandcamp.com/track/B')
})

void test('a slower, older load does not replace a newer one', async () => {
  const calls = mockInvoke()
  const session = createSession()
  const older = session.load('older')
  const failingOlder = session.load('failing')
  const newer = session.load('newer')
  calls[2]!.answer(playlist('Newer'))
  assert.equal(await newer, true)
  calls[0]!.answer(playlist('Older'))
  calls[1]!.fail('late failure')

  assert.equal(await older, false)
  assert.equal(await failingOlder, false)
  assert.equal(session.snapshot().playlist?.name, 'Newer')
})

void test('a closed session asks Bandcamp nothing more', async () => {
  const { session, lookups, answer } = await loaded(['A', 'B'])
  session.close()
  await answer([])
  assert.equal(lookups().length, 1)
})

void test('a track lying directly in the library folder is not looked up', async () => {
  const library = [{ location: '', track: { file_name: 'a.mp3', artist: 'Oxia', title: 'A' } }]
  const owned = libraryFolders(library, [], '00 New')
  const { lookups } = await loaded(['A', 'B'], (track) => owned(track as { title: string; artists: string }))
  assert.deepEqual(lookups().map((call) => call.args.query), ['Oxia B'])
})
