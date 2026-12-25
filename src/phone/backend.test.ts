import assert from 'node:assert/strict'
import { afterEach, test } from 'node:test'
import { createPhoneBackend, NOT_KNOWN, UNREACHABLE } from './backend.ts'

type Request = { url: string; method: string; body?: { id: string; command: string; args: unknown; code?: string }; answer: (status: number, body?: unknown) => Promise<void>; drop: () => Promise<void> }

const settle = () => new Promise((done) => setImmediate(done))
const later = () => new Promise((done) => setTimeout(done, 5))

// A call left waiting would keep asking for ever: a 401 ends it.
const open = new Set<() => Promise<void>>()
afterEach(async () => {
  for (const end of open) await end()
  open.clear()
})

/** A backend whose requests are held until the test answers or drops them, in place of the Mac. */
type Upload = { url: string; file: File; progress: (part: number) => void; answer: (status: number, body?: unknown) => Promise<void>; drop: () => Promise<void> }

function connected(timeouts = { readMs: 1000, pollMs: 1 }) {
  const uploads: Upload[] = []
  const post = (url: string, file: File, progress: (part: number) => void) =>
    new Promise<{ status: number; ok: boolean; text: string } | null>((resolve) => {
      uploads.push({
        url,
        file,
        progress,
        answer: async (status, body) => {
          resolve({ status, ok: status < 300, text: typeof body === 'string' ? body : JSON.stringify(body) })
          await settle()
        },
        drop: async () => {
          resolve(null)
          await settle()
        },
      })
    })
  const requests: Request[] = []
  let over = false
  const fetch = (url: string, init: RequestInit = {}) =>
    new Promise<Response>((resolve, reject) => {
      if (over) return resolve(new Response(null, { status: 401 }))
      init.signal?.addEventListener('abort', () => reject(new Error('timed out')))
      requests.push({
        url,
        method: init.method ?? 'GET',
        body: init.body ? JSON.parse(init.body as string) : undefined,
        answer: async (status, body) => {
          resolve(new Response(typeof body === 'string' || body instanceof ReadableStream ? body : body === undefined ? null : JSON.stringify(body), { status }))
          await settle()
        },
        drop: async () => {
          reject(new TypeError('Load failed'))
          await settle()
        },
      })
    })
  const phone = createPhoneBackend(fetch, timeouts, { post, pick: async () => null })
  const events: string[] = []
  for (const event of ['phone-reread', 'phone-changed']) void phone.backend.onEvent(event, () => events.push(event))
  open.add(async () => {
    over = true
    for (const request of requests) await request.answer(401)
    phone.wake()
    await settle()
  })
  const last = () => requests.at(-1)!
  const sent = () => requests.filter((request) => request.method === 'POST')
  /** How a call ended, once it has. */
  const track = (call: Promise<unknown>) => {
    const end: { answer?: unknown; error?: unknown } = {}
    void call.then(
      (answer) => (end.answer = answer),
      (error) => (end.error = error),
    )
    return end
  }
  const trash = () => track(phone.backend.call('trash_track', { root: '/electronic', path: '/electronic/00 New/a.mp3' }))
  const scan = () => track(phone.backend.call('scan_library', { request: { root: '/electronic' } }))
  const upload = (name: string, size = 3) => {
    const parts: number[] = []
    const file = { name, size } as File
    return Object.assign(track(phone.backend.upload!('/electronic', file, (part) => parts.push(part))), { file, parts })
  }
  return { phone, requests, events, last, sent, track, trash, scan, uploads, upload }
}

void test('a call is sent with a new ID and gives the answer', async () => {
  const { last, scan, requests } = connected()
  const first = scan()
  assert.deepEqual([last().method, last().url, last().body?.command, last().body?.args], ['POST', '/api/call', 'scan_library', { request: { root: '/electronic' } }])
  assert.match(last().body!.id, /^[0-9a-f]{32}$/)
  await last().answer(200, { tracks: [] })
  assert.deepEqual(first.answer, { tracks: [] })
  scan()
  assert.notEqual(last().body!.id, requests[0]!.body!.id)
})

void test('a slow action is asked for by its ID until it has answered, and sent once', async () => {
  const { last, sent, trash, events } = connected()
  const end = trash()
  const { id } = last().body!
  for (const _ of [1, 2]) {
    await last().answer(202)
    await later()
    assert.deepEqual([last().method, last().url], ['GET', `/api/call/${id}`])
  }
  await last().answer(200, { status: 'moved' })
  assert.deepEqual(end.answer, { status: 'moved' })
  assert.equal(sent().length, 1)
  assert.deepEqual(events, ['phone-changed'])
})

