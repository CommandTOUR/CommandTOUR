'use client'

// UNDO for the staffing grid.
//
// How it works: before a change we snapshot the rows it can touch (the staff_assignments of the events involved, their
// trips and trip segments, and the tour_positions of their tours); after the change we snapshot again. The difference IS the
// change (including both sides of a swap and any travel rows that were created), so undoing means putting every row back exactly
// as it was: re-insert what was deleted (same ids), set changed rows back, delete what was created.
//
// Restoring a person onto an event goes through canAssign (the double-booking rule) first, so an undo can never create a double booking.
import { canAssign } from '@/lib/staffingGuard'
import { removeUnusedReceipts } from '@/lib/travel/receipts'

const PAGE = 1000

async function fetchAll(build) {
  const out = []
  for (let from = 0; ; from += PAGE) {
    const { data, error } = await build().order('id', { ascending: true }).range(from, from + PAGE - 1)
    if (error) throw error
    out.push(...(data || []))
    if (!data || data.length < PAGE) break
  }
  return out
}

const byId = (rows) => new Map(rows.map(r => [r.id, r]))

export async function takeSnapshot(supabase, eventIds, tourIds) {
  const ev = [...new Set(eventIds)]
  const tours = [...new Set(tourIds)]
  const [assignments, trips, travelers, rooms, legs, tourPositions] = await Promise.all([
    ev.length ? fetchAll(() => supabase.from('staff_assignments').select('*').in('event_id', ev)) : [],
    ev.length ? fetchAll(() => supabase.from('trips').select('*').in('event_id', ev)) : [],
    ev.length ? fetchAll(() => supabase.from('event_travelers').select('*').in('event_id', ev)) : [],
    ev.length ? fetchAll(() => supabase.from('event_hotel_rooms').select('*').in('event_id', ev)) : [],
    ev.length ? fetchAll(() => supabase.from('ground_legs').select('*').in('event_id', ev)) : [],
    tours.length ? fetchAll(() => supabase.from('tour_positions').select('*').in('tour_id', tours)) : [],
  ])
  const tripIds = trips.map(t => t.id)
  const segments = [], costs = [], files = []
  for (let i = 0; i < tripIds.length; i += 200) {
    const chunk = tripIds.slice(i, i + 200)
    segments.push(...await fetchAll(() => supabase.from('trip_segments').select('*').in('trip_id', chunk)))
    costs.push(...await fetchAll(() => supabase.from('trip_costs').select('*').in('trip_id', chunk)))
    // receipts: tolerated when the table is not there yet, so Undo keeps working before its SQL is run
    try { files.push(...await fetchAll(() => supabase.from('trip_files').select('*').in('trip_id', chunk))) } catch (e) { console.warn('Receipts left out of Undo:', e.message) }
  }
  return { assignments: byId(assignments), trips: byId(trips), segments: byId(segments), costs: byId(costs), travelers: byId(travelers), rooms: byId(rooms), legs: byId(legs), files: byId(files), tourPositions: byId(tourPositions) }
}

const same = (a, b) => JSON.stringify(a) === JSON.stringify(b)

function diffTable(before, after) {
  const created = [], deleted = [], changed = []
  for (const [id, row] of after) {
    if (!before.has(id)) created.push(row)
    else if (!same(before.get(id), row)) changed.push({ before: before.get(id), after: row })
  }
  for (const [id, row] of before) if (!after.has(id)) deleted.push(row)
  return { created, deleted, changed }
}

export function diffSnapshots(before, after) {
  const ops = {
    assignments: diffTable(before.assignments, after.assignments),
    trips: diffTable(before.trips, after.trips),
    segments: diffTable(before.segments, after.segments),
    costs: diffTable(before.costs, after.costs),
    travelers: diffTable(before.travelers, after.travelers),
    rooms: diffTable(before.rooms, after.rooms),
    legs: diffTable(before.legs, after.legs),
    files: diffTable(before.files, after.files),
    tourPositions: diffTable(before.tourPositions, after.tourPositions),
  }
  ops.empty = Object.values(ops).every(t => !t.created.length && !t.deleted.length && !t.changed.length)
  return ops
}

const withoutKeys = (row, keys) => Object.fromEntries(Object.entries(row).filter(([k]) => !keys.includes(k)))

