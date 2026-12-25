import { useState } from 'react'
import { keepKeyOnButton } from '../../shared/keys'
import { isComplete, type SetDetails, type SetEntry } from './setViews'
import { suggest } from './suggest'
import styles from './sets.module.css'

const OFFERED = [
  ['event', 'Event', 'set-events'],
  ['style', 'Style', 'set-styles'],
  ['players', 'Who played', 'set-players'],
] as const

type Props = {
  set: SetEntry
  /** While any set is saved, a second save would be ignored. */
  busy: boolean
  saving: boolean
  onSave: (details: SetDetails) => void
  /** Only a filed set's form can be closed. */
  onCancel?: () => void
}

/** A set's details, with the suggested date and name filled in. Nothing changes before "Save". */
export function SetForm({ set, busy, saving, onSave, onCancel }: Props) {
  const suggested = suggest(set.track, set.date)
  // What the tags hold is kept, since an empty field removes its tag.
  const [values, setValues] = useState({ date: suggested.date, name: suggested.name, event: set.track.album ?? '', style: set.track.genre ?? '', players: set.track.artist ?? '', track_list: set.track_list })
  const change = (field: keyof typeof values) => (event: { target: { value: string } }) => setValues({ ...values, [field]: event.target.value })
  const complete = isComplete(values)

  return (
    <form
      className={styles.form}
      onKeyDown={(event) => keepKeyOnButton(event.nativeEvent)}
      onSubmit={(event) => {
        event.preventDefault()
        if (complete && !busy) onSave(values)
      }}
    >
      <fieldset disabled={busy}>
        <label className={styles.date}>
          Date
          <input type="date" value={values.date} onChange={change('date')} />
        </label>
        <label className={styles.wide}>
          Name
          <input value={values.name} onChange={change('name')} />
        </label>
        {OFFERED.map(([field, label, list]) => (
          <label key={field}>
            {label}
            <input value={values[field]} list={list} onChange={change(field)} />
          </label>
        ))}
        {/* A set to file has none yet; what its tags hold goes back as it was read. */}
        {onCancel && (
          <label className={styles.list}>
            Track list
            <textarea rows={8} value={values.track_list} placeholder="12:30 Artist - Title" onChange={change('track_list')} />
          </label>
        )}
        <button type="submit" className="primary" disabled={!complete}>
          {saving ? 'Saving…' : 'Save'}
        </button>
        {onCancel && (
          <button type="button" className="ghost" onClick={onCancel}>
            Cancel
          </button>
        )}
      </fieldset>
      {suggested.fromFile && <p className={styles.note}>Date taken from the file. Check it.</p>}
    </form>
  )
}
