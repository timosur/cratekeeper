import { call } from '../../shared/backend.ts'
import { Fragment, useCallback, useEffect, useRef, useState } from 'react'
import { TrackRow, type SetStatus } from '../../shared/TrackRow'
import type { StickerRecord, StickerTrack } from './sticker'
import { useSpaceToggle } from './useSpaceToggle'
import vinyl from './vinyl.module.css'

/** Table row under a track: starts playing at once, with the same waveform and controls as the Library rows. */
function PlayerRow({ path, label, setStatus }: { path: string; label: string; setStatus: SetStatus }) {
  const listRef = useRef<HTMLUListElement>(null)
  useSpaceToggle(() => {
    const audio = listRef.current?.querySelector('audio')
    if (audio) void (audio.paused ? audio.play() : audio.pause())
  })
  return (
    <tr>
      <td colSpan={5}>
        <ul ref={listRef} className={vinyl.player}>
          <TrackRow onDemand opened path={path} label={label} setStatus={setStatus} />
        </ul>
      </td>
    </tr>
  )
}

interface VinylRecord extends StickerRecord {
  catno: string
  year: string
  tracks: (StickerTrack & { location: string })[]
}

type CollectionProps = { root: string; setStatus: SetStatus; onAdd: () => void; onPrint: () => void; onChanged: () => void }

/** Finished vinyls: the [000123-A1] MP3s in the library, grouped by record ID. */
export function VinylCollection({ root, setStatus, onAdd, onPrint, onChanged }: CollectionProps) {
  const [records, setRecords] = useState<VinylRecord[] | null>(null)
  const [filter, setFilter] = useState('')
  const [confirmId, setConfirmId] = useState<string | null>(null)
  const [playing, setPlaying] = useState<string | null>(null)

  const load = useCallback(async () => {
    try {
      setRecords(await call<VinylRecord[]>('vinyl_records', { root }))
    } catch (error) {
      setStatus(String(error))
    }
  }, [root, setStatus])

  useEffect(() => {
    if (root) void load()
    return () => setPlaying(null)
  }, [root, load])

  const remove = async (record: VinylRecord) => {
    setPlaying(null)
    try {
      const moved = await call<number>('vinyl_delete_record', { root, id: record.id })
      setStatus(`${record.id} deleted: ${moved} track${moved === 1 ? '' : 's'} moved to _BACKUP_ORGANIZE/_TRASH.`)
      setConfirmId(null)
      await load()
      onChanged()
    } catch (error) {
      setStatus(String(error))
    }
  }

  const query = filter.trim().toLowerCase()
  const shown = (records ?? []).filter(
    (record) =>
      !query ||
      [record.id, record.release, record.label, record.catno, record.year, ...record.tracks.flatMap((t) => [t.artist, t.title])]
        .join(' ')
        .toLowerCase()
        .includes(query),
  )
  const trackCount = (records ?? []).reduce((sum, record) => sum + record.tracks.length, 0)

  return (
    <section className="page">
      <div className={vinyl.collectionHead}>
        <div className="page-head">
          <h2>Vinyls</h2>
          <p>
            {records === null
              ? 'Reading the library…'
              : `${records.length} record${records.length === 1 ? '' : 's'}, ${trackCount} track${trackCount === 1 ? '' : 's'}. Each record is its [000123-A1] MP3s in the library.`}
          </p>
        </div>
        <div className={vinyl.actions}>
          <button type="button" onClick={onPrint}>
            Print stickers
          </button>
          <button type="button" className="primary" onClick={onAdd}>
            Add vinyl
          </button>
        </div>
      </div>
      <input value={filter} onChange={(event) => (setFilter(event.target.value), setPlaying(null))} placeholder="Filter by ID, release, label, catalog number, artist or title" aria-label="Filter vinyls" />
      {records && shown.length === 0 && <p className="empty-note">{records.length ? 'No record matches the filter.' : 'No vinyls yet. Add one with Add vinyl.'}</p>}
      {shown.map((record) => (
        <article key={record.id} className={vinyl.record}>
          <header>
            <div>
              <h3>
                <code>{record.id}</code> {record.release || 'Unknown release'}
              </h3>
              <p>{[record.label, record.catno, record.year].filter(Boolean).join(' · ')}</p>
            </div>
            <span className={vinyl.spacer} />
            {confirmId === record.id ? (
              <>
                <span>
                  Move {record.tracks.length} track{record.tracks.length === 1 ? '' : 's'} to the trash?
                </span>
                <button type="button" onClick={() => void remove(record)}>
                  Delete
                </button>
                <button type="button" className="ghost" onClick={() => setConfirmId(null)}>
                  Keep
                </button>
              </>
            ) : (
              <button type="button" className="ghost" onClick={() => setConfirmId(record.id)}>
                Delete record
              </button>
            )}
          </header>
          <table className={vinyl.tracks}>
            <tbody>
              {record.tracks.map((track) => (
                <Fragment key={track.path}>
                  <tr>
                    <td>{track.position}</td>
                    <td>
                      {track.artist} - {track.title}
                    </td>
                    <td className={vinyl.location}>{track.location}</td>
                    <td aria-label={`${track.stars} stars`}>{'★'.repeat(track.stars)}</td>
                    <td>
                      <button type="button" className="ghost" onClick={() => setPlaying(playing === track.path ? null : track.path)}>
                        {playing === track.path ? 'Close' : '▶ Play'}
                      </button>
                    </td>
                  </tr>
                  {playing === track.path && <PlayerRow path={track.path} label={`${track.artist} - ${track.title}`} setStatus={setStatus} />}
                </Fragment>
              ))}
            </tbody>
          </table>
        </article>
      ))}
    </section>
  )
}
