import test from 'node:test'
import assert from 'node:assert/strict'
import { addDays, dayOffset, offsetChoiceLabel, offsetMark, withOffset, arrivesEarlier, quickAddPatch, moveDeparture, withArrivalDate, ARRIVAL_OFFSETS } from './arrival.js'
import { tripDayOffset, tripDate } from './trips.js'
import { computeTraveler, MEALS } from './perDiem.js'
import { roomDates, nightsBetween } from './hotelCost.js'
import { missingInfo } from './missing.js'

const MINUS = '\u2212'
// ── offsets ──
test('the day offset is whole calendar days between the two dates, across months, years and clock changes', () => {
  assert.equal(dayOffset('2027-01-05', '2027-01-05'), 0)
  assert.equal(dayOffset('2027-01-31', '2027-02-01'), 1)
  assert.equal(dayOffset('2027-12-31', '2028-01-02'), 2)
  assert.equal(dayOffset('2027-03-14', '2027-03-15'), 1)
  assert.equal(dayOffset('2027-01-05', '2027-01-04'), -1)
  for (const [a, b] of [[null, '2027-01-05'], ['2027-01-05', ''], [undefined, undefined]]) assert.equal(dayOffset(a, b), null)
})
test('choosing an offset gives the stored arrive date', () => {
  assert.deepEqual(ARRIVAL_OFFSETS.map(n => addDays('2027-12-31', n)), ['2027-12-31', '2028-01-01', '2028-01-02', '2027-12-30'])
  assert.equal(addDays('2028-02-28', 1), '2028-02-29')
  assert.equal(addDays(null, 1), null)
})
test('menu words and the mark beside a time', () => {
  assert.deepEqual(ARRIVAL_OFFSETS.map(offsetChoiceLabel), ['Same Day', '+1 Day', '+2 Days', `${MINUS}1 Day`])
  assert.equal(offsetChoiceLabel(3), '+3 Days')
  assert.deepEqual([1, 2, -1, 0, null].map(offsetMark), ['+1', '+2', `${MINUS}1`, '', ''])
  assert.equal(withOffset('11:05 AM', 1), '11:05 AM +1')
  assert.equal(withOffset('8:15 AM', -1), `8:15 AM ${MINUS}1`)
  assert.equal(withOffset('8:15 AM', 0), '8:15 AM')
  assert.equal(withOffset('', 1), '')
})
test('a trip shows the days from its first departure to its final arrival', () => {
  const seg = (d, a) => ({ depart_date: d, arrive_date: a })
  assert.equal(tripDayOffset({ mode: 'flying', segments: [seg('2027-01-04', '2027-01-04'), seg('2027-01-05', '2027-01-05')] }), 1)
  assert.equal(tripDayOffset({ mode: 'flying', segments: [seg('2027-01-04', null)] }), null)
  assert.equal(tripDayOffset({ mode: 'driving', depart_date: '2027-01-04', arrive_date: '2027-01-06' }), 2)
})

// ── the hint ──
test('the hint appears only for the same day with an arrival time earlier than the departure time', () => {
  assert.equal(arrivesEarlier('23:00', '06:20', 0), true)
  assert.equal(arrivesEarlier('23:00:00', '06:20:00', null), true) // the menu not touched and no arrive date reads Same Day
  assert.equal(arrivesEarlier('06:00', '23:00', 0), false)
  assert.equal(arrivesEarlier('09:00', '09:00', 0), false)
  for (const offset of [1, 2, -1]) assert.equal(arrivesEarlier('23:00', '06:20', offset), false)
  assert.equal(arrivesEarlier('', '06:20', 0), false)
  assert.equal(arrivesEarlier('23:00', null, 0), false)
})

