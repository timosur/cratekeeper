import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { TrackInfo } from '../shared/tracks.ts'
import { createSession, moveHints, UNPLAYABLE, UNREACHABLE, type AudioFailure } from './session.ts'

type Call = { url: string; method: string; body: unknown; answer: (status: number, body?: unknown) => Promise<void>; drop: () => Promise<void> }

const settle = () => new Promise((done) => setImmediate(done))

/** Holds every request until the test answers or drops it, in place of the Mac. */
function mockFetch() {
  const calls: Call[] = []
  const fetch = (url: string, init: RequestInit = {}) =>
    new Promise<Response>((resolve, reject) => {
      init.signal?.addEventListener('abort', () => reject(new Error('timed out')))
      calls.push({
        url,
        method: init.method ?? 'GET',
        body: init.body ? JSON.parse(init.body as string) : undefined,
        answer: async (status, body) => {
          const text = typeof body === 'string' ? body : body === undefined ? null : JSON.stringify(body)
          resolve(new Response(text, { status }))
          await settle()
        },
        drop: async () => {
          reject(new TypeError('Load failed'))
          await settle()
        },
      })
    })
  return { calls, fetch }
}

const track = (path: string, more: Partial<TrackInfo> = {}): TrackInfo => ({
  path,
  file_name: path,
  extension: 'mp3',
  size_bytes: 1,
  created_epoch: 0,
  modified_epoch: 0,
  rating: 3,
  year: '2021',
  tags: [],
  ...more,
})

const list = (paths: (string | TrackInfo)[], canUndo = false) => ({
  tracks: paths.map((path) => (typeof path === 'string' ? track(path) : path)),
  genres: ['Techno', 'House'],
  can_undo: canUndo,
})

/** A session that has read these tracks. */
async function opened(paths: (string | TrackInfo)[] = ['a.mp3', 'b.mp3', 'c.mp3'], timeouts?: { readMs: number; changeMs: number }) {
  const mac = mockFetch()
  const session = createSession(mac.fetch, timeouts)
  void session.reload()
  await mac.calls[0]!.answer(200, list(paths))
  const last = () => mac.calls.at(-1)!
  const posts = () => mac.calls.filter((call) => call.method === 'POST')
  return { session, last, posts, calls: mac.calls, state: () => session.snapshot() }
}

void test('the first track is shown, and previous and next walk through the list', async () => {
  const { session, state, calls } = await opened()
  assert.equal(calls[0]!.url, '/api/electronic')
  assert.equal(state().shown, 'a.mp3')
  session.step(-1)
  assert.equal(state().shown, 'a.mp3')
  session.step(1)
  session.step(1)
  session.step(1)
  assert.equal(state().shown, 'c.mp3')
  session.step(-1)
  assert.equal(state().shown, 'b.mp3')
})

void test('an empty incoming folder leaves nothing shown', async () => {
  const { state } = await opened([])
  assert.equal(state().view, 'ready')
  assert.deepEqual(state().list?.tracks, [])
  assert.equal(state().shown, null)
})

void test('a library that is not available says why, and the other one still works', async () => {
  const { session, state, last } = await opened()
  const why = 'The Commercial folder was not found. Connect its disk or choose the folder on the Mac.'
  void session.select('commercial')
  assert.equal(state().view, 'loading')
  assert.equal(last().url, '/api/commercial')
  await last().answer(503, why)
  assert.equal(state().view, 'unavailable')
  assert.equal(state().problem, why)

  void session.select('electronic')
  await last().answer(200, list(['a.mp3']))
  assert.equal(state().view, 'ready')
  assert.equal(state().shown, 'a.mp3')
})

void test('returning to the page reads the list again and keeps the shown track', async () => {
  const { session, state, last } = await opened()
  session.step(1)
  void session.reload()
  await last().answer(200, list(['0.mp3', 'a.mp3', 'b.mp3']))
  assert.equal(state().shown, 'b.mp3')

  // Sorted elsewhere meanwhile: the one that followed it is shown.
  session.step(-1)
  void session.reload()
  await last().answer(200, list(['0.mp3', 'b.mp3']))
  assert.equal(state().shown, 'b.mp3')
})

void test('another folder chosen on the Mac is listed at the next read', async () => {
  const { session, state, last } = await opened()
  void session.reload()
  await last().answer(200, list(['z.mp3']))
  assert.equal(state().shown, 'z.mp3')
})

void test('an answer for the other library or an older list is dropped', async () => {
  const { session, state, calls } = await opened()
  void session.reload()
  void session.select('commercial')
  void session.reload()
  await calls[3]!.answer(200, list(['new.mp3']))
  await calls[2]!.answer(200, list(['older.mp3']))
  await calls[1]!.drop()
  assert.equal(state().view, 'ready')
  assert.equal(state().shown, 'new.mp3')
})

