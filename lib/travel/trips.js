// The ONLY place that reads or writes trips and trip_segments.
//
// A trip is one person travelling to ("in") or from ("out") one event, with any number of ordered segments (legs).
// Every function takes the caller's Supabase client first, so row-level security applies (browser client in the app,
// session client in the packet route). Nothing here uses a service role key.
//
// Rules:
//  - A trip row is created only when someone enters travel. Never create blank placeholder rows.
//  - A trip "counts as entered" when its status is not Hold, or it has a segment, confirmation, notes or cost line, or a mode other than Flying.
//    Empty Hold trips are ignored by warnings, flags and the packet.
//  - Booked or Good To Book is read straight from the trips; nothing is copied onto staff_assignments.

import { dayOffset } from './arrival.js'

export const TRIP_STATUSES = [
  { value: 'hold', label: 'Hold' },
  { value: 'good_to_book', label: 'Good To Book' },
  { value: 'needs_approval', label: 'Needs Approval' },
  { value: 'booked', label: 'Booked' },
  { value: 'cancelled', label: 'Cancelled' },
]
// The statuses offered in menus and filters
export const TRIP_STATUS_MENU = TRIP_STATUSES
export const COST_CATEGORIES = [
  { value: 'airfare', label: 'Airfare' }, { value: 'bags', label: 'Bags' }, { value: 'fuel', label: 'Fuel' }, { value: 'mileage', label: 'Mileage' },
  { value: 'parking', label: 'Parking' }, { value: 'tolls', label: 'Tolls' }, { value: 'rideshare', label: 'Rideshare' }, { value: 'other', label: 'Other' },
]
export const TRIP_MODES = [
  { value: 'flying', label: 'Flying' },
  { value: 'driving', label: 'Driving' },
  { value: 'carpool', label: 'Carpool' },
  { value: 'books_own', label: 'Books Own' },
  { value: 'rail', label: 'Rail' },
  { value: 'other', label: 'Other' },
]
export const TRIP_TYPES = [
  { value: 'round_trip', label: 'Round Trip' },
  { value: 'one_way_in', label: 'One-Way In' },
  { value: 'one_way_out', label: 'One-Way Out' },
  { value: 'multi_city', label: 'Multi-City' },
]
export const statusLabel = (v) => TRIP_STATUSES.find(s => s.value === v)?.label || v
export const modeLabel = (v) => TRIP_MODES.find(m => m.value === v)?.label || v
// Only Flying and Rail have segments (legs). Driving and Carpool have no confirmation either: just the mode, miles and notes.
export const showsSegments = (mode) => mode === 'flying' || mode === 'rail'
export const showsConfirmation = (mode) => mode !== 'driving' && mode !== 'carpool'
export const segmentModeFor = (mode) => (mode === 'rail' ? 'rail' : 'flight')

const TRIP_SELECT = '*, segments:trip_segments(*), costs:trip_costs(*), staff:staff_id(id, first_name, last_name, display_name)'
const bySeq = (a, b) => (a.seq || 0) - (b.seq || 0)
const byCreated = (a, b) => String(a.created_at || '').localeCompare(String(b.created_at || ''))
const clean = (t) => ({ ...t, segments: [...(t.segments || [])].sort(bySeq), costs: [...(t.costs || [])].sort(byCreated) })
const filled = (v) => v !== null && v !== undefined && String(v).trim() !== ''

export const isEntered = (trip) => !!trip && (trip.status !== 'hold' || (trip.segments || []).length > 0 || filled(trip.confirmation)
  || filled(trip.notes) || (trip.costs || []).length > 0 || (!!trip.mode && trip.mode !== 'flying') || filled(trip.depart_date) || filled(trip.arrive_date))
// entered, not cancelled, not waiting on rework: the trips that count as booked travel on an event
export const isLive = (trip) => isEntered(trip) && trip.status !== 'cancelled' && !trip.needs_rework

