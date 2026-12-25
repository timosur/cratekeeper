import assert from 'node:assert/strict'
import { mock, test } from 'node:test'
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

// Long enough for a pause of 0, which is a timer too.
const settle = () => new Promise((done) => setTimeout(done, 5))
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
  const prices = () => calls.filter((call) => call.command === 'bandcamp_price')
  /** Answers the search, and the price that a match brings with it. */
  const answer = async (value: unknown, price?: unknown) => {
    lookups().at(-1)!.answer(value)
    await settle()
    if (calls.at(-1)!.command === 'bandcamp_price') {
      calls.at(-1)!.answer(price)
      await settle()
    }
  }
  return { calls, session, lookups, prices, answer, state: () => session.snapshot() }
}

void test('only missing tracks are looked up, one after the other, with the progress', async () => {
  const { lookups, answer, state } = await loaded(['A - Radio Edit', 'Owned', 'B'], (track) => (track.title === 'Owned' ? 'House' : undefined))
  assert.deepEqual(lookups().map((call) => call.args), [{ query: 'Oxia A' }])
  assert.deepEqual(state().bandcamp.checking, { done: 0, total: 2 })

  await answer([hit('A')])
  assert.deepEqual(lookups().map((call) => call.args.query), ['Oxia A', 'Oxia B'])
  assert.deepEqual(state().bandcamp.checking, { done: 1, total: 2 })
  assert.equal(state().links[0], 'https://x.bandcamp.com/track/A')

  await answer([])
  assert.equal(state().bandcamp.checking, null)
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
  assert.equal(state().bandcamp.checking, null)
})

