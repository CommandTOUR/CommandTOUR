'use client'

// Import Itinerary: paste text or choose a file, the server reads it, you check "What We Found", then it is saved into trips.
// Nothing is written until Save. The whole import is one Undo.
import { useEffect, useMemo, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { quickToast } from '@/lib/quickToast'
import { getSupabase } from '@/lib/supabase'
import { upsertTrip, saveSegments, saveCosts, resolveRework, TRIP_STATUS_MENU, statusLabel } from '@/lib/travel/trips'
import { uploadReceipt, linkReceipt, removeUnusedReceipts } from '@/lib/travel/receipts'
import { buildPlan, tripFlags, planBlockers, planWrites, existingTrip, hasData } from '@/lib/travel/importing/plan'
import { fileType, fileProblem, ACCEPT, MAX_TEXT } from '@/lib/travel/importing/limits'
import { parseTime, formatTime } from '@/lib/travel/time'
import { Z_POPUP } from '@/components/staffing/shared'
import { TableShell, BodyRow } from './DataTable'
import { PickText, DatePick } from './cells'
import { FONT, FS, LINE, SMALL_LABEL, CARD, CARD_PAD, BLOCK_GAP, BTN, BTN_P, BTN_S, STATUS_TONE, Pill, Chip, Check, InlineInput, InlineMoney, money, personName } from './shared'

const muted = { color: 'var(--text-muted-legible)' }
const TYPE_LABEL = { itinerary: 'Itinerary', receipt: 'Receipt', confirmation: 'Confirmation', other: 'Not A Travel Document' }
const DIRECTIONS = [{ value: 'in', label: 'Travel To' }, { value: 'out', label: 'Travel From' }]
const MODES = [{ value: 'flying', label: 'Flying' }, { value: 'rail', label: 'Rail' }, { value: 'other', label: 'Other' }]

// a checkbox with its words beside it
const Ticked = ({ checked, label, onChange }) => (
  <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6, fontSize: FS.body }}><Check checked={checked} label={label} onChange={onChange} />{label}</span>
)

const Found = ({ label, children }) => (
  <div style={{ ...CARD, padding: '7px 10px', minWidth: 130 }}><div style={SMALL_LABEL}>{label}</div><div style={{ fontSize: FS.body, fontWeight: 600 }}>{children}</div></div>
)

