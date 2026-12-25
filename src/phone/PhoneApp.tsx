import { useEffect, useState, useSyncExternalStore, type FormEvent } from 'react'
import App from '../App.tsx'
import { UNREACHABLE, type PhoneBackend } from './backend.ts'
import styles from './PhoneApp.module.css'

function Pairing({ phone, busy, message }: { phone: PhoneBackend; busy: boolean; message: string }) {
  const [code, setCode] = useState('')
  const pair = (event: FormEvent) => {
    event.preventDefault()
    void phone.pair(code)
  }
  return (
    <main className={styles.page}>
      <form className={styles.pairing} onSubmit={pair}>
        <p>Add this page to the home screen first, then pair there.</p>
        <label>
          Code
          <input inputMode="numeric" autoComplete="one-time-code" maxLength={6} value={code} onChange={(event) => setCode(event.target.value)} />
        </label>
        <button type="submit" className="primary" disabled={busy || !code.trim()}>
          Pair
        </button>
        <p role="status">{message}</p>
      </form>
    </main>
  )
}

const cover = (dialog: HTMLDialogElement | null) => {
  if (dialog && !dialog.open) dialog.showModal()
}

/** Covers the page, which stays as it is underneath, while the Mac can't be reached. */
function Unreachable({ onRetry }: { onRetry: () => void }) {
  return (
    <dialog ref={cover} className={styles.unreachable} aria-label="Not connected" onCancel={(event) => event.preventDefault()}>
      <p role="alert">{UNREACHABLE}</p>
      <button type="button" className="primary" onClick={onRetry}>
        Try again
      </button>
    </dialog>
  )
}

/** The app's own screens, behind pairing. */
export default function PhoneApp({ phone }: { phone: PhoneBackend }) {
  const { unpaired, lost, pairing, message } = useSyncExternalStore(phone.subscribe, phone.snapshot)

  // Coming back to the page, after the phone was locked for example.
  useEffect(() => {
    const read = () => {
      if (document.visibilityState === 'visible') phone.wake()
    }
    document.addEventListener('visibilitychange', read)
    window.addEventListener('pageshow', read)
    return () => {
      document.removeEventListener('visibilitychange', read)
      window.removeEventListener('pageshow', read)
    }
  }, [phone])

  return (
    <>
      {unpaired ? <Pairing phone={phone} busy={pairing} message={message} /> : <App />}
      {lost && <Unreachable onRetry={phone.retry} />}
    </>
  )
}
