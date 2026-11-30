'use client'

// "What We Found" for one document: everything read from it, editable before saving.
import { quickToast } from '@/lib/quickToast'
import { TRIP_STATUS_MENU, statusLabel, modeLabel, airfareActual, tripDate } from '@/lib/travel/trips'
import { tripFlags, attachFlags, existingTrip, hasData, stamp, approved } from '@/lib/travel/importing/plan'
import { parseTime, formatTime } from '@/lib/travel/time'
import { dayOffset, offsetMark } from '@/lib/travel/arrival'
import { TableShell, BodyRow } from './DataTable'
import { PickText, DatePick } from './cells'
import { FS, LINE, SMALL_LABEL, CARD, CARD_PAD, BLOCK_GAP, STATUS_TONE, Pill, Chip, Check, InlineInput, InlineMoney, money, fmtDay, personName } from './shared'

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

// every field is a label over a value line of one height, so labels and values line up across a row
const field = (label, children) => <div style={{ minWidth: 0 }}><div style={{ ...SMALL_LABEL, marginBottom: 2 }}>{label}</div><div style={{ fontSize: FS.body, minHeight: 28, display: 'flex', alignItems: 'center' }}>{children}</div></div>
const ROW = { display: 'flex', alignItems: 'flex-end', gap: 18, flexWrap: 'wrap', marginBottom: 8 }

// Something that is already there would be lost: nothing is overwritten until the user says so
const Overwrite = ({ question, agreed, onReplace, onCancel }) => (
  <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap', marginBottom: 8, fontSize: FS.body }}>
    <b>{question}</b>
    <Pill tone="red" selected={agreed} onClick={() => onReplace(!agreed)}>Replace Existing</Pill>
    <Pill onClick={onCancel}>Cancel</Pill>
  </div>
)
const Flags = ({ flags }) => (flags.length ? (
  <ul data-import-flags="" style={{ margin: '8px 0 0', paddingLeft: 18, fontSize: FS.small }}>
    {flags.map(f => <li key={f.text} style={{ color: f.blocking ? 'var(--color-danger)' : 'var(--text-secondary)', fontWeight: f.blocking ? 600 : 400 }}>{f.text}</li>)}
  </ul>
) : null)

