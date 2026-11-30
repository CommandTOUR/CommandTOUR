'use client'

// Ground Transport: how each traveler gets from the airport (Airport Arrivals) and back (Departures), and the rental cars.
// Arrival and departure dates and times come from the trips (lib/travel/trips.js). People who share a ride are one row, edited once.
import { useMemo, useRef, useState } from 'react'
import { quickToast } from '@/lib/quickToast'
import { getSupabase } from '@/lib/supabase'
import { isLive, tripDate, tripTime, tripAirport, tripDayOffset, showsSegments } from '@/lib/travel/trips'
import { withOffset } from '@/lib/travel/arrival'
import { GROUND_METHODS, methodLabel, writeRide, buildRides, suggestRides, planGroup, planRemoveRider, planRideEdit, addRentalCar, updateRentalCar, deleteRentalCar } from '@/lib/travel/ground'
import { parseTime, formatTime } from '@/lib/travel/time'
import { TableShell, BodyRow, GroupRow, EmptyRow, TotalRow } from './DataTable'
import { Caret, DatePick, PickMenu, PickText, Riders } from './cells'
import { FS, SMALL_LABEL, BTN_S, Chip, Check, InlineInput, InlineMoney, fmtDay, personName, money, CARD, SectionHead, Empty, CARD_PAD, BLOCK_GAP, LINK_BTN } from './shared'

const muted = { color: 'var(--text-muted-legible)' }
const action = LINK_BTN

// Method: plain text that opens a popup menu. With no method yet it is the yellow "Needs Plan" status pill.
function MethodMenu({ value, onPick, disabled }) {
  const [open, setOpen] = useState(false)
  const ref = useRef(null)
  const options = GROUND_METHODS.map(m => ({ value: m.value, label: m.label }))
  if (value) return <PickText ariaLabel="Method" value={value} disabled={disabled} options={options} onPick={onPick} width={190}>{methodLabel(value)}</PickText>
  return (
    <>
      <Chip tone="yellow" anchorRef={ref} onClick={disabled ? undefined : () => setOpen(o => !o)} title={disabled ? undefined : 'Click To Choose A Method'}>Needs Plan{disabled ? null : <Caret />}</Chip>
      <PickMenu anchorRef={ref} open={open} onClose={() => setOpen(false)} options={options} value={null} onPick={onPick} width={190} />
    </>
  )
}


