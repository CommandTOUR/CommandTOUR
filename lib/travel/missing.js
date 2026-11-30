// What a trip is still missing. Pure functions: no database access. THE one place that decides.
//
//   Flying and Rail:       no segments at all, or any segment without a depart date, depart time, arrive date or arrive time.
//   Driving and Carpool:   no depart date or no arrive date.
//   Books Own and Other:   nothing is required.
// Only live trips are judged (lib/travel/trips.js isLive): cancelled trips, empty Hold rows and trips waiting on rework are never flagged.
import { isLive, showsSegments } from './trips.js'

export const SEGMENT_FIELDS = [
  { key: 'depart_date', label: 'Depart Date' }, { key: 'depart_time', label: 'Depart Time' },
  { key: 'arrive_date', label: 'Arrive Date' }, { key: 'arrive_time', label: 'Arrive Time' },
]
const DRIVE_FIELDS = SEGMENT_FIELDS.filter(f => f.key.endsWith('_date'))
const blank = (v) => v === null || v === undefined || String(v).trim() === ''

// The required fields this segment has no value for, in the order they are asked for
export const segmentGaps = (segment) => SEGMENT_FIELDS.filter(f => blank(segment?.[f.key]))

// Returns [{ segment: 1-based number | null, field: column | null, label }]. An empty list means nothing is missing.
export function missingInfo(trip) {
  if (!isLive(trip)) return []
  const mode = trip.mode || 'flying'
  if (showsSegments(mode)) {
    const segments = trip.segments || []
    if (!segments.length) return [{ segment: null, field: null, label: mode === 'rail' ? 'Missing Train Segments' : 'Missing Flight Segments' }]
    return segments.flatMap((s, i) => segmentGaps(s).map(f => ({ segment: i + 1, field: f.key, label: `Missing ${f.label} On Segment ${i + 1}` })))
  }
  if (mode === 'driving' || mode === 'carpool') return DRIVE_FIELDS.filter(f => blank(trip[f.key])).map(f => ({ segment: null, field: f.key, label: `Missing ${f.label}` }))
  return []
}
