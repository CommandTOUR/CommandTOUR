import test from 'node:test'
import assert from 'node:assert/strict'
import { missingInfo, segmentGaps } from './missing.js'
import { computeTraveler, computePerDiem, estimateLabel, MEALS } from './perDiem.js'
import { fillSegmentTimes, TRIP_MODES } from './trips.js'

const full = { depart_date: '2027-01-04', depart_time: '09:00', arrive_date: '2027-01-04', arrive_time: '15:00' }
const seg = (o = {}) => ({ airline: 'Delta', ...full, ...o })
const trip = (o = {}) => ({ id: 't', direction: 'in', mode: 'flying', status: 'booked', segments: [seg()], needs_rework: false, ...o })
const labels = (t) => missingInfo(t).map(m => m.label)

// ── the rule ──
test('Flying and Rail: a complete trip is missing nothing', () => {
  for (const mode of ['flying', 'rail']) assert.deepEqual(labels(trip({ mode, segments: [seg(), seg()] })), [])
})
test('Flying and Rail with no segments at all', () => {
  assert.deepEqual(labels(trip({ segments: [] })), ['Missing Flight Segments'])
  assert.deepEqual(labels(trip({ mode: 'rail', segments: [] })), ['Missing Train Segments'])
  assert.deepEqual(missingInfo(trip({ segments: [] })), [{ segment: null, field: null, label: 'Missing Flight Segments' }])
})
test('each of the four fields is required on every segment, and each is named with its segment number', () => {
  for (const [key, name] of [['depart_date', 'Depart Date'], ['depart_time', 'Depart Time'], ['arrive_date', 'Arrive Date'], ['arrive_time', 'Arrive Time']]) {
    for (const empty of [null, undefined, '']) assert.deepEqual(labels(trip({ segments: [seg(), seg({ [key]: empty })] })), [`Missing ${name} On Segment 2`])
  }
})
test('partial segments list every gap in order, only for the segments that have one', () => {
  const t = trip({ segments: [seg({ arrive_time: null }), seg(), seg({ depart_time: null, arrive_date: null })] })
  assert.deepEqual(labels(t), ['Missing Arrive Time On Segment 1', 'Missing Depart Time On Segment 3', 'Missing Arrive Date On Segment 3'])
  assert.deepEqual(missingInfo(t)[0], { segment: 1, field: 'arrive_time', label: 'Missing Arrive Time On Segment 1' })
  assert.deepEqual(segmentGaps(t.segments[2]).map(f => f.key), ['depart_time', 'arrive_date'])
  assert.deepEqual(segmentGaps(seg()), [])
})
test('airline, airports and confirmation are not required', () => {
  assert.deepEqual(labels(trip({ confirmation: null, segments: [{ ...full }] })), [])
})
test('a trip with no mode is treated as Flying', () => {
  assert.deepEqual(labels(trip({ mode: null, segments: [] })), ['Missing Flight Segments'])
})
test('Driving and Carpool need a depart date and an arrive date, not times', () => {
  for (const mode of ['driving', 'carpool']) {
    assert.deepEqual(labels(trip({ mode, segments: [] })), ['Missing Depart Date', 'Missing Arrive Date'])
    assert.deepEqual(labels(trip({ mode, segments: [], depart_date: '2027-01-04' })), ['Missing Arrive Date'])
    assert.deepEqual(labels(trip({ mode, segments: [], arrive_date: '2027-01-04' })), ['Missing Depart Date'])
    assert.deepEqual(labels(trip({ mode, segments: [], depart_date: '2027-01-04', arrive_date: '2027-01-04' })), [])
  }
})
test('Books Own and Other require nothing', () => {
  for (const mode of ['books_own', 'other']) assert.deepEqual(labels(trip({ mode, segments: [] })), [])
})
test('cancelled trips are never flagged, in any mode', () => {
  for (const m of TRIP_MODES) assert.deepEqual(labels(trip({ mode: m.value, status: 'cancelled', segments: [] })), [])
  assert.deepEqual(labels(trip({ status: 'cancelled', segments: [seg({ depart_time: null })] })), [])
})
test('empty Hold rows, trips waiting on rework and no trip at all are not flagged; a Hold trip with a segment is', () => {
  assert.deepEqual(labels(trip({ status: 'hold', segments: [] })), [])
  assert.deepEqual(labels(trip({ needs_rework: true, segments: [] })), [])
  assert.deepEqual(missingInfo(null), [])
  assert.deepEqual(labels(trip({ status: 'hold', segments: [seg({ depart_time: null })] })), ['Missing Depart Time On Segment 1'])
})

// ── quick add write ──
function fakeDb(found = true) {
  const calls = []
  const from = (table) => {
    const q = { table, eq: [] }
    const chain = { update: (p) => { q.patch = p; calls.push(q); return chain }, eq: (k, v) => { q.eq.push([k, v]); return chain }, select: () => chain, then: (r) => r({ data: found ? [{ id: 's1' }] : [], error: null }) }
    return chain
  }
  return { from, calls }
}
test('quick add writes only the values typed, on that one segment', async () => {
  const db = fakeDb()
  assert.equal(await fillSegmentTimes(db, 't1', 's1', { depart_time: '09:00', arrive_time: '', airline: 'no' }), 1)
  assert.deepEqual(db.calls[0], { table: 'trip_segments', eq: [['id', 's1'], ['trip_id', 't1']], patch: { depart_time: '09:00' } })
  assert.equal(db.calls[1].table, 'trips')
})
test('quick add with nothing typed writes nothing; a segment that is gone is an error', async () => {
  const db = fakeDb()
  assert.equal(await fillSegmentTimes(db, 't1', 's1', { depart_time: '' }), 0)
  assert.equal(db.calls.length, 0)
  await assert.rejects(fillSegmentTimes(fakeDb(false), 't1', 'gone', { depart_time: '09:00' }), /that segment changed/)
})