void test('a failed lookup stops the check, and Continue takes it up at the same track', async () => {
  const { session, lookups, answer, state } = await loaded(['A', 'B'])
  lookups()[0]!.fail('Bandcamp answered 429.')
  await settle()
  assert.equal(state().bandcamp.stopped, 'Bandcamp answered 429.')
  assert.equal(state().bandcamp.checking, null)
  void session.setLibrary(nothingOwned)
  assert.equal(lookups().length, 1)

  void session.resume('bandcamp')
  assert.equal(state().bandcamp.stopped, null)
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
  assert.deepEqual(state().bandcamp.checking, { done: 0, total: 1 })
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

for (const [name, price] of [['a price', { amount: 1, currency: 'GBP' }], ['a price of 0', { amount: 0, currency: 'USD' }]] as const) {
  void test(`a matched track gets ${name} from its page`, async () => {
    const { prices, answer, state } = await loaded(['A'])
    await answer([hit('A')], price)
    assert.deepEqual(prices().map((call) => call.args), [{ url: 'https://x.bandcamp.com/track/A' }])
    assert.deepEqual(state().prices[0], price)
    assert.equal(state().bandcamp.checking, null)
  })
}

void test('a track without a match is not asked for a price', async () => {
  const { prices, answer, state } = await loaded(['A'])
  await answer([])
  assert.equal(prices().length, 0)
  assert.equal(state().prices[0], undefined)
})

void test('a price that fails keeps the link, and the lookups go on', async () => {
  const { calls, lookups, answer, state } = await loaded(['A', 'B'])
  lookups()[0]!.answer([hit('A')])
  await settle()
  calls.at(-1)!.fail('No price on the Bandcamp page.')
  await settle()

  assert.equal(state().links[0], 'https://x.bandcamp.com/track/A')
  assert.equal(state().prices[0], undefined)
  assert.equal(state().bandcamp.stopped, null)
  assert.equal(lookups()[1]!.args.query, 'Oxia B')
  await answer([])
  assert.equal(state().bandcamp.checking, null)
})

void test('another playlist takes over no price of the previous one', async () => {
  const { calls, session, lookups, prices, state } = await loaded(['A'])
  lookups()[0]!.answer([hit('A')])
  await settle()
  void session.load('other')
  calls.at(-1)!.answer(playlist('Q', 'Z'))
  await settle()
  prices()[0]!.answer({ amount: 1, currency: 'GBP' })
  await settle()
  assert.deepEqual(state().prices, [])
})

type Result = { title: string; artist: string }

const release = (title: string, tracks: Result[], for_sale = 12) => ({ title, tracks, for_sale })
const by = (title: string, artist = 'Oxia') => ({ title, artist })
const eur = (amount: number) => ({ amount, currency: 'EUR' })

/** A session that has a Discogs token and has loaded these titles. */
async function onDiscogs(titles: string[], folderOf: (track: { title: string }) => string | undefined = nothingOwned) {
  const calls = mockInvoke()
  const session = createSession(0)
  void session.setLibrary(folderOf)
  void session.setToken(true)
  void session.load('link')
  calls[0]!.answer(playlist('P', ...titles))
  await settle()
  const asked = () => calls.filter((call) => /^vinyl_/.test(call.command))
  /** Answers the latest Discogs request and waits for the next one. */
  const reply = async (value: unknown) => {
    asked().at(-1)!.answer(value)
    await settle()
  }
  const log = () => asked().map((call) => [call.command, call.args])
  return { calls, session, asked, reply, log, state: () => session.snapshot() }
}

void test('a track in the tracklist of a release for sale is shown with its price', async () => {
  const { reply, log, state } = await onDiscogs(['A - Radio Edit'])
  await reply([7, 8])
  await reply(release('Lux EP', [by('Other'), by('A')]))
  await reply(eur(8.5))
  assert.deepEqual(log(), [
    ['vinyl_candidates', { artist: 'Oxia', title: 'A' }],
    ['vinyl_offer', { id: 7 }],
    ['vinyl_price', { id: 7 }],
  ])
  assert.deepEqual(state().vinyls[0], { id: 7, title: 'Lux EP', offer: { price: eur(8.5), count: 12 } })
  assert.equal(state().discogs.checking, null)
})

void test('releases with only another remix or another artist are not shown', async () => {
  const { reply, asked, state } = await onDiscogs(['A'])
  await reply([7, 8])
  await reply(release('Remixes', [by('A (Some Remix)')]))
  await reply(release('Cover', [by('A', 'Someone')]))
  assert.equal(asked().length, 3)
  assert.equal(state().vinyls[0], undefined)
  assert.equal(state().discogs.checking, null)
})

void test('a sold-out first pressing gives way to one for sale', async () => {
  const { reply, asked, state } = await onDiscogs(['A'])
  await reply([7, 8, 9])
  await reply(release('First', [by('A')], 0))
  await reply(release('Second', [by('A')], 3))
  await reply(eur(5))
  assert.deepEqual(asked().map((call) => call.args.id), [undefined, 7, 8, 8])
  assert.deepEqual(state().vinyls[0], { id: 8, title: 'Second', offer: { price: eur(5), count: 3 } })
})

void test('with no copy for sale the first matching release is shown, and no price is asked for', async () => {
  const { reply, asked, state } = await onDiscogs(['A'])
  await reply([7, 8])
  await reply(release('First', [by('A')], 0))
  await reply(release('Second', [by('A')], 0))
  assert.equal(asked().filter((call) => call.command === 'vinyl_price').length, 0)
  assert.deepEqual(state().vinyls[0], { id: 7, title: 'First' })
})

void test('copies gone by the time of the price count as none for sale', async () => {
  const { reply, state } = await onDiscogs(['A'])
  await reply([7])
  await reply(release('First', [by('A')]))
  await reply(null)
  assert.deepEqual(state().vinyls[0], { id: 7, title: 'First' })
})

void test('a release Discogs no longer has is skipped', async () => {
  const { reply, state } = await onDiscogs(['A', 'B'])
  await reply([7, 8])
  await reply(null)
  await reply(release('Lux EP', [by('A')], 0))
  assert.deepEqual(state().vinyls[0], { id: 8, title: 'Lux EP' })
  assert.deepEqual(state().discogs.checking, { done: 1, total: 2 })
})

void test('Discogs is asked about missing tracks one after the other, with the progress', async () => {
  const { reply, log, state } = await onDiscogs(['A', 'Owned', 'B'], (track) => (track.title === 'Owned' ? 'House' : undefined))
  assert.deepEqual(state().discogs.checking, { done: 0, total: 2 })
  await reply([])
  assert.deepEqual(state().discogs.checking, { done: 1, total: 2 })
  await reply([])
  assert.equal(state().discogs.checking, null)
  assert.deepEqual(log().map(([, args]) => (args as { title: string }).title), ['A', 'B'])
})

void test('a track that reaches the library before its turn is not asked about on Discogs', async () => {
  const { session, reply, asked } = await onDiscogs(['A', 'B'])
  void session.setLibrary((track) => (track.title === 'B' ? '00 New' : undefined))
  await reply([])
  assert.equal(asked().length, 1)
})

void test('a failed Discogs request stops the check, and Continue takes it up at the same track', async () => {
  const { session, reply, asked, state } = await onDiscogs(['A', 'B'])
  await reply([7])
  asked().at(-1)!.fail('Discogs rejected the token.')
  await settle()
  assert.equal(state().discogs.stopped, 'Discogs rejected the token.')
  assert.equal(state().discogs.checking, null)

  void session.resume('discogs')
  await settle()
  assert.equal(state().discogs.stopped, null)
  assert.deepEqual(asked().at(-1)!.args, { artist: 'Oxia', title: 'A' })
})

void test('when one shop fails the other goes on', async () => {
  const { calls, reply, asked, state } = await onDiscogs(['A', 'B'])
  calls.find((call) => call.command === 'bandcamp_search')!.fail('Bandcamp answered 429.')
  await settle()
  await reply([])
  assert.equal(state().discogs.stopped, null)
  assert.deepEqual(asked().at(-1)!.args, { artist: 'Oxia', title: 'B' })

  asked().at(-1)!.fail('Discogs is down.')
  await settle()
  assert.equal(state().bandcamp.stopped, 'Bandcamp answered 429.')
  assert.equal(state().discogs.stopped, 'Discogs is down.')
})

void test('another playlist drops the remaining Discogs lookups and late answers', async () => {
  const { calls, session, asked, state } = await onDiscogs(['A', 'B'])
  const late = asked()[0]!
  void session.load('other')
  calls.at(-1)!.answer(playlist('Q', 'Z'))
  await settle()
  late.answer([7])
  await settle()
  assert.deepEqual(asked().map((call) => call.args.title), ['A', 'Z'])
  assert.deepEqual(state().vinyls, [])
  assert.deepEqual(state().discogs.checking, { done: 0, total: 1 })
})

void test('a closed session asks Discogs nothing more, and a reopened one goes on', async () => {
  const { session, reply, asked } = await onDiscogs(['A', 'B'])
  session.close()
  await reply([])
  assert.equal(asked().length, 1)

  session.open()
  void session.setLibrary(nothingOwned)
  await settle()
  assert.equal(asked().length, 2)
})

void test('without a token nothing is asked of Discogs, and the check starts once there is one', async () => {
  const calls = mockInvoke()
  const session = createSession(0)
  void session.setLibrary(nothingOwned)
  void session.setToken(false)
  void session.load('link')
  calls[0]!.answer(playlist('P', 'A'))
  await settle()
  assert.deepEqual(calls.map((call) => call.command), ['load_playlist', 'bandcamp_search'])

  void session.setToken(true)
  await settle()
  assert.equal(calls.at(-1)!.command, 'vinyl_candidates')
})

void test('a removed token ends the requests, and a new one takes the stopped check up', async () => {
  const { session, reply, asked, state } = await onDiscogs(['A', 'B'])
  void session.setToken(false)
  await reply([7])
  assert.equal(asked().length, 1)
  assert.equal(state().discogs.checking, null)

  void session.setToken(true)
  await settle()
  asked().at(-1)!.fail('No Discogs token saved.')
  await settle()
  void session.setToken(false)
  void session.setToken(true)
  await settle()
  assert.equal(state().discogs.stopped, null)
  assert.equal(asked().length, 3)
})

void test('returning to the screen brings no new request', async () => {
  const { session, calls, reply } = await onDiscogs(['A'])
  calls.find((call) => call.command === 'bandcamp_search')!.answer([])
  await reply([])
  const before = calls.length
  void session.setToken(true)
  void session.setLibrary(nothingOwned)
  await settle()
  assert.equal(calls.length, before)
})

void test('Discogs requests keep their distance, also between tracks and after Continue', async () => {
  mock.timers.enable({ apis: ['setTimeout'] })
  try {
    const calls = mockInvoke()
    const session = createSession(1200)
    const flush = () => new Promise((done) => setImmediate(done))
    const asked = () => calls.filter((call) => /^vinyl_/.test(call.command)).length
    /** Asserts that the next request comes only after the full pause. */
    const nextAfterThePause = async () => {
      const before = asked()
      mock.timers.tick(1199)
      await flush()
      assert.equal(asked(), before)
      mock.timers.tick(1)
      await flush()
      assert.equal(asked(), before + 1)
    }
    const latest = () => calls.filter((call) => /^vinyl_/.test(call.command)).at(-1)!

    void session.setLibrary(nothingOwned)
    void session.setToken(true)
    void session.load('link')
    calls[0]!.answer(playlist('P', 'A', 'B'))
    await flush()
    assert.equal(asked(), 1)

    latest().answer([7])
    await flush()
    await nextAfterThePause()
    latest().answer(null)
    await flush()
    await nextAfterThePause()
    latest().fail('Discogs is down.')
    await flush()
    void session.resume('discogs')
    await flush()
    await nextAfterThePause()
  } finally {
    mock.timers.reset()
  }
})

for (const reason of ['Discogs rejected the token. Enter a new one.', 'No Discogs token saved.']) {
  void test(`a check stopped by "${reason}" takes up the same track when the screen is shown with a saved token`, async () => {
    const { session, reply, asked, state } = await onDiscogs(['A', 'B'])
    await reply([])
    asked().at(-1)!.fail(reason)
    await settle()

    void session.setToken(true)
    await settle()
    assert.equal(state().discogs.stopped, null)
    assert.deepEqual(asked().map((call) => call.args.title), ['A', 'B', 'B'])
  })
}

void test('a check stopped for another reason waits for Continue, also after the token was removed and saved', async () => {
  const { session, asked, state } = await onDiscogs(['A'])
  asked()[0]!.fail('Discogs request failed: offline')
  await settle()
  void session.setToken(true)
  void session.setToken(false)
  void session.setToken(true)
  await settle()
  assert.equal(state().discogs.stopped, 'Discogs request failed: offline')
  assert.equal(asked().length, 1)
})
