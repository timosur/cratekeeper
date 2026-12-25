import { call, onEvent, onMac } from '../../shared/backend.ts'
import { useCallback, useEffect, useState } from 'react'
import type { SetStatus } from '../../shared/TrackRow'
import { DiscogsSearch } from './DiscogsSearch'
import { DiscogsToken } from './DiscogsToken'
import { DraftEditor } from './DraftEditor'
import { DraftList } from './DraftList'
import { isOutdated } from './draftSaver'
import type { Draft, Tools } from './drafts'
import { followDrafts, TokenPrompt, type Recording } from './remote'
import vinyl from './vinyl.module.css'

const TOKEN_REJECTED = 'Discogs rejected the token.'

type Props = { libraryId: string; otherRootKey: string; root: string; setStatus: SetStatus; onDraftCount: (count: number) => void; onFinished: () => void; onFinishFailed: (message: string) => void }

/** On a phone, a recording it left running, for the way back to its track. */
function useRunningRecording(openId: string | null) {
  const [running, setRunning] = useState<Recording>()
  useEffect(() => {
    if (onMac) return
    const read = () =>
      void call<Recording[]>('vinyl_record_state')
        .then((all) => setRunning(all.find((one) => one.running) ?? all[0]))
        .catch(() => {})
    read()
    const listening = [onEvent('phone-changed', read), onEvent('phone-reread', read)]
    return () => listening.forEach((started) => void started.then((stop) => stop()))
  }, [openId])
  return running
}

/** Add vinyl: from a Discogs release over a draft to MP3s in the incoming folder. */
export function VinylPage({ libraryId, otherRootKey, root, setStatus, onDraftCount, onFinished, onFinishFailed }: Props) {
  const [tools, setTools] = useState<Tools | null>(null)
  const [hasToken, setHasToken] = useState<boolean | null>(null)
  const [drafts, setDrafts] = useState<Draft[]>([])
  // Kept as it was opened: another device may finish or delete it while it is open here.
  const [open, setOpen] = useState<Draft | null>(null)
  const openId = open?.id ?? null
  const running = useRunningRecording(openId)

  const fail = useCallback((error: unknown) => {
    const message = String(error)
    if (message.includes(TOKEN_REJECTED)) setHasToken(false)
    setStatus(message)
  }, [setStatus])

  const loadDrafts = useCallback(async () => {
    try {
      const found = await call<Draft[]>('vinyl_list_drafts', { root })
      setDrafts(found)
      onDraftCount(found.length)
    } catch (error) {
      fail(error)
    }
  }, [root, fail, onDraftCount])

  useEffect(() => {
    void call<Tools>('vinyl_tools').then(setTools)
    void call<boolean>('vinyl_has_token').then(setHasToken)
  }, [])

  useEffect(() => {
    if (root) void loadDrafts()
  }, [root, loadDrafts])

  // Read again when a phone changed a draft; an open editor keeps what is being typed.
  useEffect(() => followDrafts(libraryId, () => void loadDrafts()), [libraryId, loadDrafts])


  return (
    <section className="page">
      <div className="page-head">
        <h2>Add vinyl</h2>
        <p>Find the release on Discogs, give every track a snippet, then finish it into the incoming folder.</p>
      </div>

      {missingTools.length > 0 && (
        <p className={vinyl.notice} role="alert">
          {missingTools.join(' and ')} {missingTools.length > 1 ? 'are' : 'is'} missing{onMac ? '' : ' on the Mac'}. Snippets need it: run{' '}
          <code>brew install {missingTools.join(' ')}</code> in Terminal{onMac ? '' : ' there'}, then reopen this screen.
        </p>
      )}

      {hasToken === false && <TokenPrompt field={<DiscogsToken setStatus={setStatus} fail={fail} onSaved={() => setHasToken(true)} />} />}

      {running && running.id !== openId && (
        <p className={vinyl.notice} role="status">
          A recording of {running.position} {running.title} in draft {running.id} {running.running ? 'is running' : 'has ended and is not saved yet'}.{' '}
          {running.root === root ? (
            <button type="button" onClick={() => setOpen(drafts.find((draft) => draft.id === running.id) ?? null)}>
              Open
            </button>
          ) : (
            'It is in the other library.'
          )}
        </p>
      )}
      <DiscogsSearch
        libraryId={libraryId}
        otherRootKey={otherRootKey}
        root={root}
        hasToken={!!hasToken}
        setStatus={setStatus}
        fail={fail}
        onCreated={async (draft) => {
          await loadDrafts()
          setOpen(draft)
        }}
      />

      <DraftList
        drafts={drafts}
        open={open}
        onOpen={setOpen}
        renderEditor={(draft) => (
          <DraftEditor
            key={draft.id}
            root={root}
            recording={running?.root === root && running.id === draft.id ? running : undefined}
            initial={draft}
            tools={tools}
            setStatus={setStatus}
            fail={(error) => {
              fail(error)
              // So that opening it again shows what is stored.
              if (isOutdated(error)) void loadDrafts()
            }}
            onChanged={(changed) => setDrafts((all) => all.map((d) => (d.id === changed.id ? changed : d)))}
            onFinishFailed={onFinishFailed}
            onClosed={async (finished) => {
              setOpen(null)
              await loadDrafts()
              if (finished) onFinished()
            }}
          />
        )}
      />
    </section>
  )
}
