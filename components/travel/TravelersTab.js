'use client'

// The Travelers tab, built from the approved mockup: one row per person, Inbound and Outbound side by side, grouped by department,
// a row opens to the full schedule and costs. Colors and type come from the app's tokens.
import { useMemo, useRef, useState, useEffect } from 'react'
import { quickToast } from '@/lib/quickToast'
import { getSupabase } from '@/lib/supabase'
import { TRIP_STATUS_MENU, TRIP_MODES, statusLabel, modeLabel, isEntered, tripDate, tripTime, tripAirport, showsSegments, showsConfirmation, COST_CATEGORIES,
  tripDayOffset, upsertTrip, saveSegments, fillSegmentTimes, saveCosts, setTripStatus, setTripMode, updateTripDates, planStatusChange, deleteTrip, resolveRework, copyToReturnTrip } from '@/lib/travel/trips'
import { setTravelerFlag } from '@/lib/travel/travelers'
import { runRoomOps } from '@/lib/travel/hotelData'
import { planUncheckRoom } from '@/lib/travel/rooming'
import { formatTime, parseTime } from '@/lib/travel/time'
import { describeTrip } from '@/lib/travelRework'
import { missingInfo } from '@/lib/travel/missing'
import { dayOffset, offsetMark, withOffset } from '@/lib/travel/arrival'
import MissingWarning from './MissingWarning'
import SegmentTimes from './SegmentTimes'
import TripModal from './TripModal'
import ReceiptLinks from './ReceiptLinks'
import { TableShell, BodyRow, GroupRow, ExpandRow, EmptyRow } from './DataTable'
import { Chevron, Caret, ModeIcon, ModeIcons, PickText, PickMenu, DatePick } from './cells'
import { FS, LINE, SMALL_LABEL, BTN_S, Chip, Pill, STATUS_TONE, CHIP_TONES, InlineInput, fmtDay, personName, money, Check, Empty, CARD_PAD, BLOCK_GAP, LINK_BTN } from './shared'

const DIRS = [{ key: 'both', label: 'Both' }, { key: 'in', label: 'Travel To' }, { key: 'out', label: 'Travel From' }]
const RANK = { hold: 0, good_to_book: 1, needs_approval: 2, booked: 3 }
const flyerRank = (t) => (t && !showsSegments(t.mode) ? 1 : 0)
const link = { color: 'var(--text-muted-legible)' }
const catLabel = (v) => COST_CATEGORIES.find(c => c.value === v)?.label || v

// one pill for a person: the least advanced of their live trips (Cancelled only when every trip is cancelled)
function personStatus(list) {
  if (!list.length) return 'hold'
  const live = list.filter(t => t.status !== 'cancelled')
  if (!live.length) return 'cancelled'
  return live.reduce((m, t) => (RANK[t.status] < RANK[m] ? t.status : m), 'booked')
}

// The status pill on every row: a button with a caret that opens the status menu (the current one is checked).
function StatusMenu({ canEdit, onChange, status, hasTrips = true, person = true }) {
  const [open, setOpen] = useState(false)
  const ref = useRef(null)
  const interactive = canEdit && person
  const options = TRIP_STATUS_MENU.map(o => ({ value: o.value, label: o.label, icon: <span aria-hidden="true" style={{ width: 10, height: 10, borderRadius: '50%', flexShrink: 0, border: CHIP_TONES[STATUS_TONE[o.value]].border, background: o.value === 'hold' ? 'var(--hold-solid)' : CHIP_TONES[STATUS_TONE[o.value]].color }} />, disabled: o.value === 'cancelled' && !hasTrips, hint: o.value === 'cancelled' && !hasTrips ? 'No Trip Yet' : '' }))
  return (
    <>
      <Chip tone={STATUS_TONE[status]} anchorRef={ref} disabled={!interactive} title={interactive ? 'Click To Change Status' : !person ? 'Assign Someone On The Staffing Grid First' : undefined}
        onClick={interactive ? (e) => { e.stopPropagation(); setOpen(o => !o) } : undefined}>{statusLabel(status)}<Caret /></Chip>
      <PickMenu anchorRef={ref} open={open} onClose={() => setOpen(false)} options={options} value={status} onPick={(v) => { if (v !== status || !hasTrips) onChange(v) }} width={200} />
    </>
  )
}