void test('a connection lost before the action arrived says that its result is not known, has the list read and sends nothing again', async () => {
  const { phone, last, sent, trash, events } = connected()
  const end = trash()
  await last().drop()
  assert.equal(phone.snapshot().lost, true)
  await later()
  await last().drop()
  await later()
  await last().answer(404)
  assert.equal(end.error, NOT_KNOWN)
  assert.equal(NOT_KNOWN, 'The connection was lost. Check the list before you try again.')
  assert.equal(phone.snapshot().lost, false)
  assert.deepEqual(events, ['phone-reread'])
  assert.equal(sent().length, 1)
})

void test('a connection lost after the action arrived shows its result once the Mac is back', async () => {
  const { last, sent, trash } = connected()
  const end = trash()
  const { id } = last().body!
  await last().drop()
  await later()
  assert.equal(last().url, `/api/call/${id}`)
  await last().answer(200, { status: 'moved' })
  assert.deepEqual(end.answer, { status: 'moved' })
  assert.equal(sent().length, 1)
})

void test('waking up asks for the result at once', async () => {
  const { phone, last, requests, trash } = connected({ readMs: 1000, pollMs: 60_000 })
  const end = trash()
  await last().answer(202)
  assert.equal(requests.length, 1)
  phone.wake()
  await settle()
  assert.equal(last().method, 'GET')
  await last().answer(200, { status: 'moved' })
  assert.deepEqual(end.answer, { status: 'moved' })
})

void test('a return to the page reads the list again', () => {
  const { phone, events } = connected()
  phone.wake()
  assert.deepEqual(events, ['phone-reread'])
})

void test('a request that never answers counts as a lost connection and is not sent again', async () => {
  const { phone, sent, trash } = connected({ readMs: 5, pollMs: 60_000 })
  trash()
  await new Promise((done) => setTimeout(done, 20))
  assert.equal(phone.snapshot().lost, true)
  assert.equal(sent().length, 1)
})

void test('an answer that breaks off is asked for again', async () => {
  const { last, trash } = connected()
  const end = trash()
  const broken = new ReadableStream({ start: (stream) => stream.error(new TypeError('Load failed')) })
  await last().answer(200, broken)
  await later()
  assert.equal(last().method, 'GET')
  await last().answer(200, { status: 'moved' })
  assert.deepEqual(end.answer, { status: 'moved' })
})

void test('a read whose result is not known is simply asked again', async () => {
  const { last, sent, scan, events } = connected()
  const end = scan()
  await last().drop()
  await later()
  await last().answer(404)
  assert.equal(sent().length, 2)
  await last().answer(200, { tracks: [] })
  assert.deepEqual(end.answer, { tracks: [] })
  assert.deepEqual(events, [])
})

void test('an action tapped twice is sent once', async () => {
  const { last, sent, trash } = connected()
  const [first, second] = [trash(), trash()]
  assert.equal(sent().length, 1)
  await last().answer(200, { status: 'moved' })
  assert.deepEqual([first.answer, second.answer], [{ status: 'moved' }, { status: 'moved' }])
  trash()
  assert.equal(sent().length, 2)
})

void test('a failure gives the text of the Mac, and after a change the list is read again', async () => {
  const { last, trash, scan, events } = connected()
  const why = 'The Commercial folder was not found. Connect its disk or choose the folder on the Mac.'
  const read = scan()
  await last().answer(422, why)
  assert.equal(read.error, why)
  assert.deepEqual(events, [])

  const end = trash()
  await last().answer(422, 'Source file no longer exists.')
  assert.equal(end.error, 'Source file no longer exists.')
  assert.deepEqual(events, ['phone-reread'])

  const full = trash()
  await last().answer(429, 'Too much at once. Try again in a moment.')
  assert.equal(full.error, 'Too much at once. Try again in a moment.')
  const broken = trash()
  await last().answer(500)
  assert.equal(broken.error, 'Cratekeeper answered 500.')
})

void test('Try again only reads the list, and lets a waiting action ask at once', async () => {
  const { phone, last, sent, trash, events, requests } = connected({ readMs: 1000, pollMs: 60_000 })
  phone.retry()
  assert.deepEqual(events, ['phone-reread'])

  trash()
  await last().drop()
  const before = requests.length
  phone.retry()
  await settle()
  assert.equal(phone.snapshot().lost, false)
  assert.equal(requests.length, before + 1)
  assert.equal(last().method, 'GET')
  assert.equal(sent().length, 1)
  assert.deepEqual(events, ['phone-reread'])
})