// ── quick add ──
const blank = { depart_date: '2027-01-05', depart_time: null, arrive_date: null, arrive_time: null }
const input = (o = {}) => ({ depart_date: '', depart_time: '', arrive_time: '', offset: null, ...o })
test('both times with the menu untouched: the arrival is the same day', () => {
  assert.deepEqual(quickAddPatch(blank, input({ depart_time: '09:00', arrive_time: '11:05' })), { depart_time: '09:00', arrive_time: '11:05', arrive_date: '2027-01-05' })
})
test('an earlier arrival time is never moved to another day on its own', () => {
  assert.equal(quickAddPatch(blank, input({ depart_time: '23:00', arrive_time: '06:20' })).arrive_date, '2027-01-05')
})
test('+1, +2 and -1 set the real arrive date', () => {
  for (const [offset, date] of [[1, '2027-01-06'], [2, '2027-01-07'], [-1, '2027-01-04']]) assert.equal(quickAddPatch(blank, input({ arrive_time: '06:20', offset })).arrive_date, date)
})
test('only a departure time: the arrival day is not filled in yet', () => {
  assert.deepEqual(quickAddPatch(blank, input({ depart_time: '09:00' })), { depart_time: '09:00' })
})
test('nothing entered writes nothing', () => {
  assert.deepEqual(quickAddPatch(blank, input()), {})
  assert.deepEqual(quickAddPatch({ ...blank, arrive_time: '11:05' }, input()), {})
})
test('a saved arrive date is kept unless the menu is changed', () => {
  const s = { ...blank, arrive_date: '2027-01-06' }
  assert.deepEqual(quickAddPatch(s, input({ arrive_time: '06:20' })), { arrive_time: '06:20' })
  assert.deepEqual(quickAddPatch(s, input({ arrive_time: '06:20', offset: 2 })), { arrive_time: '06:20', arrive_date: '2027-01-07' })
  assert.deepEqual(quickAddPatch(s, input({ offset: 1 })), {})
})
test('a saved time is never overwritten', () => {
  const s = { ...blank, depart_time: '08:00' }
  assert.deepEqual(quickAddPatch(s, input({ depart_time: '10:00', arrive_time: '11:05' })), { arrive_time: '11:05', arrive_date: '2027-01-05' })
})
test('only the arrive date missing: saving takes the day the menu shows', () => {
  const s = { depart_date: '2027-01-05', depart_time: '09:00', arrive_date: null, arrive_time: '11:05' }
  assert.deepEqual(quickAddPatch(s, input()), { arrive_date: '2027-01-05' })
  assert.deepEqual(quickAddPatch(s, input({ offset: 1 })), { arrive_date: '2027-01-06' })
})
test('a segment with no date: no date is invented, and the picked one drives the arrival', () => {
  const s = { depart_date: null, depart_time: null, arrive_date: null, arrive_time: null }
  assert.deepEqual(quickAddPatch(s, input({ depart_time: '09:00', arrive_time: '11:05', offset: 1 })), { depart_time: '09:00', arrive_time: '11:05' })
  assert.deepEqual(quickAddPatch(s, input({ depart_date: '2027-01-05', depart_time: '09:00', arrive_time: '11:05' })), { depart_date: '2027-01-05', depart_time: '09:00', arrive_time: '11:05', arrive_date: '2027-01-05' })
  assert.deepEqual(quickAddPatch({ ...s, arrive_date: '2027-01-06' }, input({ depart_date: '2027-01-05' })), { depart_date: '2027-01-05' })
})
test('once the patch is saved nothing is missing', () => {
  const trip = (s) => ({ status: 'booked', direction: 'in', mode: 'flying', segments: [s] })
  const done = { ...blank, ...quickAddPatch(blank, input({ depart_time: '09:00', arrive_time: '11:05' })) }
  assert.deepEqual(missingInfo(trip(done)), [])
})

