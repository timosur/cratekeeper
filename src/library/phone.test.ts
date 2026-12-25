import assert from 'node:assert/strict'
import { beforeEach, mock, test } from 'node:test'
import { configurePhone, getPhone, refreshPhone, pairingEnded, pairPhone, showCode, turnPhone, unpairPhones, watchPhone } from './phone.ts'
import { installBackend } from '../shared/backend.ts'
import { tauriBackend } from '../shared/tauriBackend.ts'

installBackend(tauriBackend)

type Call = { command: string; args: Record<string, unknown> }

/** Answers `invoke` in place of the Tauri backend, like a server that starts unless told otherwise. */
function mockBackend({ portTaken = false, phones = 0 } = {}) {
  const calls: Call[] = []
  Object.assign(globalThis, {
    window: {
      __TAURI_INTERNALS__: {
        invoke: async (command: string, args: Record<string, unknown>) => {
          calls.push({ command, args })
          if (command === 'phone_pair_code') {
            showCode('042137')
            return '042137'
          }
          if (command === 'phone_configure' && args.enabled && portTaken) throw 'Port 4710 is used by another program.'
          const on = command === 'phone_configure' ? args.enabled === true : !portTaken
          return { on, url: on ? 'http://192.168.1.20:4710' : null, phones: command === 'phone_unpair_all' ? 0 : phones }
        },
      },
    },
  })
  return calls
}

const stored = new Map<string, string>()
Object.assign(globalThis, {
  localStorage: {
    getItem: (key: string) => stored.get(key) ?? null,
    setItem: (key: string, value: string) => void stored.set(key, value),
    removeItem: (key: string) => void stored.delete(key),
  },
})
beforeEach(() => stored.clear())
// A shown code is hidden by a timer, which must not keep the test run waiting.
mock.timers.enable({ apis: ['setTimeout'] })

const enabled = (calls: Call[]) => calls.filter((call) => call.command === 'phone_configure').map((call) => call.args.enabled)

void test('phone access is on until the user turns it off, and then stays off', async () => {
  const calls = mockBackend()
  await configurePhone()
  assert.equal(getPhone().on, true)
  await turnPhone(false)
  assert.equal(getPhone().on, false)
  // The next start of the app.
  await configurePhone()
  await turnPhone(true)
  await configurePhone()
  assert.deepEqual(enabled(calls), [true, false, false, true, true])
})

void test('both folders are passed, also a newly picked one', async () => {
  const calls = mockBackend()
  stored.set('libraryRoot', '/music/electronic')
  await configurePhone()
  stored.set('libraryRoot.commercial', '/usb/commercial')
  await configurePhone()
  assert.deepEqual(
    calls.map((call) => [call.args.electronicRoot, call.args.commercialRoot]),
    [
      ['/music/electronic', null],
      ['/music/electronic', '/usb/commercial'],
    ],
  )
})

void test('a failed start shows the reason and is tried again at the next start', async () => {
  mockBackend({ portTaken: true, phones: 2 })
  await configurePhone()
  assert.deepEqual([getPhone().on, getPhone().message, getPhone().phones], [false, 'Port 4710 is used by another program.', 2])
  const calls = mockBackend()
  await configurePhone()
  assert.deepEqual(enabled(calls), [true])
  assert.equal(getPhone().message, '')
})

void test('the code is shown until a phone pairs with it', async () => {
  mockBackend({ phones: 1 })
  await configurePhone()
  await pairPhone()
  assert.equal(getPhone().code, '042137')
  await pairingEnded(true)
  assert.deepEqual([getPhone().code, getPhone().message, getPhone().phones], ['', 'Phone paired.', 1])
})

void test('the code is hidden once it is guessed too often, too old, or the phones are unpaired', async () => {
  mockBackend({ phones: 1 })
  await configurePhone()
  await pairPhone()
  await pairingEnded(false)
  assert.deepEqual([getPhone().code, getPhone().message], ['', ''])

  await pairPhone()
  mock.timers.tick(5 * 60 * 1000 - 1)
  assert.equal(getPhone().code, '042137')
  mock.timers.tick(1)
  assert.equal(getPhone().code, '')

  await pairPhone()
  await unpairPhones()
  assert.deepEqual([getPhone().code, getPhone().phones], ['', 0])
})

void test('a code asked for in the shell replaces the shown one and has its own five minutes', async () => {
  mockBackend()
  await configurePhone()
  await pairPhone()
  mock.timers.tick(4 * 60 * 1000)
  showCode('555555')
  assert.equal(getPhone().code, '555555')
  mock.timers.tick(5 * 60 * 1000 - 1)
  assert.equal(getPhone().code, '555555')
  mock.timers.tick(1)
  assert.equal(getPhone().code, '')
})

void test('the address is read again, and a shown code and message stay', async () => {
  mockBackend({ phones: 1 })
  await configurePhone()
  await pairPhone()
  await pairingEnded(true)
  await pairPhone()
  let url = 'http://10.0.0.5:4710'
  Object.assign(globalThis, { window: { __TAURI_INTERNALS__: { invoke: async () => ({ on: true, url, phones: 1 }) } } })
  await refreshPhone()
  assert.deepEqual([getPhone().url, getPhone().code], [url, '042137'])

  mockBackend({ portTaken: true })
  await configurePhone()
  Object.assign(globalThis, { window: { __TAURI_INTERNALS__: { invoke: async () => ({ on: false, url: (url = ''), phones: 0 }) } } })
  await refreshPhone()
  assert.equal(getPhone().message, 'Port 4710 is used by another program.')
})

void test('while Settings is shown the address is read again on focus and when the network comes back', async () => {
  const calls = mockBackend()
  const page = new EventTarget()
  const stop = watchPhone(page)
  page.dispatchEvent(new Event('focus'))
  page.dispatchEvent(new Event('online'))
  stop()
  page.dispatchEvent(new Event('focus'))
  page.dispatchEvent(new Event('online'))
  assert.deepEqual(calls.map((call) => call.command), ['phone_state', 'phone_state', 'phone_state'])
})
