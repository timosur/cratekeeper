import { invoke } from '@tauri-apps/api/core'
import { useState } from 'react'
import { releaseIdFromUrl, type Draft } from './drafts'
import vinyl from './vinyl.module.css'

type DiscogsResult = { id: number; title: string; label: string; catno: string; year: string; format: string; thumb: string }

type Props = {
  libraryId: string
  otherRootKey: string
  root: string
  /** Without a token there is no search field; what was found stays. */
  hasToken: boolean
  setStatus: (message: string) => void
  fail: (error: unknown) => void
  onCreated: (draft: Draft) => Promise<void>
}

/** Finds a release on Discogs and makes a draft of it. */
export function DiscogsSearch({ libraryId, otherRootKey, root, hasToken, setStatus, fail, onCreated }: Props) {
  const [query, setQuery] = useState('')
  const [results, setResults] = useState<DiscogsResult[]>([])
  const [busy, setBusy] = useState('')
  const [duplicate, setDuplicate] = useState<{ discogsId: number; existingId: string } | null>(null)

  const createDraft = async (discogsId: number, allowDuplicate = false) => {
    setBusy('Loading release from Discogs…')
    setDuplicate(null)
    try {
      const created = await invoke<{ draft?: Draft | null; existing_id?: string | null }>('vinyl_create_draft', {
        library: libraryId,
        root,
        otherRoot: localStorage.getItem(otherRootKey),
        discogsId,
        allowDuplicate,
      })
      if (created.existing_id) {
        setDuplicate({ discogsId, existingId: created.existing_id })
      } else if (created.draft) {
        await onCreated(created.draft)
        setResults([])
        setQuery('')
        setStatus(`Draft ${created.draft.id} created: ${created.draft.artist} - ${created.draft.title}`)
      }
    } catch (error) {
      fail(error)
    } finally {
      setBusy('')
    }
  }

  const search = async () => {
    const releaseId = releaseIdFromUrl(query)
    if (releaseId) return createDraft(releaseId)
    setBusy('Searching Discogs…')
    setDuplicate(null)
    try {
      const found = await invoke<DiscogsResult[]>('vinyl_search', { query })
      setResults(found)
      setStatus(found.length ? `${found.length} Discogs releases found. Pick one.` : 'Nothing found on Discogs.')
    } catch (error) {
      fail(error)
    } finally {
      setBusy('')
    }
  }

  return (
    <>
      {hasToken && (
        <form
          className={vinyl.search}
          onSubmit={(event) => {
            event.preventDefault()
            void search()
          }}
        >
          <input
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            placeholder="Artist, title, catalog number, barcode or Discogs release URL"
            aria-label="Search Discogs"
          />
          <button type="submit" className="primary" disabled={!query.trim() || !!busy}>
            {busy || 'Search'}
          </button>
        </form>
      )}

      {duplicate && (
        <p className={vinyl.notice} role="alert">
          This release is already in your libraries or drafts as <strong>{duplicate.existingId}</strong>.{' '}
          <button type="button" onClick={() => void createDraft(duplicate.discogsId, true)}>
            Add another copy
          </button>{' '}
          <button type="button" className="ghost" onClick={() => setDuplicate(null)}>
            Cancel
          </button>
        </p>
      )}

      {results.length > 0 && (
        <ul className={vinyl.results}>
          {results.map((result) => (
            <li key={result.id}>
              {result.thumb ? <img src={result.thumb} alt="" /> : <span className={vinyl.thumb} />}
              <div>
                <strong>{result.title}</strong>
                <span>{[result.label, result.catno, result.year, result.format].filter(Boolean).join(' · ')}</span>
              </div>
              <button type="button" disabled={!!busy} onClick={() => void createDraft(result.id)}>
                Add
              </button>
            </li>
          ))}
        </ul>
      )}
    </>
  )
}
