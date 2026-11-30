// Per diem. Pure functions: no database access.
//
// For each eligible traveler:
//   Travel Start = earliest departure (date and time) among their To trips.
//   Travel End   = latest arrival (date and time) among their From trips; an extra day pushes it to the end of the next day.
//   (Departure and arrival come from lib/travel/trips.js tripEnds: segments for Flying and Rail, the trip's own dates otherwise.)
//   When a date is missing, the event's load-in date (start) or load-out date (end) is used instead.
//   When a time is missing, the whole day is counted: 00:00 for the start, 23:59 for the end.
//   Either one tags the row Estimated, because the amount rests on an assumption. (With an extra day the end is 23:59 by rule, so the
//   arrival time does not matter.)
// A meal on a day is OWED when start <= (that day at the meal time) AND end >= (that day at the meal time)
// AND that meal is not marked provided for that date. The amount is that meal's rate.
import { isLive, tripEnds, tripDayOffset } from './trips.js'
import { addDays } from './arrival.js'

export const MEALS = ['breakfast', 'lunch', 'dinner']
export const DEFAULT_MEAL_TIMES = { breakfast: '07:00', lunch: '12:00', dinner: '18:00' }
const num = (v) => { const n = Number(v); return Number.isFinite(n) ? n : 0 }
const round2 = (n) => Math.round((n + Number.EPSILON) * 100) / 100
const hm = (t) => (t ? String(t).slice(0, 5) : '')

export function daysBetween(startDate, endDate) {
  const out = []
  if (!startDate || !endDate || startDate > endDate) return out
  for (let d = startDate; d <= endDate && out.length < 400; d = addDays(d, 1)) out.push(d)
  return out
}

// trips: this person's trips for the event. Returns { start: 'YYYY-MM-DDTHH:MM' | null, end: ... | null, startTimeMissing, endTimeMissing }
export function travelWindow(trips, extraDay = false) {
  const live = (trips || []).filter(isLive)
  const points = (direction, dateKey, timeKey, wholeDay) => live.filter(t => t.direction === direction).map(t => ({ ...tripEnds(t), offset: tripDayOffset(t) })).filter(e => e[dateKey])
    .map(e => ({ at: `${e[dateKey]}T${hm(e[timeKey]) || wholeDay}`, timeMissing: !hm(e[timeKey]), offset: e.offset }))
    .sort((a, b) => a.at.localeCompare(b.at))
  const first = points('in', 'departDate', 'departTime', '00:00')[0]
  const last = points('out', 'arriveDate', 'arriveTime', '23:59').pop()
  let end = last?.at || null, endTimeMissing = !!last?.timeMissing
  if (end && extraDay) { end = `${addDays(end.slice(0, 10), 1)}T23:59`; endTimeMissing = false }
  return { start: first?.at || null, end, startTimeMissing: !!first?.timeMissing, endTimeMissing, endOffset: last?.offset || 0 }
}

//   traveler { staff_id, extra_day }, trips for that person, event { load_in_date, load_out_date },
//   rates { breakfast_rate, lunch_rate, dinner_rate }, mealTimes { breakfast, lunch, dinner }, provided Map date -> { breakfast_provided, ... }
export function computeTraveler({ traveler, trips, event, rates, mealTimes = DEFAULT_MEAL_TIMES, provided = new Map() }) {
  const w = travelWindow(trips, !!traveler.extra_day)
  let start = w.start, end = w.end
  if (!start) start = event?.load_in_date ? `${event.load_in_date}T00:00` : null
  if (!end) {
    end = event?.load_out_date ? `${event.load_out_date}T23:59` : null
    if (end && traveler.extra_day) end = `${addDays(end.slice(0, 10), 1)}T23:59`
  }
  const fromEventDates = !w.start || !w.end
  const missingTimes = w.startTimeMissing || w.endTimeMissing
  const times = { ...DEFAULT_MEAL_TIMES, ...(mealTimes || {}) }
  const days = (start && end ? daysBetween(start.slice(0, 10), end.slice(0, 10)) : []).map(date => {
    const row = provided.get(date) || {}
    const meals = {}
    let total = 0
    for (const m of MEALS) {
      const at = `${date}T${hm(times[m])}`
      const isProvided = !!row[`${m}_provided`]
      const owed = start <= at && end >= at && !isProvided
      const amount = owed ? num(rates?.[`${m}_rate`]) : 0
      meals[m] = { owed, provided: isProvided, amount }
      total += amount
    }
    return { date, meals, total: round2(total) }
  })
  // how each end should read: its own time, an event date standing in for it, or a trip date with no time
  const source = (own, timeMissing) => (!own ? 'event' : timeMissing ? 'no_time' : 'trip')
  return {
    staff_id: traveler.staff_id, start, end, days, total: round2(days.reduce((a, d) => a + d.total, 0)),
    estimated: fromEventDates || missingTimes, fromEventDates, missingTimes,
    unknown: !start || !end, // not even event dates to go on: there is no amount to show
    startSource: source(w.start, w.startTimeMissing),
    endSource: traveler.extra_day && end ? 'extra' : source(w.end, w.endTimeMissing),
    endOffset: !traveler.extra_day && source(w.end, w.endTimeMissing) === 'trip' ? w.endOffset : 0, // the "+1" beside the arrival time
  }
}

// The tag on an estimated row, saying what the estimate rests on ('' when the row is exact)
export function estimateLabel(row) {
  if (row.fromEventDates && row.missingTimes) return 'Estimated: Event Dates And Missing Times'
  if (row.fromEventDates) return 'Estimated From Event Dates'
  return row.missingTimes ? 'Estimated: Travel Times Missing' : ''
}

export function computePerDiem({ travelers, tripsByStaff, event, rates, mealTimes, provided }) {
  const rows = travelers.map(t => computeTraveler({ traveler: t, trips: tripsByStaff.get(t.staff_id) || [], event, rates, mealTimes, provided }))
  return { rows, total: round2(rows.reduce((a, r) => a + r.total, 0)), estimated: rows.some(r => r.estimated) }
}
