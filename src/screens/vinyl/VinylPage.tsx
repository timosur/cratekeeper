import { invoke } from '@tauri-apps/api/core'
import { useCallback, useEffect, useState } from 'react'
import type { SetStatus } from '../../shared/TrackRow'
import { DiscogsSearch } from './DiscogsSearch'
import { DiscogsToken } from './DiscogsToken'
import { DraftEditor } from './DraftEditor'
import { DraftList } from './DraftList'
import type { Draft, Tools } from './drafts'
import vinyl from './vinyl.module.css'

const TOKEN_REJECTED = 'Discogs rejected the token.'

type Props = { libraryId: string; otherRootKey: string; root: string; setStatus: SetStatus; onDraftCount: (count: number) => void; onFinished: () => void; onFinishFailed: (message: string) => void }

/** Add vinyl: from a Discogs release over a draft to MP3s in the incoming folder. */
export function VinylPage({ libraryId, otherRootKey, root, setStatus, onDraftCount, onFinished, onFinishFailed }: Props) {
  const [tools, setTools] = useState<Tools | null>(null)
  const [hasToken, setHasToken] = useState<boolean | null>(null)
  const [drafts, setDrafts] = useState<Draft[]>([])
  const [openId, setOpenId] = useState<string | null>(null)

  const fail = useCallback((error: unknown) => {
    const message = String(error)
    if (message.includes(TOKEN_REJECTED)) setHasToken(false)
    setStatus(message)
  }, [setStatus])

  const loadDrafts = useCallback(async () => {
    try {
      const found = await invoke<Draft[]>('vinyl_list_drafts', { root })
      setDrafts(found)
      onDraftCount(found.length)
    } catch (error) {
      fail(error)
    }
  }, [root, fail, onDraftCount])

  useEffect(() => {
    void invoke<Tools>('vinyl_tools').then(setTools)
    void invoke<boolean>('vinyl_has_token').then(setHasToken)
  }, [])

  useEffect(() => {
    if (root) void loadDrafts()
  }, [root, loadDrafts])


  return (
    <section className="page">
      <div className="page-head">
        <h2>Add vinyl</h2>
        <p>Find the release on Discogs, give every track a snippet, then finish it into the incoming folder.</p>
      </div>

      {missingTools.length > 0 && (
        <p className={vinyl.notice} role="alert">
          {missingTools.join(' and ')} {missingTools.length > 1 ? 'are' : 'is'} missing. Snippets need it: run{' '}
          <code>brew install {missingTools.join(' ')}</code> in Terminal, then reopen this screen.
        </p>
      )}

      {hasToken === false && <DiscogsToken setStatus={setStatus} fail={fail} onSaved={() => setHasToken(true)} />}
      <DiscogsSearch
        libraryId={libraryId}
        otherRootKey={otherRootKey}
        root={root}
        hasToken={!!hasToken}
        setStatus={setStatus}
        fail={fail}
        onCreated={async (draft) => {
          await loadDrafts()
          setOpenId(draft.id)
        }}
      />

      <DraftList
        drafts={drafts}
        openId={openId}
        onOpen={setOpenId}
        renderEditor={(draft) => (
          <DraftEditor
            key={draft.id}
            root={root}
            initial={draft}
            tools={tools}
            setStatus={setStatus}
            fail={fail}
            onChanged={(changed) => setDrafts((all) => all.map((d) => (d.id === changed.id ? changed : d)))}
            onFinishFailed={onFinishFailed}
            onClosed={async (finished) => {
              setOpenId(null)
              await loadDrafts()
              if (finished) onFinished()
            }}
          />
        )}
      />
    </section>
  )
}