// When a trip leaves and arrives. THE one place that decides: Flying and Rail take the first segment's departure and the last segment's
// arrival; every other mode takes the trip's own depart / arrive columns. Anything not entered is null.
export function tripEnds(trip) {
  if (!trip) return { departDate: null, departTime: null, arriveDate: null, arriveTime: null }
  if (showsSegments(trip.mode || 'flying')) {
    const segs = trip.segments || []
    const first = segs[0], last = segs[segs.length - 1]
    return { departDate: first?.depart_date || null, departTime: first?.depart_time || null, arriveDate: last?.arrive_date || null, arriveTime: last?.arrive_time || null }
  }
  return { departDate: trip.depart_date || null, departTime: trip.depart_time || null, arriveDate: trip.arrive_date || null, arriveTime: trip.arrive_time || null }
}
// The date a trip is "on": the arrival for trips to the event, the departure for trips from it (the other end when that one is missing).
export function tripDate(trip) {
  const e = tripEnds(trip)
  return trip?.direction === 'in' ? (e.arriveDate || e.departDate) : (e.departDate || e.arriveDate)
}
export const tripTime = (trip) => (trip?.direction === 'in' ? tripEnds(trip).arriveTime : tripEnds(trip).departTime)
// Days from the first departure to the final arrival: the "+1" beside an arrival time. null when either date is unknown.
export const tripDayOffset = (trip) => { const e = tripEnds(trip); return dayOffset(e.departDate, e.arriveDate) }
export const tripAirport = (trip) => {
  const s = trip?.segments || []
  if (!s.length || !showsSegments(trip.mode || 'flying')) return null
  return trip.direction === 'in' ? (s[s.length - 1].to_airport || null) : (s[0].from_airport || null)
}

async function must(q, what) {
  const { data, error } = await q
  if (error) { const e = new Error(`${what}: ${error.message}`); e.cause = error; throw e }
  return data
}

// ── reads ──────────────────────────────────────────────────────────────────

export async function listTripsForEvent(supabase, eventId) {
  const rows = await must(supabase.from('trips').select(TRIP_SELECT).eq('event_id', eventId), 'Trips')
  return (rows || []).map(clean)
}

export async function listTripsForStaffEvent(supabase, eventId, staffId) {
  const rows = await must(supabase.from('trips').select(TRIP_SELECT).eq('event_id', eventId).eq('staff_id', staffId), 'Trips')
  return (rows || []).map(clean)
}

// First arrival and last departure per event from live trips: { [eventId]: { arrival, departure } } (the tour page's travel dates)
export async function listTravelSpans(supabase, eventIds) {
  if (!eventIds.length) return {}
  const rows = await must(supabase.from('trips').select('*, segments:trip_segments(*)').in('event_id', eventIds), 'Trips')
  const out = {}
  for (const t of (rows || []).map(clean).filter(isLive)) {
    const d = tripDate(t)
    if (!d) continue
    const e = (out[t.event_id] ||= { arrival: null, departure: null })
    if (t.direction === 'in' && (!e.arrival || d < e.arrival)) e.arrival = d
    if (t.direction === 'out' && (!e.departure || d > e.departure)) e.departure = d
  }
  return out
}

// Trips that need rework, across events (the staffing grid's flagged travel)
export async function listReworkTrips(supabase, eventIds) {
  if (!eventIds.length) return []
  const rows = await must(supabase.from('trips').select(TRIP_SELECT).in('event_id', eventIds).eq('needs_rework', true), 'Trips')
  return (rows || []).map(clean)
}

// Entered, live trips for one person on one event: what a warning needs to say
export async function listBookedTrips(supabase, eventId, staffId) {
  return (await listTripsForStaffEvent(supabase, eventId, staffId)).filter(isLive)
}

// Airlines and airports already used on other trips, most used first (for type-ahead)
export async function listSegmentSuggestions(supabase) {
  const rows = await must(supabase.from('trip_segments').select('airline, from_airport, to_airport').limit(2000), 'Suggestions')
  const rank = (values) => {
    const counts = new Map()
    for (const v of values) if (filled(v)) counts.set(v.trim(), (counts.get(v.trim()) || 0) + 1)
    return [...counts.entries()].sort((a, b) => b[1] - a[1]).map(([v]) => v)
  }
  return { airlines: rank(rows.map(r => r.airline)), airports: rank(rows.flatMap(r => [r.from_airport, r.to_airport])) }
}

// ── writes ─────────────────────────────────────────────────────────────────

export const TRIP_DATE_FIELDS = ['depart_date', 'depart_time', 'arrive_date', 'arrive_time']
const TRIP_FIELDS = ['mode', 'trip_type', 'status', 'confirmation', 'notes', 'flagged', ...TRIP_DATE_FIELDS]

// Create or update the trip for (event, person, direction). Returns the trip (with segments).
export async function upsertTrip(supabase, eventId, staffId, direction, fields = {}) {
  const patch = { updated_at: new Date().toISOString() }
  for (const k of TRIP_FIELDS) if (k in fields) patch[k] = filled(fields[k]) || typeof fields[k] === 'boolean' ? fields[k] : null
  const row = await must(supabase.from('trips')
    .upsert({ event_id: eventId, staff_id: staffId, direction, ...patch }, { onConflict: 'event_id,staff_id,direction' })
    .select(TRIP_SELECT).single(), 'Save trip')
  return clean(row)
}