// Two rows. Flying or rail: "Delta 1234 · 2:30 PM" over the mode icon and the airport code. Other modes: the icon and mode over the date and time.
// Only the parts that exist are shown.
function Leg({ trip }) {
  if (!trip) return <span style={link}>Not Entered</span>
  const date = tripDate(trip) ? fmtDay(tripDate(trip)) : ''
  const time = tripTime(trip) ? withOffset(formatTime(tripTime(trip)), trip.direction === 'in' ? tripDayOffset(trip) : 0) : ''
  const row = { display: 'flex', alignItems: 'center', columnGap: 4, rowGap: 0, minWidth: 0, flexWrap: 'wrap' } // wraps rather than cutting a time or date off
  // times and dates never break in the middle: each stays on one line and the line wraps between them
  const parts = (list) => list.filter(Boolean).map((p, i, all) => <span key={p} style={{ whiteSpace: 'nowrap' }}>{p}{i < all.length - 1 ? ' ·' : ''}</span>)
  if (!showsSegments(trip.mode)) {
    return (
      <div style={{ lineHeight: 1.35 }}>
        <div style={row}><ModeIcon mode={trip.mode} size={14} /><span>{modeLabel(trip.mode)}</span></div>
        {(date || time) && <div style={{ ...row, columnGap: 4, ...link }}>{parts([date, time])}</div>}
      </div>
    )
  }
  const lead = trip.direction === 'in' ? trip.segments[trip.segments.length - 1] : trip.segments[0]
  const carrier = [lead?.airline, lead?.flight_number].filter(Boolean).join(' ')
  const first = [carrier, time].filter(Boolean)
  const port = tripAirport(trip)
  const second = [port, date].filter(Boolean)
  return (
    <div style={{ lineHeight: 1.35 }}>
      {first.length > 0 && <div style={{ ...row, columnGap: 4 }}>{parts(first)}</div>}
      {(second.length > 0 || !first.length) && <div style={{ ...row, columnGap: 4, color: first.length ? 'var(--text-muted-legible)' : 'inherit' }}><ModeIcon mode={trip.mode} size={14} />{second.length ? parts(second) : <span style={link}>Details Not Entered</span>}</div>}
    </div>
  )
}

// A trip in the Inbound or Outbound column: the leg, followed by the warning triangle when something is missing
function LegCell({ trip }) {
  const missing = missingInfo(trip)
  if (!missing.length) return <Leg trip={trip} />
  return (
    <div style={{ display: 'flex', alignItems: 'flex-start', gap: 8 }}>
      <div style={{ minWidth: 0 }}><Leg trip={trip} /></div>
      <MissingWarning labels={missing.map(m => m.label)} />
    </div>
  )
}