export default function ImportModal({ eventId, event, data, preselectedStaffId, undoable, reload, onClose }) {
  const [step, setStep] = useState('input') // input | reading | review
  const [text, setText] = useState('')
  const [file, setFile] = useState(null)
  const [over, setOver] = useState(false)
  const [error, setError] = useState('')
  const [found, setFound] = useState(null) // { extraction, problems }
  const [plan, setPlan] = useState(null)
  const [staff, setStaff] = useState(data.staffList)
  const [saving, setSaving] = useState(false)
  const fileInput = useRef(null)

  const eventIds = useMemo(() => new Set(data.assignments.map(a => a.staff_id).filter(Boolean)), [data.assignments])
  const context = { event, existing: data.trips }
  const blockers = plan ? planBlockers(plan, context) : []
  const nameOf = (id) => personName(staff.find(s => s.id === id))

  const busy = step === 'reading' || saving
  useEffect(() => {
    const onKey = (e) => { if (e.key === 'Escape' && !busy && step !== 'review') onClose() }
    document.addEventListener('keydown', onKey)
    return () => document.removeEventListener('keydown', onKey)
  }, [onClose, busy, step])

  const choose = (f) => {
    if (!f) return
    const problem = fileProblem(f)
    setError(problem || '')
    setFile(problem ? null : f)
    if (!problem) setText('')
  }

  const read = async () => {
    setError('')
    if (!file && !text.trim()) { setError('Paste the text or choose a file first.'); return }
    if (!file && text.length > MAX_TEXT) { setError('That text is too long. Paste just the part with the travel details.'); return }
    setStep('reading')
    try {
      let body, headers
      if (file) { body = new FormData(); body.append('file', file) } else { body = JSON.stringify({ text }); headers = { 'Content-Type': 'application/json' } }
      const res = await fetch('/api/itinerary-import', { method: 'POST', body, headers })
      if (res.redirected) throw new Error('Your session expired. Sign in again.')
      const answer = await res.json().catch(() => null)
      if (!res.ok || !answer?.extraction) throw new Error(answer?.error || 'Import failed. Try again, or enter the trip by hand.')
      // extra name spellings for matching (passport names are how tickets are usually written)
      const full = await getSupabase().from('staff').select('id, first_name, last_name, display_name, passport_given_names, passport_surname, passport_name').order('last_name', { ascending: true })
      const people = full.data || data.staffList
      const airports = new Map((await import('@/lib/airports.json')).default.map(a => [a.iata, a]))
      setStaff(people)
      setPlan(buildPlan(answer.extraction, { event, staff: people, eventIds, airportCity: (code) => airports.get(code) || null, preselectedStaffId }))
      setFound(answer)
      setStep('review')
    } catch (e) {
      setError(e.message || 'Import failed.')
      setStep('input')
    }
  }

  // ── editing the plan ────────────────────────────────────────────────────
  const setItem = (key, patch) => setPlan(p => ({ ...p, items: p.items.map(i => (i.key === key ? { ...i, ...patch } : i)) }))
  const setTrip = (itemKey, tripKey, patch) => setPlan(p => ({ ...p, items: p.items.map(i => (i.key !== itemKey ? i : { ...i, trips: i.trips.map(t => (t.key === tripKey ? { ...t, ...patch } : t)) })) }))
  const setSegment = (item, trip, index, field, value) => setTrip(item.key, trip.key, { segments: trip.segments.map((s, i) => (i === index ? { ...s, [field]: value || null } : s)) })

  const save = async () => {
    const writes = planWrites(plan, context)
    if (!writes.length) return
    setSaving(true)
    setError('')
    let failure = null, touched = false
    try {
      await undoable(`Imported ${writes.length} ${writes.length === 1 ? 'trip' : 'trips'}`, [eventId], async () => {
        const sb = getSupabase()
        let stored = null, linked = 0
        try {
          stored = file ? await uploadReceipt(sb, eventId, file, fileType(file)) : null // first, so nothing is written if the file cannot be stored
          for (const w of writes) {
            const trip = await upsertTrip(sb, eventId, w.staffId, w.direction, w.fields)
            touched = true
            await saveSegments(sb, trip.id, w.segments)
            if (w.costs) await saveCosts(sb, trip.id, w.costs)
            if (w.resolveRework) await resolveRework(sb, trip.id)
            if (stored) { await linkReceipt(sb, trip.id, stored); linked++ }
          }
        } catch (e) { // caught here so that whatever was written can still be undone
          failure = e
          if (stored && !linked) await removeUnusedReceipts(sb, [stored.path]).catch(() => {})
        }
      })
    } catch (e) { failure = e }
    setSaving(false)
    reload()
    if (failure) {
      console.error(failure.message)
      const why = /bucket not found|trip_files/i.test(failure.message) ? 'Receipt storage is not set up yet (its SQL has not been run).' : failure.message
      setError(touched ? `Not everything was saved: ${why} Use Undo to take back what was.` : `Nothing was saved: ${why}`)
      return
    }
    onClose()
  }

  // ── review pieces ───────────────────────────────────────────────────────
  const timeCell = (item, trip, index, field, value) => (
    <InlineInput ariaLabel={field.replace('_', ' ')} value={value ? formatTime(value) : ''} placeholder="—"
      onSave={(v) => { const t = parseTime(v); if (!t.ok) { quickToast('Check the time: use a format like 2:30 PM or 1430.'); return } setSegment(item, trip, index, field, t.value) }} />
  )
  const segmentCols = (item, trip) => {
    const input = (field, label) => (x) => <InlineInput ariaLabel={label} value={x.s[field]} onSave={(v) => setSegment(item, trip, x.i, field, field.endsWith('airport') ? v.toUpperCase().slice(0, 3) : v)} />
    const date = (field, label) => (x) => <DatePick ariaLabel={label} value={x.s[field]} onPick={(v) => setSegment(item, trip, x.i, field, v)} />
    return [
      { key: 'airline', label: 'Airline', flex: true, min: 110, render: input('airline', 'Airline') },
      { key: 'flight', label: 'Flight', width: 74, render: input('flight_number', 'Flight Number') },
      { key: 'from', label: 'From', width: 62, render: input('from_airport', 'From') },
      { key: 'to', label: 'To', width: 62, render: input('to_airport', 'To') },
      { key: 'dd', label: 'Depart Date', width: 112, render: date('depart_date', 'Depart Date') },
      { key: 'dt', label: 'Depart Time', width: 90, render: (x) => timeCell(item, trip, x.i, 'depart_time', x.s.depart_time) },
      { key: 'ad', label: 'Arrive Date', width: 112, render: date('arrive_date', 'Arrive Date') },
      { key: 'at', label: 'Arrive Time', width: 90, render: (x) => timeCell(item, trip, x.i, 'arrive_time', x.s.arrive_time) },
    ]
  }

  const travelerOptions = [
    { group: 'On This Event', items: staff.filter(s => eventIds.has(s.id)).map(s => ({ value: s.id, label: personName(s) })) },
    { group: 'Add Someone Not On This Event', items: staff.filter(s => !eventIds.has(s.id)).map(s => ({ value: s.id, label: personName(s) })) },
  ]

  const tripBlock = (item, trip) => {
    const current = existingTrip(data.trips, item.staffId, trip.direction)
    const conflict = hasData(current)
    const flags = tripFlags(item, trip, context).filter(f => !(conflict && f.text.startsWith('This person already has'))) // asked with buttons instead
    const cols = segmentCols(item, trip)
    // every field is a label over a value line of one height, so labels and values line up across the row
    const field = (label, children) => <div style={{ minWidth: 0 }}><div style={{ ...SMALL_LABEL, marginBottom: 2 }}>{label}</div><div style={{ fontSize: FS.body, minHeight: 28, display: 'flex', alignItems: 'center' }}>{children}</div></div>
    return (
      <div key={trip.key} data-import-trip="" style={{ borderTop: `1px solid ${LINE}`, paddingTop: 10, marginTop: 10 }}>
        <div style={{ display: 'flex', alignItems: 'flex-end', gap: 18, flexWrap: 'wrap', marginBottom: 8 }}>
          <span style={{ minHeight: 28, display: 'inline-flex', alignItems: 'center' }}><Ticked checked={trip.include} label="Save This Trip" onChange={() => setTrip(item.key, trip.key, { include: !trip.include })} /></span>
          {field('Direction', <PickText ariaLabel="Direction" value={trip.direction} options={DIRECTIONS} width={160} onPick={(v) => setTrip(item.key, trip.key, { direction: v, directionSure: true, decision: null })} />)}
          {field('Mode', <PickText ariaLabel="Mode" value={trip.mode} options={MODES} width={150} onPick={(v) => setTrip(item.key, trip.key, { mode: v })} />)}
          {field('Status', <PickText ariaLabel="Status" value={trip.status} options={TRIP_STATUS_MENU.map(o => ({ value: o.value, label: o.label }))} width={180} onPick={(v) => setTrip(item.key, trip.key, { status: v })}><Chip tone={STATUS_TONE[trip.status]}>{statusLabel(trip.status)}</Chip></PickText>)}
          <div style={{ width: 150 }}>{field('Confirmation', <InlineInput ariaLabel="Confirmation" value={trip.confirmation} placeholder="Add Number" onSave={(v) => setTrip(item.key, trip.key, { confirmation: v })} />)}</div>
          <div style={{ width: 96 }}>{field('Airfare', <InlineMoney ariaLabel="Airfare" placeholder="—" value={trip.fare} onSave={(v) => setTrip(item.key, trip.key, { fare: v === '' ? null : Number(v) })} />)}</div>
        </div>
        {trip.include && conflict && (
          <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap', marginBottom: 8, fontSize: FS.body }}>
            <b>{nameOf(item.staffId)} already has a {trip.direction === 'in' ? 'Travel To' : 'Travel From'} trip with details.</b>
            <Pill tone="red" selected={trip.decision === 'replace'} onClick={() => setTrip(item.key, trip.key, { decision: trip.decision === 'replace' ? null : 'replace' })}>Replace Existing</Pill>
            <Pill onClick={() => setTrip(item.key, trip.key, { include: false, decision: null })}>Cancel</Pill>
          </div>
        )}
        <TableShell cols={cols} compact maxHeight={260}>
          {trip.segments.map((s, i) => <BodyRow key={i} cols={cols} row={{ s, i }} hover={false} />)}
        </TableShell>
        {flags.length > 0 && (
          <ul data-import-flags="" style={{ margin: '8px 0 0', paddingLeft: 18, fontSize: FS.small }}>
            {flags.map(f => <li key={f.text} style={{ color: f.blocking ? 'var(--color-danger)' : 'var(--text-secondary)', fontWeight: f.blocking ? 600 : 400 }}>{f.text}</li>)}
          </ul>
        )}
      </div>
    )
  }

  if (typeof document === 'undefined') return null
  return createPortal(
    <div className="travel-modal" style={{ position: 'fixed', inset: 0, zIndex: Z_POPUP, display: 'flex', alignItems: 'flex-start', justifyContent: 'center', background: 'rgba(20,33,58,0.45)', padding: '36px 20px', overflowY: 'auto', fontFamily: FONT }}>
      <div role="dialog" aria-modal="true" aria-label="Import Itinerary" style={{ background: 'var(--surface-card)', border: `1px solid ${LINE}`, borderRadius: 10, width: 960, maxWidth: '100%', boxShadow: '0 20px 60px rgba(20,33,58,0.3)', color: 'var(--text-primary)' }}>
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', padding: '14px 20px', borderBottom: `1px solid ${LINE}` }}>
          <div style={{ fontSize: FS.title, fontWeight: 700 }}>Import Itinerary Or Receipt{preselectedStaffId ? ` · ${nameOf(preselectedStaffId)}` : ''}</div>
          <button type="button" onClick={onClose} disabled={saving} style={BTN_S}>Close</button>
        </div>

        <div style={{ padding: '16px 20px' }}>
          {step !== 'review' && (
            <>
              <div
                onDragOver={(e) => { e.preventDefault(); setOver(true) }} onDragLeave={() => setOver(false)}
                onDrop={(e) => { e.preventDefault(); setOver(false); if (e.dataTransfer.files.length > 1) { setError('Drop one document at a time.'); return } choose(e.dataTransfer.files[0]) }}
                style={{ border: '2px dashed color-mix(in srgb, var(--color-info) 45%, transparent)', background: `color-mix(in srgb, var(--color-info) ${over ? 18 : 8}%, transparent)`, borderRadius: 10, padding: 22, textAlign: 'center', fontSize: FS.body, fontWeight: 600 }}>
                {file ? (
                  <>{file.name} · {(file.size / 1024).toFixed(0)} KB <button type="button" onClick={() => { setFile(null); if (fileInput.current) fileInput.current.value = '' }} style={{ ...BTN_S, marginLeft: 10 }}>Remove File</button></>
                ) : (
                  <>Drop A PDF, PNG, JPG Or TXT File Here · or <button type="button" onClick={() => fileInput.current?.click()} style={{ ...BTN_S, marginLeft: 6 }}>Choose File</button></>
                )}
                <input ref={fileInput} type="file" accept={ACCEPT} hidden onChange={(e) => choose(e.target.files[0])} />
                <div style={{ ...muted, fontWeight: 400, fontSize: FS.small, marginTop: 6 }}>One document at a time, up to 4 MB.</div>
              </div>
              <div style={{ ...SMALL_LABEL, margin: '14px 0 6px' }}>Or Paste The Text</div>
              <textarea value={text} disabled={!!file || step === 'reading'} onChange={(e) => setText(e.target.value)} placeholder={file ? 'Remove the file to paste text instead.' : 'Paste a confirmation email or itinerary here.'}
                style={{ width: '100%', boxSizing: 'border-box', minHeight: 150, resize: 'vertical', fontFamily: 'inherit', fontSize: FS.body, border: `1px solid ${LINE}`, borderRadius: 6, padding: '9px 12px', background: 'var(--surface-card)', color: 'var(--text-primary)', outline: 'none' }} />
              <div style={{ ...muted, fontSize: FS.small, marginTop: 6 }}>The document is sent to Anthropic&apos;s AI service to be read. Nothing is saved until you press Save Trips.</div>
            </>
          )}

          {step === 'review' && plan && (
            <>
              <div style={{ ...SMALL_LABEL, marginBottom: 8 }}>What We Found · Check Before Saving</div>
              <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', marginBottom: BLOCK_GAP }}>
                <Found label="Document">{TYPE_LABEL[plan.documentType]}</Found>
                <Found label="Confirmation">{found.extraction.confirmation || '—'}</Found>
                <Found label="Total Fare">{found.extraction.total_fare === null ? '—' : found.extraction.currency && found.extraction.currency !== 'USD' ? `${found.extraction.total_fare} ${found.extraction.currency}` : money(found.extraction.total_fare)}</Found>
                <Found label="Passengers">{found.extraction.passengers.length || '—'}</Found>
              </div>
              {[...plan.notes, ...found.problems].map(n => <div key={n} data-import-note="" style={{ fontSize: FS.body, background: 'var(--hold-fill)', border: '1px solid var(--hold-border)', borderRadius: 6, padding: '6px 10px', marginBottom: 6 }}>{n}</div>)}
              {plan.items.filter(i => i.trips.length).map(item => (
                <div key={item.key} data-import-passenger="" style={{ ...CARD, padding: CARD_PAD, marginTop: BLOCK_GAP }}>
                  <div style={{ display: 'flex', alignItems: 'center', gap: 12, flexWrap: 'wrap' }}>
                    <Ticked checked={item.include} label="Save This Passenger" onChange={() => setItem(item.key, { include: !item.include })} />
                    <span style={{ fontSize: FS.body }}><span style={muted}>On The Document: </span><b>{item.passengerName || 'No Name Shown'}</b></span>
                    <span style={{ fontSize: FS.body, display: 'inline-flex', gap: 6, alignItems: 'center' }}><span style={muted}>Traveler:</span>
                      <PickText ariaLabel="Traveler" searchable width={260} value={item.staffId || ''} options={travelerOptions} placeholder="Choose A Traveler" title="Click To Change The Traveler"
                        onPick={(v) => setItem(item.key, { staffId: v, matchReason: 'chosen', trips: item.trips.map(t => ({ ...t, decision: null })) })}>{item.staffId ? <b>{nameOf(item.staffId)}</b> : null}</PickText>
                    </span>
                    {item.include && !item.staffId && <Chip tone="red">{item.matchReason === 'ambiguous' ? 'More Than One Match' : 'Passenger Not Found'}</Chip>}
                    {item.staffId && !eventIds.has(item.staffId) && <Chip tone="grey">Not On This Event</Chip>}
                    {item.staffId && item.matchReason === 'chosen' && preselectedStaffId === item.staffId && item.passengerName && <Chip tone="yellow">Name Differs From The Document</Chip>}
                  </div>
                  {item.include && item.trips.map(t => tripBlock(item, t))}
                </div>
              ))}
            </>
          )}

          {error && <div role="alert" style={{ fontSize: FS.body, color: 'var(--color-danger)', marginTop: 10 }}>{error}</div>}
        </div>

        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 12, padding: '14px 20px', borderTop: `1px solid ${LINE}`, background: 'var(--surface-raised, rgba(0,0,0,0.03))', borderRadius: '0 0 10px 10px', flexWrap: 'wrap' }}>
          <span style={{ fontSize: FS.small, ...muted, flex: 1, minWidth: 200 }}>
            {step === 'review'
              ? (blockers[0] || (file ? 'The original file is stored privately and linked to each trip saved.' : 'Pasted text has no file, so no receipt is stored.'))
              : 'Files are stored only when you save.'}
          </span>
          <div style={{ display: 'flex', gap: 8 }}>
            {step === 'review'
              ? <button type="button" disabled={saving} onClick={() => { setStep('input'); setPlan(null); setError('') }} style={BTN}>Start Over</button>
              : <button type="button" onClick={onClose} style={BTN}>Cancel</button>}
            {step === 'review'
              ? <button type="button" onClick={save} disabled={saving || blockers.length > 0} style={{ ...BTN_P, opacity: saving || blockers.length ? 0.6 : 1, cursor: saving || blockers.length ? 'default' : 'pointer' }}>{saving ? 'Saving…' : 'Save Trips'}</button>
              : <button type="button" onClick={read} disabled={step === 'reading'} style={{ ...BTN_P, opacity: step === 'reading' ? 0.6 : 1 }}>{step === 'reading' ? 'Reading…' : 'Read Document'}</button>}
          </div>
        </div>
      </div>
    </div>,
    document.body
  )
}
