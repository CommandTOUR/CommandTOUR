// Check a model response against the expected shape before anything uses it. Pure.
// Wrong structure fails the import. A single bad value (an impossible date, a time that is not a time) becomes null and is reported,
// so it shows up on the review screen as a blank to fill in.
import { DOCUMENT_TYPES, IMPORT_MODES, IMPORT_TRIP_TYPES } from './schema.js'

// the structured-output docs say enum values may come back in a different letter case
const oneOf = (list, v) => (typeof v === 'string' ? list.find(x => x === v.toLowerCase()) || null : null)
const isObject = (v) => !!v && typeof v === 'object' && !Array.isArray(v)
const str = (v, max = 120) => (typeof v === 'string' && v.trim() ? v.trim().slice(0, max) : null)

export function validDate(v) {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(v || '')
  if (!m) return false
  const d = new Date(Date.UTC(+m[1], +m[2] - 1, +m[3]))
  return d.getUTCFullYear() === +m[1] && d.getUTCMonth() === +m[2] - 1 && d.getUTCDate() === +m[3]
}
export const validTime = (v) => /^([01]\d|2[0-3]):[0-5]\d$/.test(v || '')

export function validateExtraction(raw) {
  const fail = (why) => ({ ok: false, error: why, value: null, problems: [] })
  if (!isObject(raw)) return fail('The answer was not an object.')
  const documentType = oneOf(DOCUMENT_TYPES, raw.document_type)
  if (!documentType) return fail('Unknown document type.')
  if (!Array.isArray(raw.passengers) || !Array.isArray(raw.trips)) return fail('Passengers and trips must be lists.')
  if (raw.passengers.length > 40 || raw.trips.length > 20) return fail('Too many passengers or trips for one document.')

  const problems = []
  const checked = (value, ok, label) => {
    const v = str(value)
    if (v === null) return null
    if (ok(v)) return v
    problems.push(`${label} "${v}" was not understood and was left blank.`)
    return null
  }
  const amount = (v, label) => {
    if (v === null || v === undefined) return null
    if (typeof v === 'number' && Number.isFinite(v) && v >= 0 && v < 1000000) return Math.round(v * 100) / 100
    problems.push(`${label} was not a valid amount and was left blank.`)
    return null
  }

  const passengers = []
  for (const p of raw.passengers) {
    if (!isObject(p)) return fail('A passenger was not an object.')
    const name = str(p.name)
    if (name) passengers.push({ name, fare: amount(p.fare, `The fare for ${name}`) })
  }

  const trips = []
  for (const t of raw.trips) {
    if (!isObject(t) || !Array.isArray(t.segments)) return fail('A trip had no list of segments.')
    if (t.segments.length > 12) return fail('Too many segments in one trip.')
    const segments = []
    for (const s of t.segments) {
      if (!isObject(s)) return fail('A segment was not an object.')
      const airport = (v, label) => checked(typeof v === 'string' ? v.toUpperCase() : v, (x) => /^[A-Z]{3}$/.test(x), label)
      segments.push({
        airline: str(s.airline, 60), flight_number: str(s.flight_number, 12),
        from_airport: airport(s.from_airport, 'Airport'), to_airport: airport(s.to_airport, 'Airport'),
        depart_date: checked(s.depart_date, validDate, 'Date'), depart_time: checked(s.depart_time, validTime, 'Time'),
        arrive_date: checked(s.arrive_date, validDate, 'Date'), arrive_time: checked(s.arrive_time, validTime, 'Time'),
        confirmation: str(s.confirmation, 40),
      })
    }
    if (segments.length) trips.push({ mode: oneOf(IMPORT_MODES, t.mode) || 'other', passenger_names: (Array.isArray(t.passenger_names) ? t.passenger_names : []).map(n => str(n)).filter(Boolean), segments })
  }

  return {
    ok: true, error: null, problems,
    value: {
      document_type: documentType,
      trip_type: oneOf(IMPORT_TRIP_TYPES, raw.trip_type),
      confirmation: str(raw.confirmation, 40),
      total_fare: amount(raw.total_fare, 'The total fare'),
      currency: str(raw.currency, 3)?.toUpperCase() || null,
      passengers, trips,
    },
  }
}
