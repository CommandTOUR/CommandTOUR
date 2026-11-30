'use client'

// Quick add for one segment: "Add Flight Times" turns only the missing dates and times into plain-text cells, right in the expanded row.
// Enter saves what was typed, so does Tab out of the last cell; Escape cancels. One save is one write (and one Undo).
import { useRef, useState } from 'react'
import { parseTime } from '@/lib/travel/time'
import { FS, SMALL_LABEL, LINK_BTN, LOCAL_TIME_HINT } from './shared'

const isTime = (key) => key.endsWith('_time')

//   gaps    [{ key, label }] the fields this segment is missing
//   onSave  async (values) -> true when saved
export default function SegmentTimes({ action, number, gaps, onSave }) {
  const [open, setOpen] = useState(false)
  const [values, setValues] = useState({})
  const [error, setError] = useState('')
  const [saving, setSaving] = useState(false)
  const cells = useRef(null)
  const tabbing = useRef(false) // a forward Tab is being pressed (focus moves between key down and key up)
  const busy = useRef(false)

  const close = () => { setOpen(false); setValues({}); setError('') }
  const save = async () => {
    if (busy.current) return
    // a date typed only part way has an empty value: say so instead of dropping it
    if ([...cells.current.querySelectorAll('input[type="date"]')].some(i => i.validity.badInput)) { setError('Finish the date, or clear it.'); return }
    const out = {}
    for (const { key } of gaps) {
      const text = String(values[key] || '').trim()
      if (!text) continue
      if (isTime(key)) {
        const t = parseTime(text)
        if (!t.ok) { setError('Check the time: use a format like 2:30 PM or 1430.'); return }
        out[key] = t.value
      } else {
        if (text < '2000-01-01') { setError('Check the year in the date.'); return }
        out[key] = text
      }
    }
    if (!Object.keys(out).length) { close(); return }
    busy.current = true; setSaving(true); setError('')
    const ok = await onSave(out)
    busy.current = false; setSaving(false)
    if (ok) close()
  }

  if (!open) {
    return <button type="button" data-add-times="" aria-label={`${action} For Segment ${number}`} onClick={() => setOpen(true)} style={{ ...LINK_BTN, marginLeft: 102, marginBottom: 2 }}>{action}</button>
  }
  return (
    <div data-times-editor="" style={{ marginLeft: 102, padding: '2px 0 6px' }}>
      <div ref={cells} style={{ display: 'flex', flexWrap: 'wrap', gap: 14 }}
        onKeyUp={() => { tabbing.current = false }} // a Tab that stayed inside the cells is over: a later click away must not save
        onKeyDown={e => {
          tabbing.current = e.key === 'Tab' && !e.shiftKey
          if (e.key === 'Enter') { e.preventDefault(); save() }
          else if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); close() }
        }}
        onBlur={e => { if (tabbing.current && !e.currentTarget.contains(e.relatedTarget)) { tabbing.current = false; save() } }}>
        {gaps.map((g, i) => (
          <label key={g.key} style={{ display: 'block', width: isTime(g.key) ? 100 : 140 }}>
            <span style={{ ...SMALL_LABEL, display: 'block' }}>{g.label}</span>
            <input className="plain-cell" type={isTime(g.key) ? 'text' : 'date'} aria-label={`${g.label} For Segment ${number}`} autoFocus={i === 0} readOnly={saving}
              placeholder={isTime(g.key) ? '2:30 PM' : undefined} value={values[g.key] || ''} onChange={e => { const v = e.target.value; setValues(prev => ({ ...prev, [g.key]: v })); setError('') }}
              style={{ borderBottomColor: 'var(--border-stronger)' }} />
          </label>
        ))}
      </div>
      {error && <div role="alert" style={{ fontSize: FS.small, color: 'var(--color-danger)', marginTop: 4 }}>{error}</div>}
      <div style={{ display: 'flex', alignItems: 'baseline', flexWrap: 'wrap', columnGap: 14, rowGap: 2, marginTop: 4 }}>
        <button type="button" tabIndex={-1} disabled={saving} onClick={save} style={LINK_BTN}>{saving ? 'Saving…' : 'Save'}</button>
        <button type="button" tabIndex={-1} disabled={saving} onClick={close} style={LINK_BTN}>Cancel</button>
        <span style={{ fontSize: FS.small, color: 'var(--text-muted-legible)' }}>{LOCAL_TIME_HINT} Enter saves, Escape cancels.</span>
      </div>
    </div>
  )
}