void test('after a move or the trash the next track is shown', async () => {
  const { session, state, last } = await opened()
  void session.move('Techno')
  assert.equal(last().url, '/api/electronic/move')
  assert.deepEqual(last().body, { path: 'a.mp3', genre: 'Techno', year: '2021', keep_both: false })
  await last().answer(204)
  assert.equal(state().busy, true)
  await last().answer(200, list(['b.mp3', 'c.mp3'], true))
  assert.equal(state().shown, 'b.mp3')
  assert.equal(state().busy, false)
  assert.equal(state().list?.can_undo, true)

  void session.trash()
  assert.deepEqual(last().body, { path: 'b.mp3' })
  await last().answer(204)
  await last().answer(200, list(['c.mp3'], true))
  assert.equal(state().shown, 'c.mp3')
})

void test('after sorting the last track the one before it is shown', async () => {
  const { session, state, last } = await opened()
  session.step(1)
  session.step(1)
  void session.trash()
  await last().answer(204)
  await last().answer(200, list(['a.mp3', 'b.mp3']))
  assert.equal(state().shown, 'b.mp3')
})

void test('undo shows the track that came back', async () => {
  const { session, state, last } = await opened(['b.mp3'])
  void session.undo()
  assert.equal(last().url, '/api/electronic/undo')
  assert.deepEqual(last().body, {})
  await last().answer(200, { path: 'a.mp3' })
  await last().answer(200, list(['a.mp3', 'b.mp3']))
  assert.equal(state().shown, 'a.mp3')
})

void test('a rating is shown at once and the track stays', async () => {
  const { session, state, last } = await opened()
  session.step(1)
  void session.rate(5)
  assert.deepEqual(last().body, { path: 'b.mp3', stars: 5 })
  await last().answer(204)
  assert.equal(state().list?.tracks[1]?.rating, 5)
  await last().answer(200, list(['a.mp3', track('b.mp3', { rating: 5 }), 'c.mp3'], true))
  assert.equal(state().shown, 'b.mp3')
})

void test('only one action runs at a time, so a double tap sends once', async () => {
  const { session, state, posts, last } = await opened()
  void session.move('Techno')
  void session.move('Techno')
  void session.trash()
  void session.undo()
  void session.rate(1)
  void session.select('commercial')
  void session.reload()
  session.step(1)
  assert.equal(posts().length, 1)
  assert.equal(state().library, 'electronic')
  assert.equal(state().shown, 'a.mp3')
  await last().answer(204)
  void session.move('Techno')
  assert.equal(posts().length, 1)
})

void test('a name that is taken offers Keep both, which sends the move once more, or Cancel', async () => {
  const taken = 'A file with this name is already in the target folder.'
  const { session, state, last, posts } = await opened()
  void session.move('House')
  await last().answer(409, taken)
  await last().answer(200, list(['a.mp3', 'b.mp3']))
  assert.equal(state().conflict?.message, taken)

  session.cancel()
  assert.equal(state().conflict, null)
  assert.equal(posts().length, 1)

  void session.move('House')
  await last().answer(409, taken)
  await last().answer(200, list(['a.mp3', 'b.mp3']))
  void session.keepBoth()
  assert.equal(state().conflict, null)
  assert.deepEqual(last().body, { path: 'a.mp3', genre: 'House', year: '2021', keep_both: true })
  await last().answer(204)
  await last().answer(200, list(['b.mp3']))
  assert.equal(state().shown, 'b.mp3')
  assert.equal(posts().length, 3)
})

void test('Keep both is gone once another track is shown', async () => {
  const { session, state, last, posts } = await opened()
  void session.move('House')
  await last().answer(409, 'taken')
  await last().answer(200, list(['a.mp3', 'b.mp3']))
  session.step(1)
  assert.equal(state().conflict, null)
  void session.keepBoth()
  assert.equal(posts().length, 1)
})

void test('an unreachable Mac is said, and Try again only reads the list', async () => {
  const { session, state, last, calls } = await opened()
  void session.reload()
  await last().drop()
  assert.equal(state().view, 'unreachable')
  assert.equal(UNREACHABLE, "Can't reach Cratekeeper. Check that the Mac is awake, the app is open and the VPN is on.")

  void session.retry()
  assert.equal(state().view, 'loading')
  assert.equal(last().method, 'GET')
  await last().answer(200, list(['a.mp3']))
  assert.equal(state().view, 'ready')
  assert.equal(calls.length, 3)
})

