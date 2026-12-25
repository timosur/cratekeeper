import assert from 'node:assert/strict'
import { test } from 'node:test'
import { createElement } from 'react'
import { renderToString } from 'react-dom/server'
import { installBackend } from '../shared/backend.ts'
import { tauriBackend } from '../shared/tauriBackend.ts'
import type { LibraryId } from '../shared/tracks.ts'
import { readSets, useLibraryData, type LibraryData } from './useLibraryData.ts'

installBackend(tauriBackend)

function mockInvoke(handler: (command: string) => unknown) {
  Object.assign(globalThis, { window: { __TAURI_INTERNALS__: { invoke: async (command: string) => handler(command) } } })
}

/** The hook's loads; a server render runs it once, and state set later goes nowhere. */
function loads(library: LibraryId) {
  let data!: LibraryData
  renderToString(
    createElement(() => {
      data = useLibraryData(library, '', () => {})
      return null
    }),
  )
  return data
}

async function commandsOfRefresh(library: LibraryId) {
  const commands: string[] = []
  mockInvoke((command) => {
    commands.push(command)
    if (command === 'scan_library') return { tracks: [], genres: [] }
    return []
  })
  await loads(library).refresh('/m')
  return commands
}

void test('the sets are read with the library, in Electronic only', async () => {
  assert.ok((await commandsOfRefresh('electronic')).includes('list_sets'))
  assert.ok(!(await commandsOfRefresh('commercial')).includes('list_sets'))
})

void test('a failed read of the sets says why and shows no new list', async () => {
  mockInvoke(() => {
    throw 'Connect its disk.'
  })
  const shown: unknown[] = []
  const said: string[] = []
  await readSets({ current: 0 }, '/m', (sets) => shown.push(sets), (message) => said.push(message))
  assert.deepEqual([shown, said], [[], ['Reading the sets failed: Connect its disk.']])
})

void test('a read of the sets that a later one overtook is not shown', async () => {
  const answers: ((sets: unknown) => void)[] = []
  mockInvoke(() => new Promise((resolve) => answers.push(resolve)))
  const shown: unknown[] = []
  const latest = { current: 0 }
  const older = readSets(latest, '/m', (sets) => shown.push(sets), () => {})
  const newer = readSets(latest, '/m', (sets) => shown.push(sets), () => {})
  answers[1]!(['new'])
  answers[0]!(['old'])
  await Promise.all([older, newer])
  assert.deepEqual(shown, [['new']])
})

void test('a phone reads the sets with the library too', async () => {
  installBackend({ ...tauriBackend, onMac: false })
  try {
    assert.ok((await commandsOfRefresh('electronic')).includes('list_sets'))
  } finally {
    installBackend(tauriBackend)
  }
})
