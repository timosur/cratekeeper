// Phone access, for both libraries. Outside React: it starts with the app and outlives a switch of library.

import { call, onMac } from '../shared/backend.ts'
import { LIBRARIES } from '../shared/tracks.ts'

/** Only 'off' is ever stored: phone access is on until the user turns it off. */
const PHONE_KEY = 'phoneAccess'
/** The server drops a code after this long, so it isn't shown longer either. */
const CODE_LIFETIME = 5 * 60 * 1000

type Server = { on: boolean; url: string | null; phones: number }
export type Phone = Server & {
  /** The pairing code while it is valid, else ''. */
  code: string
  /** Why the last action failed, or that a phone was paired. */
  message: string
  busy: boolean
}

let phone: Phone = { on: false, url: null, phones: 0, code: '', message: '', busy: false }
const listeners = new Set<() => void>()
const update = (change: Partial<Phone>) => {
  phone = { ...phone, ...change }
  listeners.forEach((listener) => listener())
}
export const getPhone = () => phone
export const subscribePhone = (listener: () => void) => {
  listeners.add(listener)
  return () => void listeners.delete(listener)
}

/** Starts or stops the server as chosen, with the folders as they are now. Safe to repeat. */
export async function configurePhone() {
  // Phone access is the Mac's to set, not a phone's.
  if (!onMac) return
  try {
    const server = await call<Server>('phone_configure', {
      enabled: localStorage.getItem(PHONE_KEY) !== 'off',
      electronicRoot: localStorage.getItem(LIBRARIES.electronic.rootKey),
      commercialRoot: localStorage.getItem(LIBRARIES.commercial.rootKey),
    })
    update({ ...server, message: '', ...(server.on ? {} : { code: '' }) })
  } catch (error) {
    update({ message: String(error) })
    await refreshPhone()
  }
}

/** The Mac's address changes with the network. */
export async function refreshPhone() {
  try {
    update(await call<Server>('phone_state'))
  } catch (error) {
    update({ message: String(error) })
  }
}

/** For while Settings is shown: reads the state now, and when the window or the network comes back. */
export function watchPhone(page: EventTarget) {
  const read = () => void refreshPhone()
  read()
  page.addEventListener('focus', read)
  page.addEventListener('online', read)
  return () => {
    page.removeEventListener('focus', read)
    page.removeEventListener('online', read)
  }
}

export async function turnPhone(on: boolean) {
  if (on) localStorage.removeItem(PHONE_KEY)
  else localStorage.setItem(PHONE_KEY, 'off')
  update({ busy: true, message: '' })
  await configurePhone()
  update({ busy: false })
}

export async function pairPhone() {
  try {
    // The code itself comes with the event, as one asked for in the shell does.
    await call('phone_pair_code')
  } catch (error) {
    update({ message: String(error) })
  }
}

let hiding: ReturnType<typeof setTimeout> | undefined
/** There is a new code, from the button or the shell; the one before is no longer valid. */
export function showCode(code: string) {
  update({ code, message: '' })
  clearTimeout(hiding)
  hiding = setTimeout(() => update({ code: '' }), CODE_LIFETIME)
}

export async function unpairPhones() {
  try {
    update({ ...(await call<Server>('phone_unpair_all')), code: '', message: '' })
  } catch (error) {
    // The phones are refused all the same.
    update({ code: '', message: String(error) })
    await refreshPhone()
  }
}

/** The shown code is gone: a phone paired with it, or it was guessed wrong too often or too old. */
export async function pairingEnded(paired: boolean) {
  update({ code: '', message: paired ? 'Phone paired.' : '' })
  await refreshPhone()
}