//   doc: a read document; cross: what other documents say about it; context { event, existing }; onChange(plan => plan)
export default function ImportReview({ doc, cross, context, staff, eventIds, onChange }) {
  const { plan } = doc
  const nameOf = (id) => personName(staff.find(s => s.id === id))
  const setItem = (key, patch) => onChange(p => ({ ...p, items: p.items.map(i => (i.key === key ? { ...i, ...patch } : i)) }))
  const setTrip = (itemKey, tripKey, patch) => onChange(p => ({ ...p, items: p.items.map(i => (i.key !== itemKey ? i : { ...i, trips: i.trips.map(t => (t.key === tripKey ? { ...t, ...patch } : t)) })) }))
  const setAttach = (key, patch) => onChange(p => ({ ...p, items: p.items.map(i => (i.key !== key ? i : { ...i, attach: { ...i.attach, ...patch } })) }))
  const setSegment = (item, trip, index, name, value) => setTrip(item.key, trip.key, { segments: trip.segments.map((s, i) => (i === index ? { ...s, [name]: value || null } : s)) })

  // ── pieces ──────────────────────────────────────────────────────────────
  const timeCell = (item, trip, index, field, value) => (
    <InlineInput ariaLabel={field.replace('_', ' ')} value={value ? formatTime(value) : ''} placeholder="—"
      onSave={(v) => { const t = parseTime(v); if (!t.ok) { quickToast('Check the time: use a format like 2:30 PM or 1430.'); return } setSegment(item, trip, index, field, t.value) }} />
  )
  const segmentCols = (item, trip) => {
    const input = (field, label) => (x) => <InlineInput ariaLabel={label} value={x.s[field]} onSave={(v) => setSegment(item, trip, x.i, field, field.endsWith('airport') ? v.toUpperCase().slice(0, 3) : v)} />
    const eventDate = trip.direction === 'in' ? context.event?.load_in_date : context.event?.load_out_date
    const date = (field, label) => (x) => <DatePick ariaLabel={label} value={x.s[field]} anchor={x.s.depart_date || x.s.arrive_date || eventDate} today={false} onPick={(v) => setSegment(item, trip, x.i, field, v)} />
    return [
      { key: 'airline', label: 'Airline', flex: true, min: 110, render: input('airline', 'Airline') },
      { key: 'flight', label: 'Flight', width: 74, render: input('flight_number', 'Flight Number') },
      { key: 'from', label: 'From', width: 62, render: input('from_airport', 'From') },
      { key: 'to', label: 'To', width: 62, render: input('to_airport', 'To') },
      { key: 'dd', label: 'Depart Date', width: 112, render: date('depart_date', 'Depart Date') },
      { key: 'dt', label: 'Depart Time', width: 90, render: (x) => timeCell(item, trip, x.i, 'depart_time', x.s.depart_time) },
      { key: 'ad', label: 'Arrive Date', width: 112, render: date('arrive_date', 'Arrive Date') },
      { key: 'at', label: 'Arrive Time', width: 104, render: (x) => { const mark = x.s.arrive_time ? offsetMark(dayOffset(x.s.depart_date, x.s.arrive_date)) : ''; return <div style={{ display: 'flex', alignItems: 'center', gap: 4 }}>{timeCell(item, trip, x.i, 'arrive_time', x.s.arrive_time)}{mark && <span data-day-offset="">{mark}</span>}</div> } },
    ]
  }

  const travelerOptions = [
    { group: 'On This Event', items: staff.filter(s => eventIds.has(s.id)).map(s => ({ value: s.id, label: personName(s) })) },
    { group: 'Add Someone Not On This Event', items: staff.filter(s => !eventIds.has(s.id)).map(s => ({ value: s.id, label: personName(s) })) },
  ]

  const tripBlock = (item, trip) => {
    const current = existingTrip(context.existing, item.staffId, trip.direction)
    const conflict = hasData(current)
    const flags = tripFlags(item, trip, context).filter(f => !(conflict && f.text.startsWith('This person already has'))) // asked with buttons instead
    const cols = segmentCols(item, trip)
    return (
      <div key={trip.key} data-import-trip="" style={{ borderTop: `1px solid ${LINE}`, paddingTop: 10, marginTop: 10 }}>
        <div style={{ display: 'flex', alignItems: 'flex-end', gap: 18, flexWrap: 'wrap', marginBottom: 8 }}>
          <span style={{ minHeight: 28, display: 'inline-flex', alignItems: 'center' }}><Ticked checked={trip.include} label="Save This Trip" onChange={() => setTrip(item.key, trip.key, { include: !trip.include })} /></span>
          {field('Direction', <PickText ariaLabel="Direction" value={trip.direction} options={DIRECTIONS} width={160} onPick={(v) => setTrip(item.key, trip.key, { direction: v, directionSure: true, replaces: null })} />)}
          {field('Mode', <PickText ariaLabel="Mode" value={trip.mode} options={MODES} width={150} onPick={(v) => setTrip(item.key, trip.key, { mode: v })} />)}
          {field('Status', <PickText ariaLabel="Status" value={trip.status} options={TRIP_STATUS_MENU.map(o => ({ value: o.value, label: o.label }))} width={180} onPick={(v) => setTrip(item.key, trip.key, { status: v })}><Chip tone={STATUS_TONE[trip.status]}>{statusLabel(trip.status)}</Chip></PickText>)}
          <div style={{ width: 150 }}>{field('Confirmation', <InlineInput ariaLabel="Confirmation" value={trip.confirmation} placeholder="Add Number" onSave={(v) => setTrip(item.key, trip.key, { confirmation: v })} />)}</div>
          <div style={{ width: 96 }}>{field('Airfare', <InlineMoney ariaLabel="Airfare" placeholder="—" value={trip.fare} onSave={(v) => setTrip(item.key, trip.key, { fare: v === '' ? null : Number(v) })} />)}</div>
        </div>
        {trip.include && conflict && (
          <Overwrite question={`${nameOf(item.staffId)} already has a ${trip.direction === 'in' ? 'Travel To' : 'Travel From'} trip with details.`} agreed={approved(trip, current)}
            onReplace={(yes) => setTrip(item.key, trip.key, { replaces: yes ? stamp(current) : null })} onCancel={() => setTrip(item.key, trip.key, { include: false, replaces: null })} />
        )}
        <TableShell cols={cols} compact maxHeight={260}>
          {trip.segments.map((s, i) => <BodyRow key={i} cols={cols} row={{ s, i }} hover={false} />)}
        </TableShell>
        <Flags flags={flags} />
      </div>
    )
  }

  // a receipt with no flights: its amount goes on a trip that already exists
  const attachBlock = (item) => {
    const a = item.attach
    const find = (direction) => existingTrip(context.existing, item.staffId, direction)
    const current = a.direction ? find(a.direction) : null
    const paid = airfareActual(current)
    const flags = attachFlags(item, context).filter(f => !f.text.startsWith('That trip already has')) // asked with buttons instead
    const route = current && [current.segments?.[0]?.from_airport, current.segments?.[current.segments.length - 1]?.to_airport].filter(Boolean).join(' → ')
    return (
      <div data-import-attach="" style={{ borderTop: `1px solid ${LINE}`, paddingTop: 10, marginTop: 10 }}>
        <div style={ROW}>
          <span style={{ minHeight: 28, display: 'inline-flex', alignItems: 'center' }}><Ticked checked={a.include} label="Add To An Existing Trip" onChange={() => setAttach(item.key, { include: !a.include })} /></span>
          {field('Direction', <PickText ariaLabel="Receipt Direction" value={a.direction} width={200} placeholder="Choose Direction"
            options={DIRECTIONS.map(d => ({ ...d, disabled: !!item.staffId && !find(d.value), hint: item.staffId && !find(d.value) ? 'No Trip' : '' }))}
            onPick={(v) => setAttach(item.key, { direction: v, replaces: null })} />)}
          <div style={{ width: 96 }}>{field('Airfare', <InlineMoney ariaLabel="Receipt Amount" placeholder="—" value={a.amount} onSave={(v) => setAttach(item.key, { amount: v === '' ? null : Number(v), replaces: null })} />)}</div>
          {current && field('Trip Now', <span>{[route || modeLabel(current.mode), tripDate(current) ? fmtDay(tripDate(current)) : '', `Airfare ${money(paid)}`].filter(Boolean).join(' · ')}</span>)}
        </div>
        {a.include && paid !== null && (
          <Overwrite question={`That trip already has an airfare amount of ${money(paid)}.`} agreed={approved(a, current)}
            onReplace={(yes) => setAttach(item.key, { replaces: yes ? stamp(current) : null })} onCancel={() => setAttach(item.key, { include: false, replaces: null })} />
        )}
        <Flags flags={flags} />
      </div>
    )
  }

  return (
    <>
      <div style={{ ...SMALL_LABEL, marginBottom: 8 }}>What We Found · Check Before Saving</div>
      <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', marginBottom: BLOCK_GAP }}>
        <Found label="Document">{TYPE_LABEL[plan.documentType]}</Found>
        <Found label="Confirmation">{doc.extraction.confirmation || '—'}</Found>
        <Found label="Total Fare">{doc.extraction.total_fare === null ? '—' : doc.extraction.currency && doc.extraction.currency !== 'USD' ? `${doc.extraction.total_fare} ${doc.extraction.currency}` : money(doc.extraction.total_fare)}</Found>
        <Found label="Passengers">{doc.extraction.passengers.length || '—'}</Found>
      </div>
      {[...cross, ...plan.notes, ...doc.problems].map(n => <div key={n} data-import-note="" style={{ fontSize: FS.body, background: 'var(--hold-fill)', border: '1px solid var(--hold-border)', borderRadius: 6, padding: '6px 10px', marginBottom: 6 }}>{n}</div>)}
      {plan.items.filter(i => i.trips.length || i.attach).map(item => (
        <div key={item.key} data-import-passenger="" style={{ ...CARD, padding: CARD_PAD, marginTop: BLOCK_GAP }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: 12, flexWrap: 'wrap' }}>
            <Ticked checked={item.include} label="Save This Passenger" onChange={() => setItem(item.key, { include: !item.include })} />
            <span style={{ fontSize: FS.body }}><span style={muted}>On The Document: </span><b>{item.passengerName || 'No Name Shown'}</b></span>
            <span style={{ fontSize: FS.body, display: 'inline-flex', gap: 6, alignItems: 'center' }}><span style={muted}>Traveler:</span>
              <PickText ariaLabel="Traveler" searchable width={260} value={item.staffId || ''} options={travelerOptions} placeholder="Choose A Traveler" title="Click To Change The Traveler"
                onPick={(v) => setItem(item.key, { staffId: v, matchReason: 'chosen', nameDiffers: false, trips: item.trips.map(t => ({ ...t, replaces: null })), attach: item.attach && { ...item.attach, replaces: null } })}>{item.staffId ? <b>{nameOf(item.staffId)}</b> : null}</PickText>
            </span>
            {item.include && !item.staffId && <Chip tone="red">{item.matchReason === 'ambiguous' ? 'More Than One Match' : 'Passenger Not Found'}</Chip>}
            {item.staffId && !eventIds.has(item.staffId) && <Chip tone="grey">Not On This Event</Chip>}
            {item.include && item.nameDiffers && <Chip tone="yellow">Name Differs From The Document</Chip>}
          </div>
          {item.include && item.trips.map(t => tripBlock(item, t))}
          {item.include && item.attach && attachBlock(item)}
        </div>
      ))}
    </>
  )
}
