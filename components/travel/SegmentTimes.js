'use client'

// Quick add for one segment: "Add Flight Times" turns the missing times into plain-text cells right in the expanded row, with the flight's
// date as plain text beside them. A date is asked for only when the segment has none, and starts blank. The "Arrives" menu sets the day
// of arrival (lib/travel/arrival.js). Enter saves what was entered, so does Tab out of the last cell; Escape cancels. One save is one
// write (and one Undo).
import { useRef, useState } from 'react'
import { parseTime, formatTime } from '@/lib/travel/time'
import { quickAddPatch, dayOffset, arrivesEarlier } from '@/lib/travel/arrival'
import { DatePick } from './cells'
import { ArrivesMenu, EarlierHint } from './Arrival'
import { FS, SMALL_LABEL, LINK_BTN, LOCAL_TIME_HINT, fmtDay } from './shared'

const shortDay = (d) => fmtDay(d).replace(',', '') // "Tue Jan 5"
// a time is judged for the hint only once it reads as finished, not while "1" of "11:05" is being typed
const finished = (text) => { const s = String(text || '').trim(); if (!/(:\d{2}|\d{3,4}|[ap]\.?m?\.?)$/i.test(s)) return ''; const t = parseTime(s); return t.ok ? t.value : '' }

const Cell = ({ label, width, children }) => <div style={{ width, minWidth: 0 }}><div style={SMALL_LABEL}>{label}</div><div style={{ minHeight: 24, display: 'flex', alignItems: 'center', fontSize: FS.body }}>{children}</div></div>

//   segment  the saved segment
//   anchor   the date an empty date picker opens on
//   onSave   async (values) -> true when saved
export default function SegmentTimes({ action, number, segment, anchor, onSave }) {
  const [open, setOpen] = useState(false)
  const [values, setValues] = useState({})
  const [offset, setOffset] = useState(null) // the "Arrives" choice; null until it is touched
  const [error, setError] = useState('')
  const [saving, setSaving] = useState(false)
  const cells = useRef(null)
  const tabbing = useRef(false) // a forward Tab is being pressed (focus moves between key down and key up)
  const busy = useRef(false)

  const close = () => { setOpen(false); setValues({}); setOffset(null); setError('') }
  const set = (key, v) => { setValues(prev => ({ ...prev, [key]: v })); setError('') }
  const save = async () => {
    if (busy.current) return
    const input = { depart_date: values.depart_date || '', offset }
    for (const key of ['depart_time', 'arrive_time']) {
      const t = parseTime(values[key])
      if (!t.ok) { setError('Check the time: use a format like 2:30 PM or 1430.'); return }
      input[key] = t.value
    }
    const patch = quickAddPatch(segment, input)
    if (!Object.keys(patch).length) { close(); return }
    busy.current = true; setSaving(true); setError('')
    const ok = await onSave(patch)
    busy.current = false; setSaving(false)
    if (ok) close()
  }

  if (!open) {
    return <button type="button" data-add-times="" aria-label={`${action} For Segment ${number}`} onClick={() => setOpen(true)} style={{ ...LINK_BTN, marginLeft: 102, marginBottom: 2 }}>{action}</button>
  }

  const departDate = segment.depart_date || values.depart_date || ''
  const shownOffset = offset ?? dayOffset(departDate, segment.arrive_date) ?? 0
  const earlier = arrivesEarlier(segment.depart_time || finished(values.depart_time), segment.arrive_time || finished(values.arrive_time), shownOffset)
  const showArrival = !segment.arrive_time || !segment.arrive_date || earlier || offset !== null
  const timeInput = (key, label, first) => (
    <input className="plain-cell" aria-label={`${label} For Segment ${number}`} autoFocus={first} readOnly={saving} placeholder="2:30 PM" value={values[key] || ''} onChange={e => set(key, e.target.value)} style={{ borderBottomColor: 'var(--border-stronger)' }} />
  )
  // only what happens in the cells themselves counts: the calendar is drawn elsewhere on the page
  const inCells = (e) => e.currentTarget.contains(e.target)

  return (
    <div data-times-editor="" style={{ marginLeft: 102, padding: '2px 0 6px' }}>
      <div ref={cells} style={{ display: 'flex', flexWrap: 'wrap', gap: 14, alignItems: 'flex-start' }}
        onKeyUp={() => { tabbing.current = false }} // a Tab that stayed inside the cells is over: a later click away must not save
        onKeyDown={e => {
          if (!inCells(e)) return
          tabbing.current = e.key === 'Tab' && !e.shiftKey
          if (e.key === 'Enter' && e.target.tagName !== 'BUTTON') { e.preventDefault(); save() }
          else if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); close() }
        }}
        onBlur={e => { if (inCells(e) && tabbing.current && !e.currentTarget.contains(e.relatedTarget)) { tabbing.current = false; save() } }}>
        {segment.depart_date
          ? <Cell label="Date" width={96}><span data-flight-date="">{shortDay(segment.depart_date)}</span></Cell>
          : <Cell label="Depart Date" width={110}><DatePick ariaLabel={`Depart Date For Segment ${number}`} value={values.depart_date || ''} onPick={v => set('depart_date', v)} anchor={segment.arrive_date || anchor} today={false} placeholder="Pick Date" text={shortDay} autoFocus style={{ width: '100%', borderBottomColor: 'var(--border-stronger)' }} /></Cell>}
        {!segment.depart_time && <Cell label="Depart Time" width={100}>{timeInput('depart_time', 'Depart Time', !!segment.depart_date)}</Cell>}
        {showArrival && (
          <>
            <Cell label="Arrive Time" width={100}>{segment.arrive_time ? <span>{formatTime(segment.arrive_time)}</span> : timeInput('arrive_time', 'Arrive Time', !!segment.depart_date && !!segment.depart_time)}</Cell>
            <Cell label="Arrives" width={104}><ArrivesMenu ariaLabel={`Arrives For Segment ${number}`} className="plain-cell" value={shownOffset} disabled={!departDate || saving} autoFocus={!!segment.depart_date && !!segment.depart_time && !!segment.arrive_time} onChange={v => { setOffset(v); setError('') }} style={{ borderBottomColor: 'var(--border-stronger)' }} /></Cell>
          </>
        )}
        {earlier && departDate && <div style={{ flexBasis: '100%', marginTop: -10 }}><EarlierHint onAddDay={() => setOffset(1)} /></div>}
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
