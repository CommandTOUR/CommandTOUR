// From a validated extraction to an editable plan, the things that need attention, and the writes to make. Pure.
//
// plan = { documentType, items: [{ key, passengerName, passengerFare, staffId, matchReason, include, trips: [trip] }], notes: [] }
// trip = { key, include, direction, directionSure, mode, tripType, status, confirmation, fare, segments, decision: null | 'replace' }
import { matchPassenger, nameScore, MATCH_THRESHOLD } from './names.js'
import { directionsFor, splitJourneys, farFromEvent, journeyEnds } from './direction.js'
import { isEntered, showsSegments, segmentModeFor } from '../trips.js'

const TRIP_TYPE = { round_trip: 'round_trip', multi_city: 'multi_city', one_way: null } // one_way becomes one-way in or out by direction

export const defaultStatus = (confirmation) => (confirmation ? 'booked' : 'good_to_book')

//   context { event, staff: [staff rows], eventIds: Set, airportCity(code), preselectedStaffId }
export function buildPlan(extraction, { event, staff, eventIds = new Set(), airportCity = () => null, preselectedStaffId = null }) {
  const notes = []
  const journeys = extraction.trips.flatMap(t => splitJourneys(t.segments).map(segments => ({ mode: t.mode, names: t.passenger_names, segments })))
  const printed = extraction.passengers.length ? extraction.passengers : (journeys.length ? [{ name: '', fare: null }] : [])
  const otherCurrency = extraction.currency && extraction.currency !== 'USD'
  if (otherCurrency) notes.push(`The fare is in ${extraction.currency}, so it was left blank. Enter the dollar amount by hand.`)
  const shared = !otherCurrency && extraction.total_fare !== null && printed.length > 1 && printed.every(p => p.fare === null)
  if (shared) notes.push(`The total fare of $${extraction.total_fare.toFixed(2)} covers ${printed.length} passengers with no amount per person, so each fare was left blank.`)
  if (!journeys.length) notes.push(extraction.total_fare !== null ? 'A price was found but no flights or trains, so there is no trip to save.' : 'No trips were found in this document.')

  const items = printed.map((p, i) => {
    let match = p.name ? matchPassenger(p.name, staff, eventIds) : { staffId: null, reason: 'not_found' }
    // opened from one person's trip: a single-passenger document is theirs
    if (preselectedStaffId && printed.length === 1) {
      const person = staff.find(s => s.id === preselectedStaffId)
      const agrees = !p.name || (match.staffId === preselectedStaffId) || (person && nameScore(p.name, `${person.first_name} ${person.last_name}`) >= MATCH_THRESHOLD)
      match = { staffId: preselectedStaffId, reason: agrees ? 'matched' : 'chosen' }
    }
    const mine = journeys.filter(j => !j.names.length || !p.name || j.names.some(n => nameScore(n, p.name) >= MATCH_THRESHOLD))
    const directions = directionsFor(mine.map(j => j.segments), event, airportCity)
    const fare = otherCurrency ? null : p.fare !== null ? p.fare : printed.length === 1 ? extraction.total_fare : null
    // one booking, one fare line: it goes on the trip to the event (or the first trip)
    const fareAt = Math.max(0, directions.findIndex(d => d.direction === 'in'))
    const trips = mine.map((j, n) => {
      const confirmation = j.segments.find(s => s.confirmation)?.confirmation || extraction.confirmation || null
      const direction = directions[n].direction
      return {
        key: `p${i}t${n}`, include: true, direction, directionSure: directions[n].sure, mode: j.mode,
        tripType: extraction.trip_type === 'one_way' ? (direction === 'in' ? 'one_way_in' : 'one_way_out') : (TRIP_TYPE[extraction.trip_type] ?? null),
        confirmation: confirmation || '', status: defaultStatus(confirmation), fare: n === fareAt ? fare : null,
        segments: j.segments.map(s => ({ ...s })), decision: null,
      }
    })
    return { key: `p${i}`, passengerName: p.name, include: true, staffId: match.staffId, matchReason: match.reason, trips }
  })
  return { documentType: extraction.document_type, items, notes }
}

export const existingTrip = (existing, staffId, direction) => (staffId ? existing.find(t => t.staff_id === staffId && t.direction === direction) || null : null)
// does saving over it lose something?
export const hasData = (trip) => !!trip && (isEntered(trip) || !!trip.needs_rework)