// ── the trip form ──
test('moving the departure date keeps the number of days', () => {
  assert.equal(moveDeparture({ depart_date: '2027-01-05', arrive_date: '2027-01-06' }, '2027-02-27').arrive_date, '2027-02-28')
  assert.equal(moveDeparture({ depart_date: '2027-01-05', arrive_date: '2027-01-04' }, '2027-03-01').arrive_date, '2027-02-28')
  assert.equal(moveDeparture({ depart_date: '', arrive_date: '2027-01-06' }, '2027-01-05').arrive_date, '2027-01-06')
  assert.equal(moveDeparture({ depart_date: '2027-01-05', arrive_date: '2027-01-06' }, '').arrive_date, '2027-01-06')
  assert.equal(moveDeparture({ depart_date: '', arrive_date: '' }, '2027-01-05').arrive_date, '')
})
test('saving the form dates an arrival time with the same day, and only then', () => {
  assert.equal(withArrivalDate({ depart_date: '2027-01-05', arrive_date: '', arrive_time: '11:05' }).arrive_date, '2027-01-05')
  assert.equal(withArrivalDate({ depart_date: '2027-01-05', arrive_date: '2027-01-07', arrive_time: '11:05' }).arrive_date, '2027-01-07')
  assert.equal(withArrivalDate({ depart_date: '2027-01-05', arrive_date: '', arrive_time: '' }).arrive_date, '')
  assert.equal(withArrivalDate({ depart_date: '', arrive_date: '', arrive_time: '11:05' }).arrive_date, '')
})

// ── per diem and hotel use the stored arrive date ──
const rates = { breakfast_rate: 10, lunch_rate: 20, dinner_rate: 30 }
const times = { breakfast: '07:00', lunch: '12:00', dinner: '18:00' }
const event = { load_in_date: '2027-01-01', load_out_date: '2027-01-12' }
const flight = (direction, departDate, offset, departTime, arriveTime) => ({ id: direction, direction, status: 'booked', mode: 'flying', needs_rework: false,
  segments: [{ depart_date: departDate, depart_time: departTime, arrive_date: addDays(departDate, offset), arrive_time: arriveTime }] })
const perDiem = (trips) => computeTraveler({ traveler: { staff_id: 'a' }, trips, event, rates, mealTimes: times })
const owedOn = (r, date) => MEALS.filter(m => r.days.find(d => d.date === date)?.meals[m].owed)
for (const [offset, arrive] of [[1, '2027-01-07'], [2, '2027-01-08'], [-1, '2027-01-05']]) {
  test(`a ${offset > 0 ? '+' : ''}${offset} flight home: per diem runs to the stored arrive date`, () => {
    const r = perDiem([flight('in', '2027-01-03', 0, '05:00', '08:00'), flight('out', '2027-01-06', offset, '20:00', '13:00')])
    assert.equal(r.end, `${arrive}T13:00`)
    assert.equal(r.endOffset, offset)
    assert.equal(r.days[r.days.length - 1].date, arrive)
    assert.deepEqual(owedOn(r, arrive), ['breakfast', 'lunch'])
    assert.equal(r.estimated, false)
  })
  test(`a ${offset > 0 ? '+' : ''}${offset} flight in: the hotel checks in on the stored arrive date, and checks out on the departure date`, () => {
    const inbound = flight('in', '2027-01-03', offset, '20:00', '06:20'), outbound = flight('out', '2027-01-10', offset, '20:00', '06:20')
    const d = roomDates({}, [inbound, outbound], {})
    assert.equal(d.checkIn, addDays('2027-01-03', offset))
    assert.equal(tripDate(inbound), d.checkIn)
    assert.equal(d.checkOut, '2027-01-10')
    assert.equal(nightsBetween(d.checkIn, d.checkOut), 7 - offset)
  })
}
test('a flight in keeps per diem starting at the departure, whatever day it lands', () => {
  for (const offset of [1, 2, -1]) assert.equal(perDiem([flight('in', '2027-01-03', offset, '20:00', '06:20')]).start, '2027-01-03T20:00')
})
