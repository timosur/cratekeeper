import { invoke } from '@tauri-apps/api/core'
import { useEffect, useState } from 'react'
import { createPortal, flushSync } from 'react-dom'
import { PER_SHEET, stickersFor, toSheets, type Sticker, type StickerRecord } from './sticker'
import vinyl from './vinyl.module.css'
import styles from './PrintStickers.module.css'

type StickerData = { records: StickerRecord[]; printed: string[]; rekordbox_error?: string | null }

const TEST_SHEET = [Array<null>(PER_SHEET).fill(null)]

/** Lays the sticker out off screen in the printed size and checks for overflow. */
const fits = (sticker: Sticker) => {
  const box = document.createElement('div')
  box.className = `${styles.sticker} ${styles.measure}`
  box.style.fontSize = `${sticker.pt}pt`
  for (const text of [sticker.header, ...sticker.lines]) box.appendChild(document.createElement('p')).textContent = text
  document.body.append(box)
  const ok = box.scrollHeight <= box.clientHeight
  box.remove()
  return ok
}

type Props = { root: string; setStatus: (message: string) => void; askPrinted: string[]; setAskPrinted: (ids: string[]) => void }

export function PrintStickers({ root, setStatus, askPrinted, setAskPrinted }: Props) {
  const [data, setData] = useState<StickerData | null>(null)
  const [loadError, setLoadError] = useState('')
  const [selected, setSelected] = useState<ReadonlySet<string>>(new Set())
  const [start, setStart] = useState(1)
  // Stays rendered after printing: macOS draws the pages while its dialog is open.
  const [sheets, setSheets] = useState<(Sticker | null)[][]>([])
  const [outlines, setOutlines] = useState(false)

  useEffect(() => {
    if (!root) return
    invoke<StickerData>('vinyl_stickers', { root }).then(setData, (error) => setLoadError(String(error)))
  }, [root])

  const records = data?.records ?? []
  const notPrinted = records.filter((record) => !data?.printed.includes(record.id)).map((record) => record.id)

  const toggle = (id: string) =>
    setSelected((current) => {
      const next = new Set(current)
      if (!next.delete(id)) next.add(id)
      return next
    })

  const openDialog = async (pages: (Sticker | null)[][], test: boolean) => {
    flushSync(() => {
      setSheets(pages)
      setOutlines(test)
    })
    try {
      // Tauri replaces window.print with a call that returns once the dialog is open.
      // oxlint-disable-next-line typescript/await-thenable
      await window.print()
      return true
    } catch (error) {
      setStatus(`Could not open the print dialog: ${String(error)}`)
      return false
    }
  }

  const print = async () => {
    const chosen = records.filter((record) => selected.has(record.id))
    const pages = toSheets(chosen.flatMap((record) => stickersFor(record, fits)), start)
    setAskPrinted([])
    if (await openDialog(pages, false)) setAskPrinted(chosen.map((record) => record.id))
  }

  const markPrinted = async () => {
    try {
      const printed = await invoke<string[]>('vinyl_mark_printed', { root, ids: askPrinted })
      setData((current) => current && { ...current, printed })
      setSelected(new Set())
      setStatus(`${askPrinted.length} record${askPrinted.length === 1 ? '' : 's'} marked as printed.`)
      setAskPrinted([])
    } catch (error) {
      setStatus(String(error))
    }
  }

  return (
    <section className="page">
      <div className="page-head">
        <h2>Print stickers</h2>
        <p>
          For A4 sheets with 12 stickers (2 × 6, 97 × 42.3 mm). In the print dialog choose A4 and 100% scale. Print a test page on plain paper
          first and hold it against a sticker sheet.
        </p>
      </div>
      {data?.rekordbox_error && (
        <p className={vinyl.notice}>Key and BPM from rekordbox are missing, only the files' own tags are used: {data.rekordbox_error}</p>
      )}
      <div className={vinyl.actions}>
        <button type="button" onClick={() => setSelected(new Set(notPrinted))} disabled={!notPrinted.length}>
          Select not printed
        </button>
        <label>
          First free sticker on the sheet
          <select value={start} onChange={(event) => setStart(Number(event.target.value))}>
            {Array.from({ length: PER_SHEET }, (_, i) => (
              <option key={i}>{i + 1}</option>
            ))}
          </select>
        </label>
        <span className={vinyl.spacer} />
        <button type="button" className="ghost" onClick={() => void openDialog(TEST_SHEET, true)}>
          Test page
        </button>
        <button type="button" className="primary" onClick={() => void print()} disabled={!selected.size}>
          Print{selected.size ? ` ${selected.size} record${selected.size === 1 ? '' : 's'}` : ''}
        </button>
      </div>
      {askPrinted.length > 0 && (
        <div className={`${vinyl.notice} ${vinyl.actions}`} role="status">
          <span>Did it print?</span>
          <button type="button" className="primary" onClick={() => void markPrinted()}>
            Yes, mark as printed
          </button>
          <button type="button" className="ghost" onClick={() => setAskPrinted([])}>
            No
          </button>
        </div>
      )}
      {loadError && <p className={vinyl.notice}>Could not list the records: {loadError}</p>}
      {!data && !loadError && root && <p className="empty-note">Reading the library…</p>}
      {data && !records.length && <p className="empty-note">No vinyls in the library yet.</p>}
      <ul className={styles.records}>
        {records.map((record) => (
          <li key={record.id}>
            <label>
              <input type="checkbox" checked={selected.has(record.id)} onChange={() => toggle(record.id)} />
              <code>{record.id}</code>
              <span>{[record.label, record.release].filter(Boolean).join(' - ') || 'Unknown release'}</span>
              <span className={vinyl.spacer} />
              {notPrinted.includes(record.id) && <span className={vinyl.missing}>Not printed</span>}
              <span className={vinyl.location}>
                {record.tracks.length} track{record.tracks.length === 1 ? '' : 's'}
              </span>
            </label>
          </li>
        ))}
      </ul>
      {createPortal(
        <div className={styles.print}>
          {sheets.map((sheet, page) => (
            <div key={page} className={styles.sheet}>
              {sheet.map((sticker, slot) => (
                <div key={slot} className={outlines ? `${styles.sticker} ${styles.outline}` : styles.sticker} style={sticker ? { fontSize: `${sticker.pt}pt` } : undefined}>
                  {sticker && [sticker.header, ...sticker.lines].map((text, line) => <p key={line}>{text}</p>)}
                </div>
              ))}
            </div>
          ))}
        </div>,
        document.body,
      )}
    </section>
  )
}