const SEGMENT_LABELS = [['airline', 'Airline'], ['flight_number', 'Flight Number'], ['from_airport', 'From'], ['to_airport', 'To'], ['depart_date', 'Depart Date'], ['depart_time', 'Depart Time'], ['arrive_date', 'Arrive Date'], ['arrive_time', 'Arrive Time']]

export function blankFields(trip) {
  return trip.segments.flatMap((s, i) => {
    const missing = SEGMENT_LABELS.filter(([k]) => !s[k]).map(([, label]) => label)
    return missing.length ? [`${trip.segments.length > 1 ? `Segment ${i + 1}: ` : ''}${missing.join(', ')} left blank.`] : []
  })
}

// What needs attention on one trip, in plain words. blocking = it cannot be saved like this.
export function tripFlags(item, trip, { event, existing }) {
  const flags = []
  const add = (text, blocking = false) => flags.push({ text, blocking })
  if (!trip.include) return flags
  for (const text of blankFields(trip)) add(text)
  if (!showsSegments(trip.mode)) add('For this mode only the dates and times are saved, not the carrier or airports.')
  if (farFromEvent(trip.segments, event)) { const j = journeyEnds(trip.segments); add(`The dates (${j.departDate || j.arriveDate}) are far from the event dates.`) }
  if (!trip.directionSure) add('Check whether this is travel to or from the event.')
  if (!trip.confirmation) add('No confirmation number was found.')
  const current = existingTrip(existing, item.staffId, trip.direction)
  if (hasData(current) && trip.decision !== 'replace') add(`This person already has a ${trip.direction === 'in' ? 'Travel To' : 'Travel From'} trip with details. Choose Replace Existing or Cancel.`, true)
  if (item.trips.some(o => o !== trip && o.include && o.direction === trip.direction)) add('Two trips are set to the same direction. Change one or leave one out.', true)
  return flags
}

// Why Save is not possible yet (empty when it is)
export function planBlockers(plan, context) {
  const out = []
  const chosen = plan.items.filter(i => i.include && i.trips.some(t => t.include))
  if (!chosen.length) return ['There is nothing to save.']
  const seen = new Set()
  for (const item of chosen) {
    const who = item.passengerName || 'A passenger'
    if (!item.staffId) { out.push(`Choose a traveler for ${who}, or leave them out.`); continue }
    if (seen.has(item.staffId)) out.push('Two passengers are matched to the same person.')
    seen.add(item.staffId)
    for (const t of item.trips) for (const f of tripFlags(item, t, context)) if (f.blocking) out.push(`${who}: ${f.text}`)
  }
  return [...new Set(out)]
}

// The writes for lib/travel/trips.js. Call only when planBlockers is empty.
// Each: { staffId, direction, fields, segments, costs | null, resolveRework: boolean, tripId: existing id | null }
export function planWrites(plan, { existing }) {
  const writes = []
  for (const item of plan.items) {
    if (!item.include || !item.staffId) continue
    for (const t of item.trips) {
      if (!t.include) continue
      const current = existingTrip(existing, item.staffId, t.direction)
      if (hasData(current) && t.decision !== 'replace') continue // never overwrite silently
      const legs = showsSegments(t.mode)
      const j = journeyEnds(t.segments)
      const first = t.segments[0] || {}, last = t.segments[t.segments.length - 1] || {}
      const fields = {
        mode: t.mode, status: t.status, trip_type: t.tripType, confirmation: t.confirmation || null,
        // modes without segments keep their own dates (see lib/travel/trips.js tripEnds)
        ...(legs ? {} : { depart_date: j.departDate, depart_time: first.depart_time || null, arrive_date: last.arrive_date || null, arrive_time: last.arrive_time || null }),
      }
      const segments = legs ? t.segments.map(s => ({ ...s, mode: segmentModeFor(t.mode), confirmation: s.confirmation && s.confirmation !== t.confirmation ? s.confirmation : null })) : []
      // an airfare line with the actual amount replaces earlier airfare lines; other costs are kept. No fare: costs are left alone.
      let costs = null
      if (t.fare !== null && t.fare !== '' && t.fare !== undefined) {
        const kept = (current?.costs || []).filter(c => c.category !== 'airfare')
        const budget = (current?.costs || []).filter(c => c.category === 'airfare').reduce((a, c) => a + (Number(c.estimated) || 0), 0)
        costs = [...kept, { category: 'airfare', estimated: budget, actual: Number(t.fare), note: 'Imported' }]
      }
      writes.push({ staffId: item.staffId, direction: t.direction, fields, segments, costs, resolveRework: !!current?.needs_rework, tripId: current?.id || null })
    }
  }
  return writes
}