// Replace a trip's segments with this list (renumbered 1..n)
export async function saveSegments(supabase, tripId, segments) {
  const rows = segments.map((s, i) => ({
    trip_id: tripId, seq: i + 1, mode: s.mode || 'flight',
    airline: s.airline || null, flight_number: s.flight_number || null,
    from_airport: s.from_airport ? s.from_airport.toUpperCase() : null, to_airport: s.to_airport ? s.to_airport.toUpperCase() : null,
    depart_date: s.depart_date || null, depart_time: s.depart_time || null, arrive_date: s.arrive_date || null, arrive_time: s.arrive_time || null,
    confirmation: s.confirmation || null, notes: s.notes || null,
  }))
  await must(supabase.from('trip_segments').delete().eq('trip_id', tripId), 'Clear segments')
  if (rows.length) await must(supabase.from('trip_segments').insert(rows), 'Save segments')
  await must(supabase.from('trips').update({ updated_at: new Date().toISOString() }).eq('id', tripId), 'Save segments')
  return rows.length
}

// Write the dates and times "Add Flight Times" collected for one segment (see arrival.js quickAddPatch: blank fields, plus the arrive
// date when its day was chosen). Only the values given are written (an empty one is ignored), the segment keeps its id, and nothing else on the trip changes. Fails when the segment is gone (the trip was edited elsewhere). Returns the number written.
export async function fillSegmentTimes(supabase, tripId, segmentId, values) {
  const patch = Object.fromEntries(TRIP_DATE_FIELDS.filter(k => filled(values[k])).map(k => [k, values[k]]))
  if (!Object.keys(patch).length) return 0
  const rows = await must(supabase.from('trip_segments').update(patch).eq('id', segmentId).eq('trip_id', tripId).select('id'), 'Save times')
  if (!rows?.length) throw new Error('Save times: that segment changed. Check the trip and try again.')
  await must(supabase.from('trips').update({ updated_at: new Date().toISOString() }).eq('id', tripId), 'Save times')
  return Object.keys(patch).length
}

// Set the depart / arrive date or time of a trip without segments. Empty clears it.
export async function updateTripDates(supabase, tripId, patch) {
  const clean = { updated_at: new Date().toISOString() }
  for (const k of TRIP_DATE_FIELDS) if (k in patch) clean[k] = filled(patch[k]) ? patch[k] : null
  await must(supabase.from('trips').update(clean).eq('id', tripId), 'Save dates')
}

// Change how a trip is travelled (each direction can differ). A mode without segments removes them: the caller asks first when there are any.
export async function setTripMode(supabase, tripId, mode) {
  await must(supabase.from('trips').update({ mode, updated_at: new Date().toISOString() }).eq('id', tripId), 'Change mode')
  if (showsSegments(mode)) await must(supabase.from('trip_segments').update({ mode: segmentModeFor(mode) }).eq('trip_id', tripId), 'Change mode')
  else await must(supabase.from('trip_segments').delete().eq('trip_id', tripId), 'Remove segments')
}

// A status picked on a Travelers row. With trips: it is set on each of them (both directions). With none yet: Good To Book, Needs Approval
// and Booked create the To and From trips (Flying, no segments) with that status; Hold does nothing; Cancelled needs a trip first.
// A direction whose trip is waiting on rework is left alone. Returns { update: [tripId], create: ['in' | 'out'] }.
export const STATUSES_THAT_CREATE = ['good_to_book', 'needs_approval', 'booked']
export function planStatusChange(personTrips, status) {
  const live = personTrips.filter(t => isEntered(t) && !t.needs_rework)
  if (live.length) return { update: live.filter(t => t.status !== status).map(t => t.id), create: [] }
  if (!STATUSES_THAT_CREATE.includes(status)) return { update: [], create: [] }
  const waiting = new Set(personTrips.filter(t => t.needs_rework).map(t => t.direction))
  return { update: [], create: ['in', 'out'].filter(d => !waiting.has(d)) }
}

export async function setTripStatus(supabase, tripId, status) {
  await must(supabase.from('trips').update({ status, updated_at: new Date().toISOString() }).eq('id', tripId), 'Change status')
}

// The same person's trip in the opposite direction, with the segments reversed (From and To swapped, order reversed) and dates and
// times left blank. Returns the new trip, or null when that direction already has a trip.
export async function copyToReturnTrip(supabase, tripId) {
  const trip = clean(await must(supabase.from('trips').select(TRIP_SELECT).eq('id', tripId).single(), 'Trip'))
  const direction = trip.direction === 'in' ? 'out' : 'in'
  const existing = (await listTripsForStaffEvent(supabase, trip.event_id, trip.staff_id)).find(t => t.direction === direction)
  if (existing && isEntered(existing)) return null
  const created = await upsertTrip(supabase, trip.event_id, trip.staff_id, direction, { mode: trip.mode, trip_type: trip.trip_type, status: 'hold' })
  const reversed = [...trip.segments].reverse().map(s => ({ mode: s.mode, airline: s.airline, from_airport: s.to_airport, to_airport: s.from_airport }))
  await saveSegments(supabase, created.id, reversed)
  return created
}