// Put everything back. Returns { ok: true } or { ok: false, reason }.
export async function applyUndo(supabase, ops) {
  const A = ops.assignments
  // 1. the double-booking rule, for everyone who is going back onto an event
  const leaving = new Set([...A.created.map(r => r.id), ...A.changed.map(c => c.after.id)])
  const returning = [
    ...A.deleted.filter(r => r.staff_id && r.event_id).map(r => ({ staff: r.staff_id, event: r.event_id })),
    ...A.changed.filter(c => c.before.staff_id && c.before.event_id && c.before.staff_id !== c.after.staff_id).map(c => ({ staff: c.before.staff_id, event: c.before.event_id })),
  ]
  for (const r of returning) {
    const g = await canAssign(r.staff, r.event, { ignoreAssignmentIds: [...leaving] })
    if (!g.ok) return { ok: false, reason: `${g.reason || 'Double-booked'}. Nothing was undone` }
  }

  const problems = []
  const run = async (label, p) => { const { error } = await p; if (error) { console.error('undo failed:', label, error); problems.push(label) } }

  // 2. restore first (so a failure never leaves the person nowhere), then remove what the change created
  for (const r of ops.tourPositions.deleted) await run('tour position', supabase.from('tour_positions').insert([r]))
  for (const r of A.deleted) await run('assignment', supabase.from('staff_assignments').insert([r]))
  for (const c of A.changed) await run('assignment', supabase.from('staff_assignments').update(withoutKeys(c.before, ['id', 'created_at'])).eq('id', c.before.id))
  // Segments the change created go first (they would clash with the restored ones on trip + seq), then trips come back before
  // their segments (a segment needs its trip); a deleted trip's segments come back with it.
  if (ops.segments.created.length) await run('trip segment', supabase.from('trip_segments').delete().in('id', ops.segments.created.map(r => r.id)))
  for (const r of ops.trips.deleted) await run('trip', supabase.from('trips').insert([r]))
  for (const c of ops.trips.changed) await run('trip', supabase.from('trips').update(withoutKeys(c.before, ['id', 'created_at'])).eq('id', c.before.id))
  for (const r of ops.segments.deleted) await run('trip segment', supabase.from('trip_segments').insert([r]))
  for (const r of ops.costs.deleted) await run('trip cost', supabase.from('trip_costs').insert([r]))
  for (const c of ops.costs.changed) await run('trip cost', supabase.from('trip_costs').update(withoutKeys(c.before, ['id', 'created_at'])).eq('id', c.before.id))
  for (const c of ops.segments.changed) await run('trip segment', supabase.from('trip_segments').update(withoutKeys(c.before, ['id', 'created_at'])).eq('id', c.before.id))
  if (ops.costs.created.length) await run('trip cost', supabase.from('trip_costs').delete().in('id', ops.costs.created.map(r => r.id)))
  for (const r of ops.travelers.deleted) await run('traveler', supabase.from('event_travelers').insert([r]))
  for (const c of ops.travelers.changed) await run('traveler', supabase.from('event_travelers').update(withoutKeys(c.before, ['id', 'created_at'])).eq('id', c.before.id))
  if (ops.travelers.created.length) await run('traveler', supabase.from('event_travelers').delete().in('id', ops.travelers.created.map(r => r.id)))
  for (const r of ops.rooms.deleted) await run('room', supabase.from('event_hotel_rooms').insert([r]))
  for (const c of ops.rooms.changed) await run('room', supabase.from('event_hotel_rooms').update(withoutKeys(c.before, ['id', 'created_at'])).eq('id', c.before.id))
  if (ops.rooms.created.length) await run('room', supabase.from('event_hotel_rooms').delete().in('id', ops.rooms.created.map(r => r.id)))
  if (ops.legs.created.length) await run('ride', supabase.from('ground_legs').delete().in('id', ops.legs.created.map(r => r.id)))
  for (const r of ops.legs.deleted) await run('ride', supabase.from('ground_legs').insert([r]))
  for (const c of ops.legs.changed) await run('ride', supabase.from('ground_legs').update(withoutKeys(c.before, ['id', 'created_at'])).eq('id', c.before.id))
  for (const r of ops.files.deleted) await run('receipt', supabase.from('trip_files').insert([r]))
  if (ops.files.created.length) {
    await run('receipt', supabase.from('trip_files').delete().in('id', ops.files.created.map(r => r.id)))
    await removeUnusedReceipts(supabase, ops.files.created.map(r => r.storage_path)).catch(e => console.error('undo: receipt file not removed:', e.message))
  }
  if (ops.trips.created.length) await run('trip', supabase.from('trips').delete().in('id', ops.trips.created.map(r => r.id)))
  if (A.created.length) await run('assignment', supabase.from('staff_assignments').delete().in('id', A.created.map(r => r.id)))
  if (ops.tourPositions.created.length) await run('tour position', supabase.from('tour_positions').delete().in('id', ops.tourPositions.created.map(r => r.id)))
  for (const c of ops.tourPositions.changed) await run('tour position', supabase.from('tour_positions').update(withoutKeys(c.before, ['id', 'created_at'])).eq('id', c.before.id))

  return problems.length ? { ok: false, reason: `Undo only partly worked (${[...new Set(problems)].join(', ')}). Please check` } : { ok: true }
}