void test('a refused request shows the pairing screen, and the right code leads back', async () => {
  const { phone, last, trash } = connected()
  const end = trash()
  await last().answer(401)
  assert.equal(phone.snapshot().unpaired, true)
  assert.ok(end.error !== undefined)

  void phone.pair(' 000000 ')
  assert.deepEqual([last().url, last().body], ['/api/pair', { code: ' 000000 ' }])
  assert.equal(phone.snapshot().pairing, true)
  await last().answer(403, 'Wrong code.')
  assert.deepEqual([phone.snapshot().unpaired, phone.snapshot().pairing, phone.snapshot().message], [true, false, 'Wrong code.'])

  void phone.pair('111111')
  await last().drop()
  assert.equal(phone.snapshot().lost, true)
  phone.retry()

  void phone.pair('123456')
  await last().answer(204)
  assert.deepEqual([phone.snapshot().unpaired, phone.snapshot().message], [false, ''])
})

void test('files are played from the Mac by their made-up path, and a phone picks no folders', async () => {
  const { phone } = connected()
  assert.equal(phone.backend.onMac, false)
  assert.equal(phone.backend.fileUrl('/electronic/00 New/a & b.mp3'), '/api/audio?path=%2Felectronic%2F00%20New%2Fa%20%26%20b.mp3')
  assert.equal(await phone.backend.pickAudio(), null)
  assert.equal(await phone.backend.pickFolder('Choose'), null)
})

void test('a Mac that cannot be reached is named with what to check', async () => {
  const { phone, last, scan } = connected({ readMs: 1000, pollMs: 60_000 })
  scan()
  await last().drop()
  assert.equal(phone.snapshot().lost, true)
  assert.equal(UNREACHABLE, "Can't reach Cratekeeper. Check that the Mac is awake, the app is open and the VPN is on.")
})

void test('a file is sent once with its name, size and an ID, and gives the track', async () => {
  const { uploads, upload, events } = connected()
  const end = upload('a & b.mp3')
  const url = new URL(uploads[0]!.url, 'http://mac')
  assert.equal(url.pathname, '/api/electronic/upload')
  assert.deepEqual([url.searchParams.get('name'), url.searchParams.get('size')], ['a & b.mp3', '3'])
  assert.match(url.searchParams.get('id')!, /^[0-9a-f]{32}$/)
  assert.equal(uploads[0]!.file, end.file)
  uploads[0]!.progress(0.5)
  await uploads[0]!.answer(200, { path: '/electronic/00 New/a & b.mp3' })
  assert.deepEqual(end.parts, [0.5])
  assert.deepEqual(end.answer, { path: '/electronic/00 New/a & b.mp3' })
  assert.deepEqual(events, ['phone-changed'])
})

void test('a file that is no audio or over 1 GB is refused on the phone and not sent', async () => {
  const { uploads, upload } = connected()
  const zip = upload('x.zip', 2_000_000_000)
  const large = upload('x.WAV', 1_000_000_001)
  await settle()
  assert.deepEqual([zip.error, large.error], ['not an audio file', 'larger than 1 GB'])
  assert.equal(uploads.length, 0)
  upload('x.wav', 1_000_000_000)
  assert.equal(uploads.length, 1)
})

void test('after a lost connection the phone asks what became of the file and does not send it again', async () => {
  const { uploads, upload, last } = connected()
  const end = upload('a.mp3')
  const id = new URL(uploads[0]!.url, 'http://mac').searchParams.get('id')
  await uploads[0]!.drop()
  await later()
  assert.equal(last().url, `/api/call/${id}`)
  await last().answer(202)
  await later()
  await last().answer(422, 'The file did not arrive complete. Send it again.')
  assert.equal(end.error, 'The file did not arrive complete. Send it again.')
  assert.equal(uploads.length, 1)
})

void test('a file whose result is not known is said to be so', async () => {
  const { uploads, upload, last, events } = connected()
  const end = upload('a.mp3')
  await uploads[0]!.drop()
  await later()
  await last().answer(404)
  assert.equal(end.error, NOT_KNOWN)
  assert.equal(uploads.length, 1)
  assert.deepEqual(events, ['phone-reread'])
})

void test('a link is opened in the tap itself, which iOS needs', () => {
  const { phone } = connected()
  const opened: unknown[] = []
  Object.assign(globalThis, { window: { open: (...args: unknown[]) => void opened.push(args) } })
  void phone.backend.openLink('https://www.beatport.com/search/tracks?q=x')
  assert.deepEqual(opened, [['https://www.beatport.com/search/tracks?q=x', '_blank', 'noopener,noreferrer']])
  delete (globalThis as { window?: unknown }).window
})