export default function GroundTab({ eventId, data, canEdit, reload, undoable }) {
  const { trips, legs, rentals, travelers, assignments, staffList } = data
  const people = useMemo(() => assignments.filter(a => a.staff_id), [assignments])
  const nameOf = (id) => personName(staffList.find(s => s.id === id) || people.find(p => p.staff_id === id)?.staff)
  const legOf = (staffId, direction) => legs.find(l => l.staff_id === staffId && l.direction === direction)
  const carLabel = (c) => `${c.vendor || 'Rental Car'}${c.staff_id ? ` · ${nameOf(c.staff_id)}` : ''}`
  const [busy, setBusy] = useState(false)
  const [selected, setSelected] = useState({ in: new Set(), out: new Set() }) // staff ids ticked per direction
  const lastTick = useRef({ in: null, out: null })

  // every change is one Undo
  const guard = async (fn, message = 'Ground transport saved') => {
    if (!canEdit) return
    setBusy(true)
    try { await undoable(message, [eventId], fn) } catch (e) { console.error(e); quickToast(`Could not save: ${e.message}`) }
    setBusy(false)
    reload()
  }
  const saveRide = (ride, direction, patch) => guard(() => writeRide(getSupabase(), eventId, direction, planRideEdit(ride.rows, patch).writes))

  const live = useMemo(() => trips.filter(isLive), [trips])
  const ridesOf = (direction) => {
    const list = live.filter(t => t.direction === direction)
      .map(t => ({ trip: t, staffId: t.staff_id, name: personName(t.staff), leg: legOf(t.staff_id, direction) || null, date: tripDate(t), time: tripTime(t), offset: direction === 'in' ? tripDayOffset(t) : null }))
      .sort((a, b) => (a.date || '9999').localeCompare(b.date || '9999') || (a.time || '99').localeCompare(b.time || '99') || a.name.localeCompare(b.name))
    return buildRides(list)
  }

  // ── grouping ────────────────────────────────────────────────────────────
  const clearSelection = (direction) => { setSelected(prev => ({ ...prev, [direction]: new Set() })); lastTick.current[direction] = null }
  const tick = (direction, rides, index, e) => {
    const range = e?.shiftKey && lastTick.current[direction] !== null
    setSelected(prev => {
      const next = new Set(prev[direction])
      const ids = (ride) => ride.rows.map(r => r.staffId)
      if (range) {
        const [a, b] = [lastTick.current[direction], index].sort((x, y) => x - y)
        rides.slice(a, b + 1).flatMap(ids).forEach(id => next.add(id))
      } else if (ids(rides[index]).every(id => next.has(id))) ids(rides[index]).forEach(id => next.delete(id))
      else ids(rides[index]).forEach(id => next.add(id))
      return { ...prev, [direction]: next }
    })
    lastTick.current[direction] = index
  }
  const group = async (direction, rows) => {
    const plan = planGroup(rows, crypto.randomUUID())
    if (plan.error) { quickToast(plan.error); return }
    if (plan.replaces && !confirm(`Everyone in this ride gets ${plan.lead.name}'s details. Their other details are replaced. Continue?`)) return
    await guard(() => writeRide(getSupabase(), eventId, direction, plan.writes), `${rows.length} People Grouped As One Ride`)
    clearSelection(direction)
  }
  const removeRider = (ride, direction, staffId) => guard(() => writeRide(getSupabase(), eventId, direction, planRemoveRider(ride.rows, staffId).writes), `${nameOf(staffId)}: Removed From Ride`)

  const unique = (list) => [...new Set(list.filter(Boolean))]
  const noTime = (t) => (t.mode === 'books_own' ? 'Not Tracked' : t.mode === 'driving' || t.mode === 'carpool' ? 'Driving' : 'TBD')

  const tripCols = (direction, rides) => [
    { key: 'select', label: '', width: 32, align: 'center', render: ({ ride, index }) => (canEdit ? <Check checked={ride.rows.every(r => selected[direction].has(r.staffId))} label={`Select ${ride.rows.map(r => r.name).join(', ')}`} onChange={(e) => tick(direction, rides, index, e)} /> : null) },
    { key: 'time', label: direction === 'in' ? 'Arrives' : 'Leaves', width: 98, wrap: true, render: ({ ride }) => { const times = unique([...ride.rows].sort((a, b) => (a.offset || 0) - (b.offset || 0) || String(a.time || '').localeCompare(String(b.time || ''))).map(r => (r.time ? withOffset(formatTime(r.time), r.offset) : null))); return times.length ? [times[0], times.length > 1 ? times[times.length - 1] : null].filter(Boolean).map((t, i) => <span key={t} style={{ whiteSpace: 'nowrap' }}>{i ? ' – ' : ''}{t}</span>) : <span style={muted}>{noTime(ride.rows[0].trip)}</span> } },
    { key: 'name', label: 'Name', width: 176, wide: 220, xwide: 300, wrap: true, render: ({ ride }) => {
      const others = rides.filter(o => o !== ride && o.rows.length === 1 && o.date === ride.date).flatMap(o => o.rows)
      return (
        <div style={{ lineHeight: 1.35 }}>
          <Riders bold names={ride.rows.map(r => r.name)} />
          {ride.rows.length > 1 && canEdit && (
            <div style={{ display: 'flex', columnGap: 12, flexWrap: 'wrap' }}>
              <PickText ariaLabel="Add Rider" title="Add Rider" value={null} searchable width={230} disabled={busy || !others.length} options={others.map(r => ({ value: r.staffId, label: r.name }))}
                onPick={(id) => group(direction, [...ride.rows, others.find(r => r.staffId === id)])}><span style={action}>Add Rider</span></PickText>
              <PickText ariaLabel="Remove From Ride" title="Remove From Ride" value={null} width={230} disabled={busy} options={ride.rows.map(r => ({ value: r.staffId, label: r.name }))}
                onPick={(id) => removeRider(ride, direction, id)}><span style={action}>Remove From Ride</span></PickText>
            </div>
          )}
        </div>)
    } },
    { key: 'flight', label: 'Flight', width: 112, wrap: true, render: ({ ride }) => unique(ride.rows.map(r => { const t = r.trip; if (!showsSegments(t.mode)) return ''; const s = direction === 'in' ? t.segments[t.segments.length - 1] : t.segments[0]; return [s?.airline, s?.flight_number].filter(Boolean).join(' ') })).join(', ') || '—' },
    { key: 'airport', label: 'Airport', width: 74, wrap: true, render: ({ ride }) => unique(ride.rows.map(r => tripAirport(r.trip))).join(', ') || '—' },
    { key: 'method', label: direction === 'in' ? 'Getting To The Hotel' : 'Getting To The Airport', width: 162, render: ({ ride }) => <MethodMenu value={ride.rows[0].leg?.method} disabled={!canEdit || busy} onPick={(m) => saveRide(ride, direction, { method: m })} /> },
    { key: 'pickup', label: 'Pickup Details', flex: true, min: 140, wrap: true, render: ({ ride }) => { const leg = ride.rows[0].leg; return !leg ? '—' : (
      <div style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
        {leg.method === 'rental_car' && (
          <PickText ariaLabel="Rental Car" disabled={!canEdit} value={leg.rental_car_id || ''} width={230} placeholder="Select Rental Car"
            options={[{ value: '', label: 'No Rental Car' }, ...rentals.map(c => ({ value: c.id, label: carLabel(c) }))]}
            onPick={v => saveRide(ride, direction, { method: 'rental_car', rental_car_id: v || null })} />
        )}
        <InlineInput ariaLabel="Pickup Location" disabled={!canEdit} value={leg.pickup_location} placeholder="Pickup Location" onSave={v => saveRide(ride, direction, { pickup_location: v })} />
        <InlineInput ariaLabel="Pickup Time" disabled={!canEdit} value={leg.pickup_time ? formatTime(leg.pickup_time) : ''} placeholder="Pickup Time" onSave={v => { const t = parseTime(v); if (!t.ok) { quickToast('Check the time: use a format like 2:30 PM or 1430.'); return } saveRide(ride, direction, { pickup_time: t.value }) }} />
      </div>) } },
    { key: 'contact', label: 'Contact', width: 120, render: ({ ride }) => (ride.rows[0].leg ? <InlineInput ariaLabel="Contact" disabled={!canEdit} value={ride.rows[0].leg.contact} onSave={v => saveRide(ride, direction, { contact: v })} /> : '—') },
    { key: 'notes', label: 'Notes', flex: true, min: 120, render: ({ ride }) => (ride.rows[0].leg ? <InlineInput ariaLabel="Notes" disabled={!canEdit} value={ride.rows[0].leg.notes} onSave={v => saveRide(ride, direction, { notes: v })} /> : '—') },
  ]

  const section = (direction, title) => {
    const rides = ridesOf(direction)
    const cols = tripCols(direction, rides)
    const byDay = []
    rides.forEach((ride, index) => { const g = byDay[byDay.length - 1]; if (g && g.date === ride.date) g.rides.push({ ride, index }); else byDay.push({ date: ride.date, rides: [{ ride, index }] }) })
    const picked = rides.flatMap(r => r.rows).filter(r => selected[direction].has(r.staffId))
    const suggestions = canEdit ? suggestRides(rides) : []
    return (
      <div style={{ marginBottom: BLOCK_GAP }}>
        <SectionHead title={title}>
          {picked.length > 0 && (
            <div style={{ display: 'flex', alignItems: 'center', gap: 10, fontSize: FS.small }}>
              <span style={muted}>{picked.length} Selected</span>
              <button type="button" disabled={busy || picked.length < 2} onClick={() => group(direction, picked)} style={{ ...BTN_S, opacity: picked.length < 2 ? 0.5 : 1 }}>Group As One Ride</button>
              <button type="button" onClick={() => clearSelection(direction)} style={action}>Clear</button>
            </div>
          )}
        </SectionHead>
        {suggestions.map(sg => (
          <div key={sg.key} data-ride-suggestion="" style={{ ...CARD, padding: CARD_PAD, marginBottom: 8, display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 12, fontSize: FS.body }}>
            <span><b>Same Ride?</b> <span style={muted}>{fmtDay(sg.date)} · {withOffset(formatTime(sg.time), sg.rows[0].leg?.pickup_time ? 0 : sg.rows[0].offset)} · {methodLabel(sg.method)}{sg.location ? ` · ${sg.location}` : ''} ·</span> <Riders names={sg.rows.map(r => r.name)} /></span>
            <button type="button" disabled={busy} onClick={() => group(direction, sg.rows)} style={BTN_S}>Group As One Ride</button>
          </div>
        ))}
        <TableShell cols={cols}>
          {rides.length === 0 && <EmptyRow cols={cols}><Empty title={`No ${direction === 'in' ? 'Arrivals' : 'Departures'} Yet`} hint="Add trips on the Travelers tab." /></EmptyRow>}
          {byDay.map(g => { const count = g.rides.reduce((n, x) => n + x.ride.rows.length, 0); return (
            <Fragment2 key={g.date || 'none'}>
              <GroupRow cols={cols}>{g.date ? fmtDay(g.date) : 'No Date Entered'} · {count} {direction === 'in' ? (count === 1 ? 'Arrival' : 'Arrivals') : (count === 1 ? 'Departure' : 'Departures')}</GroupRow>
              {g.rides.map(x => <BodyRow key={x.ride.key} cols={cols} row={x} />)}
            </Fragment2>) })}
        </TableShell>
      </div>
    )
  }

  // ── Rental cars ────────────────────────────────────────────────────────
  const ridersOf = (car) => [...new Set(legs.filter(l => l.rental_car_id === car.id).map(l => nameOf(l.staff_id)))] // one name per person, To and From
  const needsCar = useMemo(() => {
    const covered = new Set([...rentals.map(c => c.staff_id), ...legs.filter(l => l.rental_car_id).map(l => l.staff_id)].filter(Boolean))
    return travelers.filter(t => t.needs_rental && !covered.has(t.staff_id)).map(t => t.staff_id)
  }, [travelers, rentals, legs])
  const upd = (id, patch) => guard(() => updateRentalCar(getSupabase(), id, patch))
  const driverOptions = (c) => {
    const ids = new Set(people.map(p => p.staff_id))
    return (
      <PickText ariaLabel="Driver" disabled={!canEdit} value={c.staff_id || ''} searchable width={230} placeholder="Select Driver"
        options={[{ value: '', label: 'No Driver' }, { group: 'On This Event', items: people.map(p => ({ value: p.staff_id, label: personName(p.staff) })) }, { group: 'Someone Not On This Event', items: staffList.filter(x => !ids.has(x.id)).map(x => ({ value: x.id, label: personName(x) })) }]}
        onPick={v => upd(c.id, { staff_id: v || null })}>{c.staff_id ? nameOf(c.staff_id) : null}</PickText>
    )
  }
  const rentalCols = [
    { key: 'vendor', label: 'Vendor', width: 90, render: c => <InlineInput ariaLabel="Vendor" disabled={!canEdit} value={c.vendor} onSave={v => upd(c.id, { vendor: v })} /> },
    { key: 'class', label: 'Class', width: 112, render: c => <InlineInput ariaLabel="Car Class" disabled={!canEdit} value={c.car_class} onSave={v => upd(c.id, { car_class: v })} /> },
    { key: 'driver', label: 'Driver', width: 130, render: c => driverOptions(c) },
    { key: 'riders', label: 'Riders', width: 120, wide: 190, xwide: 260, wrap: true, render: c => <Riders names={ridersOf(c)} /> },
    { key: 'dates', label: 'Pickup / Return', flex: true, min: 230, wrap: true, render: c => (
      <div style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
        <div style={{ display: 'flex', gap: 6, alignItems: 'center' }}><span style={{ ...muted, fontSize: FS.small, minWidth: 48 }}>Pickup</span><span style={{ minWidth: 92, flexShrink: 0 }}><DatePick ariaLabel="Pickup Date" disabled={!canEdit} value={c.pickup_date} onPick={v => upd(c.id, { pickup_date: v })} /></span><InlineInput ariaLabel="Pickup Location" disabled={!canEdit} value={c.pickup_location} placeholder="Location" onSave={v => upd(c.id, { pickup_location: v })} /></div>
        <div style={{ display: 'flex', gap: 6, alignItems: 'center' }}><span style={{ ...muted, fontSize: FS.small, minWidth: 48 }}>Return</span><span style={{ minWidth: 92, flexShrink: 0 }}><DatePick ariaLabel="Return Date" disabled={!canEdit} value={c.return_date} onPick={v => upd(c.id, { return_date: v })} /></span><InlineInput ariaLabel="Return Location" disabled={!canEdit} value={c.return_location} placeholder="Location" onSave={v => upd(c.id, { return_location: v })} /></div>
      </div>) },
    { key: 'confirmation', label: 'Confirmation', width: 122, render: c => <InlineInput ariaLabel="Confirmation" disabled={!canEdit} value={c.confirmation_number} onSave={v => upd(c.id, { confirmation_number: v })} /> },
    { key: 'estimated', label: 'Budget', width: 80, align: 'right', render: c => <InlineMoney ariaLabel="Budget" disabled={!canEdit} value={c.estimated_cost} onSave={v => upd(c.id, { estimated_cost: v })} /> },
    { key: 'actual', label: 'Actual', width: 80, align: 'right', render: c => <InlineMoney ariaLabel="Actual" disabled={!canEdit} value={c.actual_cost} onSave={v => upd(c.id, { actual_cost: v })} /> },
    { key: 'remove', label: '', width: 30, align: 'center', render: c => (canEdit ? <span role="button" aria-label="Remove Rental Car" title="Remove Rental Car" onClick={() => { if (confirm('Remove this rental car? Anyone linked to it goes back to Needs Plan.')) guard(() => deleteRentalCar(getSupabase(), c.id)) }} style={{ cursor: 'pointer', color: 'var(--color-danger)' }}>×</span> : null) },
  ]

  return (
    <div style={{ flex: 1, minHeight: 0, overflowY: 'auto', paddingBottom: 12 }}>
      {section('in', 'Airport Arrivals')}

      <div style={{ marginBottom: BLOCK_GAP }}>
        <SectionHead title={`Rental Cars · ${rentals.length}`}>
          {canEdit && <button type="button" disabled={busy} onClick={() => guard(() => addRentalCar(getSupabase(), eventId, {}))} style={BTN_S}>Add Rental Car</button>}
        </SectionHead>
        {needsCar.length > 0 && (
          <div style={{ ...CARD, padding: CARD_PAD, marginBottom: 8, display: 'flex', flexWrap: 'wrap', gap: 8, alignItems: 'center' }}>
            <span style={SMALL_LABEL}>Needs A Rental Car · {needsCar.length}</span>
            {needsCar.map(id => (
              <span key={id} style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
                <Chip tone="grey">{nameOf(id)}</Chip>
                {canEdit && <button type="button" disabled={busy} onClick={() => guard(() => addRentalCar(getSupabase(), eventId, { staff_id: id }))} style={BTN_S}>Add Car</button>}
              </span>
            ))}
          </div>
        )}
        <TableShell cols={rentalCols}>
          {rentals.length === 0 && <EmptyRow cols={rentalCols}><Empty title="No Rental Cars Yet" /></EmptyRow>}
          {rentals.map(c => <BodyRow key={c.id} cols={rentalCols} row={c} hover={false} />)}
          {rentals.length > 0 && (
            <TotalRow cols={rentalCols}>
              Total · Budget {money(rentals.reduce((a, c) => a + (Number(c.estimated_cost) || 0), 0))} · Actual {rentals.some(c => c.actual_cost !== null && c.actual_cost !== undefined) ? money(rentals.reduce((a, c) => a + (Number(c.actual_cost) || 0), 0)) : '—'}
            </TotalRow>
          )}
        </TableShell>
      </div>

      {section('out', 'Departures')}
    </div>
  )
}

function Fragment2({ children }) { return <>{children}</> }