void test('a move whose connection dropped is not sent again, and the list then shows where the track is', async () => {
  const { session, state, last, posts, calls } = await opened()
  void session.move('Techno')
  await last().drop()
  assert.equal(state().view, 'unreachable')
  assert.equal(state().busy, false)
  assert.equal(calls.length, 2)

  void session.retry()
  await last().answer(200, list(['b.mp3', 'c.mp3']))
  assert.equal(state().shown, 'b.mp3')
  assert.equal(posts().length, 1)
})

void test('a request that never answers ends as unreachable and is not repeated', async () => {
  const { session, state, posts, calls } = await opened(['a.mp3'], { readMs: 5, changeMs: 5 })
  await session.trash()
  assert.equal(state().view, 'unreachable')
  assert.equal(posts().length, 1)
  await session.retry()
  assert.equal(state().view, 'unreachable')
  assert.equal(calls.length, 3)
})

void test('a track that has left says so and the list is read again', async () => {
  const { session, state, last, posts } = await opened()
  void session.move('Techno')
  await last().answer(404, 'Source file no longer exists.')
  assert.equal(last().url, '/api/electronic')
  await last().answer(200, list(['b.mp3', 'c.mp3']))
  assert.equal(state().message, 'Source file no longer exists.')
  assert.equal(state().shown, 'b.mp3')
  assert.equal(posts().length, 1)

  session.step(1)
  assert.equal(state().message, '')
})

void test('a failed action says why and keeps the track', async () => {
  const { session, state, last } = await opened()
  void session.undo()
  await last().answer(410, 'The track is no longer where it was moved to.')
  await last().answer(200, list(['a.mp3', 'b.mp3']))
  assert.equal(state().message, 'The track is no longer where it was moved to.')
  assert.equal(state().shown, 'a.mp3')
})

void test('a refused request shows the pairing screen, and the right code the tracks', async () => {
  const { session, state, last } = await opened()
  void session.trash()
  await last().answer(401)
  assert.equal(state().view, 'unpaired')
  assert.equal(state().list, null)

  void session.pair('000000')
  assert.equal(last().url, '/api/pair')
  assert.deepEqual(last().body, { code: '000000' })
  await last().answer(403, 'Wrong code.')
  assert.equal(state().view, 'unpaired')
  assert.equal(state().message, 'Wrong code.')

  void session.pair('123456')
  await last().answer(204)
  await last().answer(200, list(['a.mp3']))
  assert.equal(state().view, 'ready')
  assert.equal(state().message, '')
})

void test('a typed year is kept for its track and sent with the move', async () => {
  const { session, state, last } = await opened([track('a.mp3', { year: undefined }), 'b.mp3'])
  session.typeYear('1999')
  session.step(1)
  session.step(-1)
  assert.equal(session.typedYear(), '1999')
  session.step(1)
  assert.equal(session.typedYear(), undefined)
  session.step(-1)
  void session.move('Techno')
  assert.deepEqual(last().body, { path: 'a.mp3', genre: 'Techno', year: '1999', keep_both: false })
  assert.equal(state().busy, true)
})

void test('a missing year or rating blocks the genres and says which', () => {
  const bare = track('a.mp3', { year: undefined, rating: 0 })
  assert.deepEqual(moveHints(bare, undefined, true), ['Enter a four-digit year first.', 'Rate the track first.'])
  assert.deepEqual(moveHints(bare, '2021', true), ['Rate the track first.'])
  assert.deepEqual(moveHints(bare, undefined, false), ['Rate the track first.'])
  assert.deepEqual(moveHints(track('a.mp3', { year: null as unknown as undefined }), '20', true), ['Enter a four-digit year first.'])
  assert.deepEqual(moveHints(track('a.flac', { extension: 'flac', rating: 0 }), undefined, true), [])
})

/** The player gives up and the list is read, which answers `status`. */
async function fail(on: Awaited<ReturnType<typeof opened>>, how: Partial<AudioFailure> = {}, status = 200) {
  void on.session.audioFailed({ network: false, at: 0, playing: false, ...how })
  await on.last().answer(status, status === 200 ? list(['a.mp3', 'b.mp3']) : 'no')
}

void test('audio that stopped is loaded again once, at the same place and playing as before', async () => {
  for (const playing of [true, false]) {
    const on = await opened()
    await fail(on, { network: true, at: 42, playing })
    assert.deepEqual([on.state().reload, on.state().audioProblem], [1, null])
    assert.deepEqual(on.session.audioLoaded(), { at: 42, playing })
    assert.equal(on.session.audioLoaded(), null)
  }
})

