// Ground transport: how each traveler gets to and from the airport (ground_legs) and the rental cars (event_rental_cars).
// Uses the caller's Supabase client.
export const GROUND_METHODS = [
  { value: 'hotel_shuttle', label: 'Hotel Shuttle' }, { value: 'rental_car', label: 'Rental Car' }, { value: 'rideshare', label: 'Rideshare' },
  { value: 'own_vehicle', label: 'Own Vehicle' }, { value: 'carpool', label: 'Carpool' }, { value: 'other', label: 'Other' },
]
export const methodLabel = (v) => GROUND_METHODS.find(m => m.value === v)?.label || v

async function must(q, what) {
  const { data, error } = await q
  if (error) { const e = new Error(`${what}: ${error.message}`); e.cause = error; throw e }
  return data
}
const blank = (v) => (v === undefined || v === null || String(v).trim() === '' ? null : v)

export async function listGroundLegs(supabase, eventId) {
  return (await must(supabase.from('ground_legs').select('*').eq('event_id', eventId), 'Ground transport')) || []
}

// One leg per person per direction. A leg is only created once a method is chosen; other fields update the existing leg.
export async function upsertGroundLeg(supabase, eventId, staffId, direction, fields) {
  const row = {}
  for (const k of [...RIDE_FIELDS, 'ride_group_id']) if (k in fields) row[k] = blank(fields[k])
  if (row.method && row.method !== 'rental_car') row.rental_car_id = null // only Rental Car links to a car
  if (row.method) {
    await must(supabase.from('ground_legs').upsert({ event_id: eventId, staff_id: staffId, direction, ...row }, { onConflict: 'event_id,staff_id,direction' }), 'Save ground leg')
  } else {
    // an upsert without a method would break the "method is required" rule even for a leg that already has one
    await must(supabase.from('ground_legs').update(row).eq('event_id', eventId).eq('staff_id', staffId).eq('direction', direction), 'Save ground leg')
  }
}
// Apply planned ride changes (see planGroup and friends below) in order
export async function writeRide(supabase, eventId, direction, writes) {
  for (const w of writes) await upsertGroundLeg(supabase, eventId, w.staffId, direction, w.fields)
}
export async function deleteGroundLeg(supabase, id) { await must(supabase.from('ground_legs').delete().eq('id', id), 'Remove ground leg') }

export async function listRentalCars(supabase, eventId) {
  return (await must(supabase.from('event_rental_cars').select('*').eq('event_id', eventId).order('created_at', { ascending: true }), 'Rental cars')) || []
}
export async function addRentalCar(supabase, eventId, fields = {}) {
  return must(supabase.from('event_rental_cars').insert([{ event_id: eventId, ...fields }]).select().single(), 'Add rental car')
}
const NUMERIC = ['estimated_cost', 'actual_cost']
export async function updateRentalCar(supabase, id, patch) {
  const clean = {}
  for (const [k, v] of Object.entries(patch)) clean[k] = NUMERIC.includes(k) ? (blank(v) === null ? null : Number(v)) : blank(v)
  await must(supabase.from('event_rental_cars').update(clean).eq('id', id), 'Save rental car')
}
export async function deleteRentalCar(supabase, id) { await must(supabase.from('event_rental_cars').delete().eq('id', id), 'Remove rental car') }

// ── shared rides ───────────────────────────────────────────────────────────
// Legs with the same ride_group_id on the same day are one ride, shown as one row and edited once. Nothing is ever grouped just because
// two legs look alike: identical legs are only offered as a suggestion.
//   rows (one direction): [{ staffId, name, date, time, leg | null }]
export const RIDE_FIELDS = ['method', 'rental_car_id', 'pickup_time', 'pickup_location', 'contact', 'notes']
const same = (a, b) => String(a ?? '') === String(b ?? '')
const rideDetails = (leg) => Object.fromEntries(RIDE_FIELDS.map(k => [k, leg?.[k] ?? null]))

export function buildRides(rows) {
  const rides = [], byKey = new Map()
  for (const r of rows) {
    const id = r.leg?.ride_group_id || null
    const key = id ? `${id}|${r.date || ''}` : `solo|${r.staffId}`
    let ride = byKey.get(key)
    if (!ride) { ride = { key, groupId: id, date: r.date || null, rows: [] }; byKey.set(key, ride); rides.push(ride) }
    ride.rows.push(r)
  }
  return rides
}

// Rides that look like they could be shared: same day, time, method, pickup place and rental car, and none grouped yet
export function suggestRides(rides) {
  const found = new Map()
  for (const ride of rides) {
    if (ride.rows.length !== 1) continue
    const r = ride.rows[0]
    const time = r.leg?.pickup_time || r.time
    if (!r.leg?.method || r.leg.ride_group_id || !r.date || !time) continue
    const key = [r.date, String(time).slice(0, 5), r.leg.method, String(r.leg.pickup_location || '').trim().toLowerCase(), r.leg.rental_car_id || ''].join('|')
    if (!found.has(key)) found.set(key, { key, date: r.date, time: String(time).slice(0, 5), method: r.leg.method, location: r.leg.pickup_location || '', rows: [] })
    found.get(key).rows.push(r)
  }
  return [...found.values()].filter(s => s.rows.length > 1)
}

// Group these rows into one ride. The first row that has a method leads: its details apply to everyone.
export function planGroup(rows, newId) {
  if (rows.length < 2) return { error: 'Select two or more rows to group.', writes: [] }
  if (new Set(rows.map(r => r.date || '')).size > 1) return { error: 'A shared ride has to be on one day.', writes: [] }
  const lead = rows.find(r => r.leg?.method)
  if (!lead) return { error: 'Choose a method for one of them first.', writes: [] }
  const details = rideDetails(lead.leg)
  const id = lead.leg.ride_group_id || newId
  const replaces = rows.some(r => r !== lead && r.leg && RIDE_FIELDS.some(k => String(r.leg[k] ?? '').trim() !== '' && !same(r.leg[k], details[k])))
  return { error: null, lead, replaces, writes: rows.map(r => ({ staffId: r.staffId, fields: { ...details, ride_group_id: id } })) }
}

// Take one person out of a ride. They keep the details; a ride left with one person is no longer a group.
export function planRemoveRider(rideRows, staffId) {
  const rest = rideRows.filter(r => r.staffId !== staffId)
  if (rest.length === rideRows.length) return { writes: [] }
  const leaving = rest.length === 1 ? [staffId, rest[0].staffId] : [staffId]
  return { writes: leaving.map(id => ({ staffId: id, fields: { ride_group_id: null } })) }
}

// An edit to a ride row applies to every rider (the method is sent along so each leg stays complete)
export function planRideEdit(rideRows, patch) {
  const method = patch.method || rideRows.find(r => r.leg?.method)?.leg.method
  return { writes: rideRows.map(r => ({ staffId: r.staffId, fields: rideRows.length > 1 || !r.leg ? { method, ...patch } : patch })) }
}
