import assert from 'node:assert/strict'
import { test } from 'node:test'
import { draftSaver, isOutdated } from './draftSaver.ts'
import type { Draft } from './drafts.ts'
import { installBackend } from '../../shared/backend.ts'
import { tauriBackend } from '../../shared/tauriBackend.ts'

installBackend(tauriBackend)

const draft = { id: '000001', title: 'Lux EP', revision: 3, tracks: [{ position: 'A1', artist: 'D', title: 'Raven', snippet: null }] } as unknown as Draft

/** A backend that keeps one stored draft and refuses old revisions, as `vinyl_save_draft` does. */
function backend() {
  const stored = { draft: structuredClone(draft) }
  const asked: string[] = []
  let finishCut: () => void = () => {}
  const invoke = async (command: string, args: { draft: Draft }) => {
    asked.push(command)
    if (command === 'vinyl_cut') {
      await new Promise<void>((done) => (finishCut = done))
      const tracks = stored.draft.tracks.map((track) => ({ ...track, snippet: 'snippet-1.mp3' }))
      stored.draft = { ...stored.draft, tracks, revision: stored.draft.revision! + 1 }
    } else {
      if (args.draft.revision !== stored.draft.revision) throw 'This draft was changed on another device. Open it again.'
      stored.draft = { ...args.draft, revision: stored.draft.revision! + 1 }
    }
    return structuredClone(stored.draft)
  }
  Object.assign(globalThis, { window: { __TAURI_INTERNALS__: { invoke } } })
  return { stored, asked, finishCut: () => finishCut() }
}

function saver() {
  const seen = { shown: draft, changed: [] as Draft[], failed: [] as string[] }
  const made = draftSaver('/m', draft, {
    show: (next) => (seen.shown = next),
    changed: (next) => seen.changed.push(next),
    fail: (error) => seen.failed.push(String(error)),
  })
  return { ...made, seen }
}

const titled = (title: string) => (old: Draft) => ({ ...old, title })
const settled = () => new Promise((done) => setImmediate(done))

void test('two quick saves build on each other', async () => {
  const { stored } = backend()
  const { persist, seen } = saver()

  await Promise.all([persist(titled('One')), persist(titled('Two'))])

  assert.deepEqual([stored.draft.title, stored.draft.revision], ['Two', 5])
  assert.deepEqual(seen.failed, [])
})

void test('an edit made while a snippet is cut waits for it and keeps both', async () => {
  const { stored, asked, finishCut } = backend()
  const { persist, cut, seen } = saver()

  const cutting = cut(0, 'source', 0, null)
  const saving = persist(titled('Edited'))
  await settled()
  assert.deepEqual(asked, ['vinyl_cut'])
  finishCut()
  await Promise.all([cutting, saving])

  assert.deepEqual([stored.draft.title, stored.draft.tracks[0]!.snippet], ['Edited', 'snippet-1.mp3'])
  assert.deepEqual([seen.shown.title, seen.shown.tracks[0]!.snippet], ['Edited', 'snippet-1.mp3'])
  assert.deepEqual(seen.failed, [])
})

void test('a draft changed elsewhere is not overwritten, the message says why and it is read again', async () => {
  for (const change of ['save', 'cut'] as const) {
    const { stored, finishCut } = backend()
    const { persist, cut, seen } = saver()
    stored.draft = { ...stored.draft, title: 'Phone', revision: 4 }
    if (change === 'cut') {
      // A cut on this device reads the draft anew; it must not make the other change look seen.
      const cutting = cut(0, 'source', 0, null)
      await settled()
      finishCut()
      await cutting
    }

    await persist(titled('Mac'))

    assert.equal(stored.draft.title, 'Phone')
    assert.deepEqual(seen.failed, ['This draft was changed on another device. Open it again.'])
    assert.equal(isOutdated(seen.failed[0]), true)
  }
  assert.equal(isOutdated('This draft no longer exists.'), true)
  assert.equal(isOutdated('No space left on device'), false)
})

void test('Finish after a failed save saves again first, and finishes only if that save works', async () => {
  const { stored, asked } = backend()
  const { persist, afterSaves, seen } = saver()
  const finish = () => afterSaves(async () => void asked.push('finished'))
  stored.draft = { ...stored.draft, revision: 4 }

  const refused = persist(titled('Typed'))
  await assert.rejects(finish(), /changed on another device/)
  await refused
  assert.deepEqual([asked, seen.shown.title], [['vinyl_save_draft', 'vinyl_save_draft'], 'Typed'])

  // Nothing typed since: Finish itself saves, and that save now works.
  stored.draft = { ...stored.draft, revision: 3 }
  await finish()
  assert.deepEqual(asked, ['vinyl_save_draft', 'vinyl_save_draft', 'vinyl_save_draft', 'finished'])
  assert.equal(stored.draft.title, 'Typed')
})

void test('a cut names its draft and its track by its position as last saved, so typing in that track does not refuse it', async () => {
  const sent: unknown[] = []
  const invoke = async (command: string, args: Record<string, unknown>) => {
    sent.push(args)
    return command === 'vinyl_cut' ? { ...draft, revision: 4 } : { ...(args.draft as Draft), revision: 4 }
  }
  Object.assign(globalThis, { window: { __TAURI_INTERNALS__: { invoke } } })
  const created = { ...draft, created: 1766650000000 } as Draft
  const { change, cut } = draftSaver('/m', created, { show: () => {}, changed: () => {}, fail: () => {} })

  change((old) => ({ ...old, tracks: [{ ...old.tracks[0]!, position: 'B9', title: 'Typed' }] }))
  await cut(0, 'source', 0, 1)

  const { created: id, track, position } = (sent[0] as { request: { created: number; track: number; position: string } }).request
  assert.deepEqual([id, track, position], [1766650000000, 0, 'A1'])
})

void test('a whole recording or download whose save is refused says where its audio still is, unless the draft is gone', async () => {
  for (const reason of ['This draft was changed on another device. Open it again.', 'No space left on device', 'This draft no longer exists.']) {
    Object.assign(globalThis, {
      window: {
        __TAURI_INTERNALS__: {
          invoke: async () => {
            throw reason
          },
        },
      },
    })
    const { cut } = draftSaver('/m', draft, { show: () => {}, changed: () => {}, fail: () => {} })
    const failed = await cut(0, '/electronic/_VINYL/drafts/000001/source-5.wav', 0, null).catch(String)
    const where = ' The audio is still in /electronic/_VINYL/drafts/000001/source-5.wav; Finish moves it to the trash.'
    assert.equal(failed, reason.endsWith('no longer exists.') ? reason : reason + where)
    assert.equal(isOutdated(failed), reason.startsWith('This draft'))
    // A part of it was chosen from audio that stays in the panel.
    assert.equal(await cut(0, 'source', 0, 1).catch(String), reason)
  }
})