export default function TravelersTab({ eventId, event, data, canEdit, undoable, reload, modalRequest, onModalHandled, onImport }) {
  const { assignments, trips, staffList, travelers, rooms, legs, rentals, suggest, mileageRate, receipts } = data
  const receiptsOf = (tripId) => receipts.filter(r => r.trip_id === tripId)
  const [dir, setDir] = useState('both')
  const [filter, setFilter] = useState(null)
  const [search, setSearch] = useState('')
  const [expanded, setExpanded] = useState({})
  const [modal, setModal] = useState(null) // { trip, preset }
  const [saving, setSaving] = useState(false)

  useEffect(() => { if (modalRequest) { setModal({ trip: null, preset: null }); onModalHandled?.() } }, [modalRequest, onModalHandled])

  const people = useMemo(() => assignments.filter(a => a.staff_id), [assignments])
  const tbdRoles = useMemo(() => assignments.filter(a => !a.staff_id && a.position.title), [assignments])
  const flagsByStaff = useMemo(() => Object.fromEntries(travelers.map(t => [t.staff_id, t])), [travelers])
  const rentalIds = useMemo(() => new Set([...rentals.map(r => r.staff_id), ...legs.filter(l => l.rental_car_id).map(l => l.staff_id)].filter(Boolean)), [rentals, legs])

  const nameOf = (staffId) => personName(staffList.find(s => s.id === staffId) || people.find(p => p.staff_id === staffId)?.staff)
  const entered = useMemo(() => trips.filter(t => isEntered(t) && !t.needs_rework), [trips])
  const rework = useMemo(() => trips.filter(t => t.needs_rework), [trips])
  const assignedIds = useMemo(() => new Set(people.map(p => p.staff_id)), [people])

  const persons = useMemo(() => {
    const mk = (base) => {
      const inT = entered.find(t => t.staff_id === base.staff_id && t.direction === 'in') || null
      const outT = entered.find(t => t.staff_id === base.staff_id && t.direction === 'out') || null
      const list = [inT, outT].filter(Boolean)
      return { ...base, inT, outT, list, status: personStatus(list) }
    }
    const assigned = people.map(p => mk({ key: p.id, staff_id: p.staff_id, staff: p.staff, role: p.position?.title || '—', dept: p.position?.department || 'Other', deptOrder: p.position?.deptSortOrder ?? 999, posOrder: p.position?.sortOrder ?? 999 }))
    const others = [...new Set(entered.filter(t => !assignedIds.has(t.staff_id)).map(t => t.staff_id))]
      .map(id => mk({ key: `o-${id}`, staff_id: id, staff: entered.find(t => t.staff_id === id)?.staff, role: '—', dept: 'Other Travelers', deptOrder: 10000, posOrder: 0 }))
    const open = tbdRoles.map(r => ({ key: `tbd-${r.id}`, staff_id: null, staff: null, role: r.position.title, dept: r.position.department, deptOrder: r.position.deptSortOrder, posOrder: r.position.sortOrder, inT: null, outT: null, list: [], status: 'hold', tbd: true }))
    return [...assigned, ...others, ...open]
  }, [people, entered, assignedIds, tbdRoles])

  const filters = useMemo(() => {
    const base = [{ key: 'hold', label: 'Hold' }, { key: 'good_to_book', label: 'Good To Book' }, { key: 'needs_approval', label: 'Needs Approval' }, { key: 'booked', label: 'Booked' }]
    if (persons.some(p => !p.tbd && p.status === 'cancelled')) base.push({ key: 'cancelled', label: 'Cancelled' })
    return base
  }, [persons])
  const counts = useMemo(() => Object.fromEntries(filters.map(f => [f.key, persons.filter(p => !p.tbd && p.status === f.key).length])), [persons, filters])
  // incomplete = a trip in a column that is showing has something missing, so every row the filter keeps has a warning in view
  const incomplete = useMemo(() => new Set(persons.filter(p => !p.tbd && [dir !== 'out' && p.inT, dir !== 'in' && p.outT].some(t => t && missingInfo(t).length)).map(p => p.key)), [persons, dir])

  const groups = useMemo(() => {
    const q = search.trim().toLowerCase()
    const visible = persons.filter(p => (!filter || (filter === 'missing' ? incomplete.has(p.key) : !p.tbd && p.status === filter)) && (!q || [p.role, p.tbd ? 'tbd' : personName(p.staff), ...p.list.flatMap(t => [t.confirmation, ...t.segments.map(s => `${s.airline || ''} ${s.flight_number || ''}`)])].filter(Boolean).join(' ').toLowerCase().includes(q)))
    const by = {}
    for (const p of visible) (by[p.dept] ||= { dept: p.dept, order: p.deptOrder, rows: [] }).rows.push(p)
    const lead = (p) => p.inT || p.outT
    for (const g of Object.values(by)) g.rows.sort((a, b) => {
      const ka = lead(a), kb = lead(b)
      if (!!ka !== !!kb) return ka ? -1 : 1 // people with travel first
      if (!ka) return a.posOrder - b.posOrder
      return (tripDate(ka) || '9999').localeCompare(tripDate(kb) || '9999') || flyerRank(ka) - flyerRank(kb) || (tripTime(ka) || '99').localeCompare(tripTime(kb) || '99') || a.posOrder - b.posOrder
    })
    return Object.values(by).sort((a, b) => a.order - b.order)
  }, [persons, filter, search, incomplete])

  const run = async (message, fn) => {
    let ok = true
    try { await undoable(message, [eventId], fn) } catch (e) { ok = false; console.error(e); quickToast(`Could not save: ${e.message}`) }
    await reload()
    return ok
  }
  const setStatuses = (p, status) => {
    const plan = planStatusChange(trips.filter(t => t.staff_id === p.staff_id), status)
    if (!plan.update.length && !plan.create.length) return
    run(`${personName(p.staff)}: ${statusLabel(status)}`, async () => {
      const sb = getSupabase()
      for (const id of plan.update) await setTripStatus(sb, id, status)
      for (const direction of plan.create) await upsertTrip(sb, eventId, p.staff_id, direction, { mode: 'flying', status })
    })
  }
  const removeTrip = (trip) => { if (!confirm(`Delete this trip for ${nameOf(trip.staff_id)}?`)) return; run('Trip deleted', () => deleteTrip(getSupabase(), trip.id)) }
  const copyReturn = async (trip) => {
    let made = null
    await run(`${nameOf(trip.staff_id)}: Return trip created`, async () => { made = await copyToReturnTrip(getSupabase(), trip.id) })
    if (!made) quickToast('That person already has a trip in the other direction.', 'info')
  }
  const save = async (p) => {
    setSaving(true)
    await run(`${nameOf(p.staffId)}: Trip saved`, async () => {
      const sb = getSupabase()
      const t = await upsertTrip(sb, eventId, p.staffId, p.direction, p.fields)
      if (p.segments !== null) await saveSegments(sb, t.id, p.segments) // null: a mode without segments keeps whatever was there
      await saveCosts(sb, t.id, p.costs)
    })
    setSaving(false)
    setModal(null)
  }

  // Room, Per Diem and Rental boxes: checking adds the person to that list; unchecking someone already assigned asks first and never deletes the room or car
  const toggle = (p, field, label) => {
    const on = !flagsByStaff[p.staff_id]?.[field]
    if (!on && field === 'needs_room') {
      const plan = planUncheckRoom(rooms, p.staff_id)
      if (plan.room) {
        // a person in a room always has Room checked: unchecking takes them out of it first
        if (!confirm(`Remove ${personName(p.staff)} From Their Room?`)) return
        return run(`${personName(p.staff)}: Removed From Room`, async () => {
          const sb = getSupabase()
          await runRoomOps(sb, eventId, plan.ops, () => confirm('This room has a confirmation number. Remove the room too? Cancel keeps the empty room.'))
          await setTravelerFlag(sb, eventId, p.staff_id, 'needs_room', false)
        })
      }
    }
    if (!on && field === 'needs_rental' && rentalIds.has(p.staff_id) && !confirm(`${personName(p.staff)} is on a rental car. Uncheck Rental anyway? The car is kept.`)) return
    run(`${personName(p.staff)}: ${label} ${on ? 'Added' : 'Removed'}`, () => setTravelerFlag(getSupabase(), eventId, p.staff_id, field, on))
  }
  const box = (field, label) => (p) => (p.tbd ? null : <Check checked={!!flagsByStaff[p.staff_id]?.[field]} disabled={!canEdit} label={`${label} For ${personName(p.staff)}`} onChange={() => toggle(p, field, label)} />)

  const showIn = dir !== 'out', showOut = dir !== 'in'
  const both = showIn && showOut
  const cols = [
    { key: 'role', label: 'Role', width: 138, wide: 175, xwide: 190, wrap: true, render: p => p.role },
    { key: 'name', label: 'Name', width: 180, wide: 200, xwide: 220, wrap: true, render: p => (p.tbd ? <span style={{ ...link, fontStyle: 'italic', fontWeight: 600 }}>TBD</span> : <b>{personName(p.staff)}</b>) },
    { key: 'mode', label: 'Mode', width: 60, wide: 70, xwide: 80, render: p => <ModeIcons toMode={p.inT?.mode} fromMode={p.outT?.mode} /> },
    { key: 'status', label: 'Status', width: 150, wide: 158, xwide: 168, render: p => <div onClick={e => e.stopPropagation()}><StatusMenu canEdit={canEdit} person={!p.tbd} hasTrips={p.list.length > 0} status={p.status} onChange={(st) => setStatuses(p, st)} /></div> },
    ...(showIn ? [{ key: 'in', label: 'Inbound · Final Arrival', flex: true, min: 150, wrap: true, render: p => <LegCell trip={p.inT} /> }] : []),
    ...(showOut ? [{ key: 'out', label: 'Outbound · First Departure', flex: true, min: 150, wrap: true, render: p => <LegCell trip={p.outT} /> }] : []),
    { key: 'room', label: 'Room', width: 54, wide: 62, xwide: 70, align: 'center', render: box('needs_room', 'Room') },
    { key: 'perdiem', label: 'Per Diem', width: 60, wide: 68, xwide: 80, align: 'center', render: box('per_diem_eligible', 'Per Diem') },
    { key: 'rental', label: 'Rental', width: 64, wide: 72, xwide: 80, align: 'center', render: box('needs_rental', 'Rental') },
    { key: 'chev', label: '', width: 32, wide: 40, xwide: 48, align: 'center', render: p => (p.tbd ? '' : <span style={{ display: 'inline-flex' }}><Chevron open={!!expanded[p.key]} /></span>) },
  ]

  // Expanded row: flat label-and-value lines, two columns (Travel To, Travel From), no boxes
  const textBtn = (danger) => ({ ...LINK_BTN, ...(danger ? { color: 'var(--color-danger)' } : {}) })
  const line = (label, value, key) => (
    <div key={key} style={{ display: 'flex', gap: 10, padding: '2px 0', fontSize: FS.body }}>
      <span style={{ ...link, minWidth: 92, flexShrink: 0 }}>{label}</span><span style={{ minWidth: 0 }}>{value}</span>
    </div>
  )
  const eventDate = (direction) => (direction === 'in' ? event?.load_in_date : event?.load_out_date) || '' // where an empty date picker opens
  const segLine = (s, i, trip) => {
    const carrier = [s.airline, s.flight_number].filter(Boolean).join(' ')
    const from = [s.from_airport, s.depart_time ? formatTime(s.depart_time) : ''].filter(Boolean).join(' ')
    const to = [s.to_airport, s.arrive_time ? withOffset(formatTime(s.arrive_time), dayOffset(s.depart_date, s.arrive_date)) : ''].filter(Boolean).join(' ')
    const route = [from, to].filter(Boolean).join(' → ')
    const date = s.depart_date || s.arrive_date
    const day = date ? fmtDay(date) : ''
    // an arrival on another day shows as "+1" beside its time; with no time yet, the arrive date is written out
    const otherDay = !s.arrive_time && s.arrive_date && date !== s.arrive_date ? ` → ${fmtDay(s.arrive_date)}` : ''
    const incomplete = canEdit && missingInfo(trip).some(m => m.segment === i + 1)
    const action = trip.mode === 'rail' ? 'Add Train Times' : 'Add Flight Times'
    return (
      <div key={s.id || i}>
        <div style={{ display: 'flex', gap: 10, padding: '2px 0', fontSize: FS.body }}>
          <span style={{ ...link, minWidth: 92, flexShrink: 0 }}>{`Segment ${i + 1}`}</span>
          <span>{[carrier || modeLabel(trip.mode), route].filter(Boolean).join(' · ')}{day ? <span style={link}> · {day}{otherDay}</span> : null}</span>
        </div>
        {incomplete && <SegmentTimes action={action} number={i + 1} segment={s} anchor={eventDate(trip.direction)} onSave={(values) => run(`${nameOf(trip.staff_id)}: ${trip.mode === 'rail' ? 'Train' : 'Flight'} Times Added`, () => fillSegmentTimes(getSupabase(), trip.id, s.id, values))} />}
      </div>
    )
  }
  const infoCol = (p, trip, direction) => {
    const heading = direction === 'in' ? 'Travel To' : 'Travel From'
    if (!trip) {
      return (
        <div>
          <div style={{ ...SMALL_LABEL, marginBottom: 6 }}>{heading}</div>
          <div style={{ display: 'flex', alignItems: 'center', gap: 10, fontSize: FS.body }}>
            <span style={link}>No Travel Entered</span>
            {canEdit && p.staff_id && <button type="button" onClick={() => setModal({ trip: null, preset: { staffId: p.staff_id, direction, role: p.role } })} style={textBtn(false)}>+ Add</button>}
          </div>
        </div>
      )
    }
    const driving = !showsConfirmation(trip.mode) // driving or carpool: only mode, miles and notes
    const est = trip.costs.reduce((a, c) => a + (Number(c.estimated) || 0), 0)
    const actuals = trip.costs.filter(c => c.actual !== null && c.actual !== undefined)
    const mileage = trip.costs.filter(c => c.category === 'mileage' && c.miles !== null && c.miles !== undefined)
    const changeMode = (m) => {
      if (m === trip.mode) return
      if (!showsSegments(m) && showsSegments(trip.mode) && trip.segments.length && !confirm(`${nameOf(trip.staff_id)}'s trip has segments. Switching to ${modeLabel(m)} removes them. Continue?`)) return
      run(`${nameOf(trip.staff_id)}: ${modeLabel(m)}`, () => setTripMode(getSupabase(), trip.id, m))
    }
    // modes without segments carry their own depart and arrive date and time, edited right here
    const saveDates = (patch) => run(`${nameOf(trip.staff_id)}: Dates saved`, () => updateTripDates(getSupabase(), trip.id, patch))
    const when = (label, dateKey, timeKey) => line(label, (
      <span style={{ display: 'inline-flex', alignItems: 'center', gap: 10 }}>
        <DatePick ariaLabel={`${label} Date`} disabled={!canEdit} value={trip[dateKey]} placeholder="Add Date" anchor={trip.depart_date || trip.arrive_date || eventDate(trip.direction)} today={false} onPick={(v) => saveDates({ [dateKey]: v })} />
        <span style={{ width: 90 }}>
          <InlineInput ariaLabel={`${label} Time`} disabled={!canEdit} value={trip[timeKey] ? formatTime(trip[timeKey]) : ''} placeholder="Add Time"
            onSave={(text) => { const t = parseTime(text); if (!t.ok) { quickToast('Check the time: use a format like 2:30 PM or 1430.'); reload(); return } saveDates({ [timeKey]: t.value }) }} />
        </span>
        {dateKey === 'arrive_date' && trip.arrive_time && offsetMark(tripDayOffset(trip)) && <span data-day-offset="">{offsetMark(tripDayOffset(trip))}</span>}
      </span>))
    return (
      <div>
        <div style={{ ...SMALL_LABEL, marginBottom: 6 }}>{heading}</div>
        {line('Mode', (
          <PickText ariaLabel="Mode" disabled={!canEdit} value={trip.mode} width={190}
            options={TRIP_MODES.map(m => ({ value: m.value, label: m.label, icon: <ModeIcon mode={m.value} /> }))}
            onPick={changeMode}>
            <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}><ModeIcon mode={trip.mode} />{modeLabel(trip.mode)}</span>
          </PickText>))}
        {!showsSegments(trip.mode) && (<>{when('Depart', 'depart_date', 'depart_time')}{when('Arrive', 'arrive_date', 'arrive_time')}</>)}
        {driving ? (
          <>
            {mileage.length > 0 && line('Miles', mileage.reduce((a, c) => a + Number(c.miles), 0))}
            {line('Notes', trip.notes || <span style={link}>—</span>)}
          </>
        ) : (
          <>
            {line('Confirmation', trip.confirmation || <span style={link}>Not Booked Yet</span>)}
            {showsSegments(trip.mode) && (trip.segments.length === 0 ? line('Segments', <span style={link}>None Entered</span>) : trip.segments.map((s, i) => segLine(s, i, trip)))}
            {trip.notes && line('Notes', trip.notes)}
            {trip.costs.map((c, i) => line(i === 0 ? 'Costs' : '', <span>{catLabel(c.category)}{c.category === 'mileage' && c.miles ? ` · ${c.miles} Miles` : ''}{c.note ? ` · ${c.note}` : ''} · Budget {money(c.estimated)} · Actual {c.actual === null || c.actual === undefined ? '—' : money(c.actual)}</span>, c.id || i))}
            {trip.costs.length > 0 && line('Total', <b>Budget {money(est)} · Actual {actuals.length ? money(actuals.reduce((a, c) => a + Number(c.actual), 0)) : '—'}</b>)}
          </>
        )}
        {receiptsOf(trip.id).length > 0 && line('Document', <ReceiptLinks receipts={receiptsOf(trip.id)} />)}
        {canEdit && (
          <div style={{ display: 'flex', gap: 14, marginTop: 6 }}>
            <button type="button" onClick={() => setModal({ trip })} style={textBtn(false)}>Edit</button>
            {!driving && !(direction === 'in' ? p.outT : p.inT) && <button type="button" onClick={() => copyReturn(trip)} style={textBtn(false)}>Copy To Return Trip</button>}
            <button type="button" onClick={() => removeTrip(trip)} style={textBtn(true)}>Delete</button>
          </div>
        )}
      </div>
    )
  }

  return (
    <div style={{ display: 'flex', flexDirection: 'column', flex: 1, minHeight: 0, overflowY: 'auto', paddingBottom: 12 }}>
      {rework.length > 0 && (
        <div style={{ border: '1px solid var(--hold-border)', background: 'var(--hold-fill)', borderRadius: 8, padding: CARD_PAD, marginBottom: BLOCK_GAP, flexShrink: 0 }}>
          <div style={{ fontSize: FS.small, fontWeight: 700, color: 'var(--text-primary)', textTransform: 'uppercase', letterSpacing: '0.05em', marginBottom: 6 }}>Needs Action · Removed From Event, Travel Still Booked</div>
          {rework.map((t, i) => (
            <div key={t.id} data-rework-row="" style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 16, padding: '6px 0', borderTop: i ? `1px solid ${LINE}` : 'none' }}>
              <div style={{ minWidth: 0 }}>
                <div><b>{personName(t.staff)}</b> · {t.direction === 'in' ? 'Travel To' : 'Travel From'}: {describeTrip(t)}</div>
                {t.rework_note && <div style={{ fontSize: FS.body, color: 'var(--text-secondary)' }}>{t.rework_note}</div>}
              </div>
              {canEdit && (
                <div style={{ display: 'flex', gap: 8, flexShrink: 0 }}>
                  <button type="button" onClick={() => run('Travel marked resolved', () => resolveRework(getSupabase(), t.id))} style={{ ...BTN_S, color: 'var(--color-success)', borderColor: 'var(--color-success)' }}>Mark Resolved</button>
                  <button type="button" onClick={() => run('Travel row deleted', () => deleteTrip(getSupabase(), t.id))} style={{ ...BTN_S, color: 'var(--color-danger)', borderColor: 'var(--color-danger)' }}>Delete Row</button>
                </div>
              )}
            </div>
          ))}
        </div>
      )}

      <div style={{ display: 'flex', gap: 8, alignItems: 'center', marginBottom: BLOCK_GAP, flexWrap: 'wrap', flexShrink: 0 }}>
        {DIRS.map(d => <Pill key={d.key} selected={dir === d.key} onClick={() => setDir(d.key)}>{d.label}</Pill>)}
        <span style={{ width: 12 }} />
        <Pill selected={!filter} onClick={() => setFilter(null)}>All</Pill>
        {filters.map(f => <Pill key={f.key} tone={STATUS_TONE[f.key]} selected={filter === f.key} onClick={() => setFilter(filter === f.key ? null : f.key)}>{f.label} · {counts[f.key]}</Pill>)}
        <Pill tone="yellow" selected={filter === 'missing'} onClick={() => setFilter(filter === 'missing' ? null : 'missing')}>Missing Info · {incomplete.size}</Pill>
        <span style={{ flex: 1 }} />
        <input value={search} onChange={e => setSearch(e.target.value)} placeholder="Search Name, Role, Flight, Confirmation" style={{ fontFamily: 'inherit', fontSize: FS.body, border: `1px solid ${LINE}`, borderRadius: 6, padding: '5px 12px', height: 28, boxSizing: 'border-box', minWidth: 260, background: 'var(--surface-card)', color: 'var(--text-primary)', outline: 'none' }} />
      </div>

      <TableShell cols={cols}>
        {groups.length === 0 && <EmptyRow cols={cols}>{filter === 'missing' && !incomplete.size ? <Empty title="Nothing Is Missing" hint="Every trip has the details it needs." /> : persons.length ? <Empty title="No Travelers Match" hint="Change the filter or the search." /> : <Empty title="No One Assigned Yet" hint="Assign people on the staffing grid, or add a traveler." />}</EmptyRow>}
        {groups.map(g => (
          <FragmentWith key={g.dept}>
            <GroupRow cols={cols}>{g.dept}</GroupRow>
            {g.rows.map(p => (
              <FragmentWith key={p.key}>
                <BodyRow cols={cols} row={p} onClick={p.tbd ? undefined : () => setExpanded(x => ({ ...x, [p.key]: !x[p.key] }))} />
                {expanded[p.key] && !p.tbd && (
                  <ExpandRow cols={cols}>
                    <div style={{ padding: '12px 16px' }}>
                      <div style={{ display: 'grid', gridTemplateColumns: both ? '1fr 1fr' : '1fr', gap: 32 }}>
                        {showIn && infoCol(p, p.inT, 'in')}
                        {showOut && infoCol(p, p.outT, 'out')}
                      </div>
                    </div>
                  </ExpandRow>
                )}
              </FragmentWith>
            ))}
          </FragmentWith>
        ))}
      </TableShell>
      <div style={{ marginTop: 8, color: 'var(--text-muted-legible)', fontSize: FS.small }}>Click any row to open the full schedule and costs. Names and roles come from the staffing grid. Anyone not on the grid can be added by hand.</div>

      {modal && (
        <TripModal event={event} trip={modal.trip} preset={modal.preset} staffList={staffList} trips={trips.filter(isEntered)} suggest={suggest} mileageRate={mileageRate} saving={saving} onSave={save} onClose={() => setModal(null)}
          receipts={modal.trip ? receiptsOf(modal.trip.id) : []} onImport={(staffId) => { setModal(null); onImport?.(staffId) }} />
      )}
    </div>
  )
}

function FragmentWith({ children }) { return <>{children}</> }