// Delete a trip. Returns the deleted trip (with segments) so a caller can offer Undo.
export async function deleteTrip(supabase, tripId) {
  const trip = clean(await must(supabase.from('trips').select(TRIP_SELECT).eq('id', tripId).single(), 'Trip'))
  await must(supabase.from('trips').delete().eq('id', tripId), 'Delete trip')
  return trip
}

// A person is leaving an event: entered trips are KEPT and flagged needs_rework with a note (booked travel is never silently deleted);
// empty Hold trips are removed. Returns the number flagged.
export async function markReworkForStaff(supabase, eventId, staffId, note) {
  const trips = await listTripsForStaffEvent(supabase, eventId, staffId)
  let flagged = 0
  for (const t of trips) {
    if (isEntered(t)) {
      if (t.needs_rework) continue // already flagged: keep its first note
      await must(supabase.from('trips').update({ needs_rework: true, rework_note: note, updated_at: new Date().toISOString() }).eq('id', t.id), 'Flag trip')
      flagged++
    } else {
      await must(supabase.from('trips').delete().eq('id', t.id), 'Remove empty trip')
    }
  }
  return flagged
}

export async function resolveRework(supabase, tripId) {
  await must(supabase.from('trips').update({ needs_rework: false, rework_note: null, updated_at: new Date().toISOString() }).eq('id', tripId), 'Resolve')
}

// Someone is confirmed on / unconfirmed from an event: mark their trips flagged (not confirmed) or clear it. Never creates trips.
export async function setTripsFlagged(supabase, eventId, staffId, flagged) {
  await must(supabase.from('trips').update({ flagged }).eq('event_id', eventId).eq('staff_id', staffId), 'Flag trips')
}

// Change one cost line in place (Costs tab). Amounts are plain numbers; an empty actual clears it.
export async function updateTripCost(supabase, costId, patch) {
  const clean = {}
  if ('estimated' in patch) clean.estimated = Number(patch.estimated) || 0
  if ('actual' in patch) clean.actual = filled(patch.actual) ? Number(patch.actual) : null
  if ('note' in patch) clean.note = filled(patch.note) ? patch.note : null
  await must(supabase.from('trip_costs').update(clean).eq('id', costId), 'Save cost')
}

// The airfare actually paid on a trip (null when none is entered)
export function airfareActual(trip) {
  const paid = (trip?.costs || []).filter(c => c.category === 'airfare' && filled(c.actual))
  return paid.length ? Math.round(paid.reduce((a, c) => a + Number(c.actual), 0) * 100) / 100 : null
}

// Set a trip's airfare actual from a receipt: the first airfare line takes the amount (its budget and note are kept), any other
// airfare actuals are cleared, and a line is added when there is none. Nothing else on the trip changes: never its flights.
export async function setAirfareActual(supabase, tripId, amount) {
  const lines = (await must(supabase.from('trip_costs').select('*').eq('trip_id', tripId).eq('category', 'airfare'), 'Costs')) || []
  lines.sort(byCreated)
  if (!lines.length) { await must(supabase.from('trip_costs').insert([{ trip_id: tripId, category: 'airfare', estimated: 0, actual: Number(amount), note: 'Imported' }]), 'Save airfare'); return }
  for (const [i, line] of lines.entries()) {
    if (i > 0 && !filled(line.actual)) continue
    await must(supabase.from('trip_costs').update({ actual: i === 0 ? Number(amount) : null }).eq('id', line.id), 'Save airfare')
  }
}

// Replace a trip's cost lines. Mileage amounts are stored as entered (miles x the rate at that time) so a later rate change never rewrites history.
export async function saveCosts(supabase, tripId, costs) {
  const rows = costs.map(c => ({
    trip_id: tripId, category: c.category || 'other', miles: c.category === 'mileage' && filled(c.miles) ? Number(c.miles) : null,
    estimated: Number(c.estimated) || 0, actual: filled(c.actual) ? Number(c.actual) : null, note: c.note || null,
  }))
  await must(supabase.from('trip_costs').delete().eq('trip_id', tripId), 'Clear costs')
  if (rows.length) await must(supabase.from('trip_costs').insert(rows), 'Save costs')
  return rows.length
}