// ── per diem with missing times ──
const rates = { breakfast_rate: 10, lunch_rate: 20, dinner_rate: 30 }
const times = { breakfast: '07:00', lunch: '12:00', dinner: '18:00' }
const event = { load_in_date: '2027-01-02', load_out_date: '2027-01-08' }
const inTrip = (o) => trip({ id: 'in', direction: 'in', segments: [seg(o)] })
const outTrip = (o) => trip({ id: 'out', direction: 'out', segments: [seg({ depart_date: '2027-01-06', depart_time: '10:00', arrive_date: '2027-01-06', arrive_time: '13:00', ...o })] })
const run = (trips, traveler = {}, ev = event) => computeTraveler({ traveler: { staff_id: 'a', ...traveler }, trips, event: ev, rates, mealTimes: times })
const owed = (r, date) => MEALS.filter(m => r.days.find(d => d.date === date).meals[m].owed)

test('complete times: exact, not estimated, no tag', () => {
  const r = run([inTrip(), outTrip()])
  assert.deepEqual([r.estimated, r.fromEventDates, r.missingTimes, r.unknown, r.startSource, r.endSource, estimateLabel(r)], [false, false, false, false, 'trip', 'trip', ''])
})
test('a missing depart time counts the whole first day and is estimated', () => {
  const r = run([inTrip({ depart_time: null }), outTrip()])
  assert.equal(r.start, '2027-01-04T00:00')
  assert.deepEqual(owed(r, '2027-01-04'), ['breakfast', 'lunch', 'dinner'])
  assert.deepEqual([r.estimated, r.fromEventDates, r.missingTimes, r.startSource, r.endSource], [true, false, true, 'no_time', 'trip'])
  assert.equal(estimateLabel(r), 'Estimated: Travel Times Missing')
})
test('a missing arrive time at the end counts the whole last day and is estimated', () => {
  const r = run([inTrip(), outTrip({ arrive_time: '' })])
  assert.equal(r.end, '2027-01-06T23:59')
  assert.deepEqual(owed(r, '2027-01-06'), ['breakfast', 'lunch', 'dinner'])
  assert.deepEqual([r.estimated, r.endSource], [true, 'no_time'])
})
test('times that do not change the amount leave the row exact (arrival on the way in, departure on the way out)', () => {
  const r = run([inTrip({ arrive_time: null }), outTrip({ depart_time: null })])
  assert.equal(r.estimated, false)
})
test('with an extra day the end is set by rule, so a missing arrive time does not matter', () => {
  const r = run([inTrip(), outTrip({ arrive_time: null })], { extra_day: true })
  assert.deepEqual([r.end, r.estimated, r.endSource], ['2027-01-07T23:59', false, 'extra'])
})
test('a missing date still falls back to the event date, with the matching tag', () => {
  const r = run([inTrip({ depart_date: null }), outTrip()])
  assert.deepEqual([r.start, r.startSource, estimateLabel(r)], ['2027-01-02T00:00', 'event', 'Estimated From Event Dates'])
  const both = run([inTrip({ depart_date: null }), outTrip({ arrive_time: null })])
  assert.equal(estimateLabel(both), 'Estimated: Event Dates And Missing Times')
})
test('driving with dates and no times is estimated', () => {
  const drive = (direction, date) => trip({ id: direction, direction, mode: 'driving', segments: [], depart_date: date, arrive_date: date })
  const r = run([drive('in', '2027-01-04'), drive('out', '2027-01-06')])
  assert.deepEqual([r.estimated, r.missingTimes, r.days.length, r.total], [true, true, 3, 180])
})
test('no segments, no dates anywhere: nothing crashes and the amount is unknown, not zero dollars exact', () => {
  const r = run([trip({ segments: [] })], {}, { load_in_date: null, load_out_date: null })
  assert.deepEqual([r.unknown, r.estimated, r.days.length, r.total], [true, true, 0, 0])
  assert.equal(run([], { extra_day: true }, {}).unknown, true)
  assert.equal(run([trip({ segments: [{}] })], {}, undefined).days.length, 7)
})
test('the total says when any row is estimated', () => {
  const trips = new Map([['a', [inTrip(), outTrip()]], ['b', [inTrip({ depart_time: null }), outTrip()]]])
  const one = computePerDiem({ travelers: [{ staff_id: 'a' }], tripsByStaff: trips, event, rates, mealTimes: times })
  const two = computePerDiem({ travelers: [{ staff_id: 'a' }, { staff_id: 'b' }], tripsByStaff: trips, event, rates, mealTimes: times })
  assert.deepEqual([one.estimated, two.estimated], [false, true])
})