void test('a reload that fails too offers to reload, from the place of the first stop', async () => {
  const on = await opened()
  await fail(on, { network: true, at: 42, playing: true })
  // A load that fails before its metadata reports the format, the start and no playing.
  await fail(on)
  assert.deepEqual([on.state().reload, on.state().audioProblem], [1, 'lost'])

  on.session.retryAudio()
  assert.deepEqual([on.state().reload, on.state().audioProblem], [2, null])
  await fail(on)
  assert.equal(on.state().audioProblem, 'lost')
  on.session.retryAudio()
  assert.deepEqual(on.session.audioLoaded(), { at: 42, playing: true })
  assert.equal(on.state().audioProblem, null)
})

void test('a track that had loaded is never called unplayable', async () => {
  const on = await opened()
  on.session.audioLoaded()
  await fail(on, { at: 42 })
  await fail(on)
  assert.equal(on.state().audioProblem, 'lost')
})

void test('a list read that drops too keeps the place, and the audio goes on once the Mac is back', async () => {
  for (const back of ['retry', 'reload'] as const) {
    const on = await opened()
    void on.session.audioFailed({ network: true, at: 42, playing: true })
    await on.last().drop()
    assert.equal(on.state().view, 'unreachable')
    assert.equal(on.state().reload, 0)
    void on.session[back]()
    await on.last().answer(200, list(['a.mp3']))
    assert.equal(on.state().reload, 1, back)
    assert.deepEqual(on.session.audioLoaded(), { at: 42, playing: true })
  }
})

void test('a reload that fails while the Mac is away keeps the place of the first stop', async () => {
  const on = await opened()
  await fail(on, { network: true, at: 42, playing: true })
  void on.session.audioFailed({ network: false, at: 0, playing: false })
  await on.last().drop()
  void on.session.retry()
  await on.last().answer(200, list(['a.mp3']))
  assert.equal(on.state().reload, 2)
  assert.deepEqual(on.session.audioLoaded(), { at: 42, playing: true })
})

void test('a stop after a successful reload goes on from its own place, by itself only after playing on', async () => {
  for (const [played, problem] of [[[10, 20], null], [[43], 'lost']] as const) {
    const on = await opened()
    await fail(on, { network: true, at: 42, playing: true })
    on.session.audioLoaded()
    played.forEach(on.session.audioPlayed)
    await fail(on, { network: true, at: 20, playing: true })
    assert.equal(on.state().audioProblem, problem)
    assert.equal(on.state().reload, problem ? 1 : 2)
    if (problem) on.session.retryAudio()
    assert.deepEqual(on.session.audioLoaded(), { at: 20, playing: true })
  }
})

void test('what is played before the reload has loaded does not allow another one', async () => {
  const on = await opened()
  await fail(on, { network: true, at: 42, playing: true })
  on.session.audioPlayed(0)
  await fail(on)
  assert.deepEqual([on.state().reload, on.state().audioProblem], [1, 'lost'])
})

void test('a file the phone cannot play says so once it failed twice, and can still be sorted', async () => {
  assert.equal(UNPLAYABLE, "This file can't be played on the phone.")
  const on = await opened()
  // A connection that was down for a moment gives the same error at the first load.
  await fail(on)
  assert.equal(on.state().audioProblem, null)
  await fail(on)
  assert.equal(on.state().audioProblem, 'unplayable')
  void on.session.trash()
  assert.deepEqual(on.last().body, { path: 'a.mp3' })
  await on.last().answer(204)
  await on.last().answer(200, list(['b.mp3']))
  assert.equal(on.state().audioProblem, null)
  assert.equal(on.session.audioLoaded(), null)
})

void test('a dropped or refused request for the audio is not called an unsupported format', async () => {
  for (const status of [503, 401]) {
    const on = await opened()
    await fail(on)
    await fail(on, {}, status)
    assert.equal(on.state().audioProblem, null, `${status}`)
  }
  const on = await opened()
  await fail(on)
  void on.session.audioFailed({ network: false, at: 0, playing: false })
  await on.last().drop()
  assert.equal(on.state().view, 'unreachable')
  assert.equal(on.state().audioProblem, null)
})

void test('the message about the audio goes after Try again, and once it loads', async () => {
  for (const network of [true, false]) {
    const on = await opened()
    await fail(on, { network })
    await fail(on, { network })
    void on.session.reload()
    await on.last().drop()
    void on.session.retry()
    await on.last().answer(200, list(['a.mp3']))
    assert.equal(on.state().audioProblem, null)
    await fail(on, { network })
    assert.equal(on.state().audioProblem, network ? 'lost' : 'unplayable')
    on.session.audioLoaded()
    assert.equal(on.state().audioProblem, null)
  }
})
