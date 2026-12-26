import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { ReactElement } from 'react'
import { installBackend, type Backend } from '../../shared/backend.ts'
import type { Draft } from './drafts.ts'
import { cutAudio, followDrafts, listedDrafts, recordingsFor, TokenPrompt, watchRecordings, type Recording } from './remote.ts'

function install(onMac: boolean, answers: Record<string, unknown> = {}) {
  const asked: { command: string; args: unknown }[] = []
  const handlers = new Map<string, (payload: never) => void>()
  const backend: Backend = {
    onMac,
    call: async <T>(command: string, args?: Record<string, unknown>) => {
      asked.push({ command, args })
      return structuredClone(answers[command]) as T
    },
    fileUrl: (path) => `url:${path}`,
    openLink: async () => {},
    pickAudio: async () => null,
    pickFolder: async () => null,
    onEvent: async (event, handler) => {
      handlers.set(event, handler)
      return () => void handlers.delete(event)
    },
  }
  installBackend(backend)
  const emit = (event: string, payload?: unknown) => handlers.get(event)?.(payload as never)
  return { asked, emit, handlers }
}

const settled = () => new Promise((done) => setTimeout(done, 5))

const draft = {
  id: '000001',
  tracks: [
    { position: 'A1', artist: 'D', title: 'Raven' },
    { position: 'B1', artist: 'D', title: 'Odyssee' },
  ],
} as Draft

const recording = (change: Partial<Recording> = {}): Recording => ({ recording: 5, root: '/electronic', id: '000001', track: 1, position: 'B1', title: 'Odyssee', seconds: 3, level: -12, running: true, ...change })

void test('a recording found running is offered for its own track only, also after the page was closed', async () => {
  const { asked } = install(false, { vinyl_record_state: [recording()] })
  let found: Recording[] = []
  const stop = watchRecordings((all) => (found = all), 1)
  await settled()
  stop()

  assert.equal(recordingsFor(found, '/electronic', draft, 1).mine?.recording, 5)
  const other = recordingsFor(found, '/electronic', draft, 0)
  assert.deepEqual([other.mine, other.elsewhere?.recording, other.orphan], [undefined, 5, undefined])
  assert.equal(recordingsFor(found, '/commercial', draft, 1).mine, undefined)
  assert.equal(recordingsFor(found, '/electronic', { ...draft, id: '000002' }, 1).mine, undefined)
  // Looking never stops or starts anything.
  assert.deepEqual([...new Set(asked.map(({ command }) => command))], ['vinyl_record_state'])
})

void test('a recording follows its track when the tracklist changes, and is no other track’s once that is gone', () => {
  const shifted = { ...draft, tracks: draft.tracks.slice(1) }
  assert.equal(recordingsFor([recording()], '/electronic', shifted, 0).mine?.recording, 5)
  const gone = { ...draft, tracks: draft.tracks.slice(0, 1) }
  const found = recordingsFor([recording({ track: 0 })], '/electronic', gone, 0)
  assert.deepEqual([found.mine, found.orphan?.recording], [undefined, 5])
})

void test('asking for the recordings ends with the panel', async () => {
  const { asked } = install(false, { vinyl_record_state: [] })
  const stop = watchRecordings(() => {}, 1)
  await settled()
  stop()
  await settled()
  const count = asked.length
  await settled()
  assert.equal(asked.length, count)
})

void test('the phone’s player gets the columns as peaks and the length, so it need not load the whole file', async () => {
  const { asked } = install(false, { track_waveform: { bands: [0, 10, 5, 20, 0, 0], seconds: 1800 } })
  assert.deepEqual(await cutAudio('/electronic/x.wav'), { url: 'url:/electronic/x.wav', peaks: [[0.5, 1]], duration: 1800 })
  assert.deepEqual(asked, [{ command: 'track_waveform', args: { path: '/electronic/x.wav' } }])
})

void test('the Mac’s player loads the file itself, as before', async () => {
  const { asked } = install(true)
  assert.deepEqual(await cutAudio('/m/x.wav'), { url: 'url:/m/x.wav' })
  assert.deepEqual(asked, [])
})

void test('a silent file still gives peaks', async () => {
  install(false, { track_waveform: { bands: [0, 0, 0], seconds: 2 } })
  assert.deepEqual((await cutAudio('x')).peaks, [[0]])
})

void test('without a token the phone says where to enter it and offers no field', () => {
  install(false)
  const shown = TokenPrompt({ field: 'the field' }) as ReactElement<{ children: string }>
  assert.equal(shown.props.children, 'Enter the Discogs token on the Mac under Add vinyl.')

  install(true)
  assert.equal(TokenPrompt({ field: 'the field' }), 'the field')
})

void test('the list of drafts is read again when a phone changed one in the shown library, and at a return to the page or the window', async () => {
  const { emit, handlers } = install(true)
  const window = new EventTarget()
  Object.assign(globalThis, { window })
  let reads = 0
  const stop = followDrafts('electronic', () => reads++)

  emit('phone-drafts', 'commercial')
  assert.equal(reads, 0)
  emit('phone-drafts', 'electronic')
  emit('phone-reread')
  assert.equal(reads, 2)
  window.dispatchEvent(new Event('focus'))
  assert.equal(reads, 3)

  stop()
  await settled()
  assert.equal(handlers.size, 0)
  window.dispatchEvent(new Event('focus'))
  assert.equal(reads, 3)
})

void test('the open draft stays listed after it was changed, finished or deleted elsewhere, and under a filter that hides it, until it is closed', () => {
  const other = { ...draft, id: '000002', title: 'Other' }
  const opened = { ...draft, title: 'Lux EP' }
  // The editor is keyed by the draft's ID, so while the ID stays listed it keeps what was typed.
  const ids = (shown: Draft[]) => shown.map((one) => one.id)

  const changed = listedDrafts([{ ...opened, title: 'Changed on the phone' }, other], '', opened)
  assert.deepEqual([ids(changed), changed[0]!.title], [['000001', '000002'], 'Changed on the phone'])
  // Finished or deleted elsewhere: gone from the list, still open as it was.
  assert.deepEqual(listedDrafts([other], '', opened), [other, opened])
  // A filter that no longer matches it hides the others only.
  assert.deepEqual(ids(listedDrafts([opened, other], 'Other', opened)), ['000001', '000002'])
  assert.deepEqual(ids(listedDrafts([opened, other], 'Other', null)), ['000002'])
  // Closed, it leaves with the list.
  assert.deepEqual(listedDrafts([other], '', null), [other])
})
