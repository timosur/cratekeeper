import { invoke } from '@tauri-apps/api/core'
import { openUrl } from '@tauri-apps/plugin-opener'
import { useState } from 'react'
import styles from './DiscogsToken.module.css'

type Props = { setStatus: (message: string) => void; fail: (error: unknown) => void; onSaved: () => void }

/** Asks for the Discogs token, which stays in the Keychain. */
export function DiscogsToken({ setStatus, fail, onSaved }: Props) {
  const [tokenInput, setTokenInput] = useState('')

  const saveToken = async () => {
    try {
      await invoke('vinyl_set_token', { token: tokenInput })
      setTokenInput('')
      onSaved()
      setStatus('Discogs token saved in the Keychain.')
    } catch (error) {
      fail(error)
    }
  }

  return (
    <form
      className={styles.token}
      onSubmit={(event) => {
        event.preventDefault()
        void saveToken()
      }}
    >
      <p>
        Add vinyl needs a Discogs personal access token. Create one under{' '}
        <a href="https://www.discogs.com/settings/developers" onClick={(event) => (event.preventDefault(), void openUrl('https://www.discogs.com/settings/developers'))}>
          Discogs → Settings → Developers
        </a>{' '}
        and paste it here. It is kept in the macOS Keychain.
      </p>
      <input type="password" value={tokenInput} onChange={(event) => setTokenInput(event.target.value)} placeholder="Discogs token" aria-label="Discogs token" />
      <button type="submit" className="primary" disabled={!tokenInput.trim()}>
        Save token
      </button>
    </form>
  )
}
