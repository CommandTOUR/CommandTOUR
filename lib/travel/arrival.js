// Arrival days. Pure functions: no database access.
//
// The app stores the real arrive date. The day offset is only how it is chosen and shown: "Same Day", "+1 Day" relative to the
// departure date, and "11:05 AM +1" next to an arrival time. Nothing here ever adds a day on its own: an arrival that reads earlier
// than its departure only produces a hint (a flight east across the date line really can land earlier on the same date).

export const ARRIVAL_OFFSETS = [0, 1, 2, -1]
const DAY = 86400000
const at = (date) => { const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(date || ''); return m ? Date.UTC(+m[1], +m[2] - 1, +m[3]) : null }
const clock = (t) => { const m = /^(\d{1,2}):(\d{2})/.exec(t || ''); return m ? +m[1] * 60 + +m[2] : null }
const filled = (v) => v !== null && v !== undefined && String(v).trim() !== ''

export function addDays(date, n) {
  const t = at(date)
  return t === null ? null : new Date(t + n * DAY).toISOString().slice(0, 10)
}
// Whole days from departing to arriving; null unless both dates are known
export function dayOffset(departDate, arriveDate) {
  const a = at(departDate), b = at(arriveDate)
  return a === null || b === null ? null : Math.round((b - a) / DAY)
}
// The words in the "Arrives" menu
export function offsetChoiceLabel(n) {
  if (!n) return 'Same Day'
  return `${n > 0 ? '+' : '\u2212'}${Math.abs(n)} ${Math.abs(n) === 1 ? 'Day' : 'Days'}`
}
// The mark beside an arrival time: "+1", "+2", "\u22121", and nothing for the same day or an unknown one
export const offsetMark = (n) => (!n ? '' : `${n > 0 ? '+' : '\u2212'}${Math.abs(n)}`)
export const withOffset = (timeText, n) => [timeText, timeText ? offsetMark(n) : ''].filter(Boolean).join(' ')

// The hint rule: set to the same day, yet the arrival time reads earlier than the departure time
export function arrivesEarlier(departTime, arriveTime, offset) {
  const d = clock(departTime), a = clock(arriveTime)
  return !offset && d !== null && a !== null && a < d
}

// What "Add Flight Times" writes for one segment.
//   input { depart_date, depart_time, arrive_time, offset }   offset: the "Arrives" choice, or null when the menu was not touched
// Only blank fields are filled. The arrive date is written when a choice was made, or, if the segment has none, as the same day the menu
// shows, once there is an arrival time to go with it (or the arrive date is the only thing missing). Never without a departure date.
export function quickAddPatch(segment, input) {
  const patch = {}
  for (const k of ['depart_date', 'depart_time', 'arrive_time']) if (!filled(segment[k]) && filled(input[k])) patch[k] = input[k]
  const depart = segment.depart_date || patch.depart_date
  if (!depart) return patch
  const chosen = input.offset !== null && input.offset !== undefined
  if (chosen) {
    const date = addDays(depart, input.offset)
    if (date !== segment.arrive_date) patch.arrive_date = date
  } else if (!filled(segment.arrive_date)) {
    const onlyDateMissing = ['depart_date', 'depart_time', 'arrive_time'].every(k => filled(segment[k]))
    if (patch.arrive_time || (filled(segment.arrive_time) && (Object.keys(patch).length || onlyDateMissing))) patch.arrive_date = depart
  }
  return patch
}

// ── the trip form ──
// Changing the departure date moves the arrival with it, keeping the same number of days
export function moveDeparture(segment, departDate) {
  const offset = dayOffset(segment.depart_date, segment.arrive_date)
  return { ...segment, depart_date: departDate, arrive_date: offset !== null && departDate ? addDays(departDate, offset) : segment.arrive_date }
}
// On save: a segment with a departure date and an arrival time but no arrive date arrives the day the menu shows, the same day
export const withArrivalDate = (segment) => (!filled(segment.arrive_date) && filled(segment.depart_date) && filled(segment.arrive_time) ? { ...segment, arrive_date: segment.depart_date } : segment)
