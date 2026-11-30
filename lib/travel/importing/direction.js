// Is a journey travel TO the event or FROM it, and does it fit the event's dates? Pure.
// airportCity(code) -> { city, state } | null
const DAY = 86400000
const at = (d) => (d ? Date.parse(`${d}T00:00:00Z`) : NaN)
const plain = (s) => String(s || '').toLowerCase().replace(/[^a-z]/g, '')
export const FAR_DAYS = 7

export const journeyEnds = (segments) => {
  const first = segments[0] || {}, last = segments[segments.length - 1] || {}
  return { from: first.from_airport || null, to: last.to_airport || null, departDate: first.depart_date || null, arriveDate: last.arrive_date || last.depart_date || null }
}

// Returns { direction: 'in' | 'out', sure: boolean }
export function detectDirection(segments, event, airportCity = () => null) {
  const j = journeyEnds(segments)
  const city = plain(event?.city)
  // states only rule a match out when both are short codes ("IL" and "IL"); a spelled-out name is not compared with a code
  const code2 = (s) => (plain(s).length === 2 ? plain(s) : '')
  const isEventCity = (code) => { const a = code && airportCity(code); const st = code2(event?.state); return !!a && !!city && plain(a.city) === city && (!st || !code2(a.state) || code2(a.state) === st) }
  const toEvent = isEventCity(j.to), fromEvent = isEventCity(j.from)
  if (toEvent !== fromEvent) return { direction: toEvent ? 'in' : 'out', sure: true }
  // no help from the airports (the event may be near, not in, an airport city): compare dates
  const loadIn = at(event?.load_in_date), loadOut = at(event?.load_out_date || event?.load_in_date)
  const intoGap = Math.abs(at(j.arriveDate) - loadIn), outGap = Math.abs(at(j.departDate) - loadOut)
  if (Number.isFinite(intoGap) && Number.isFinite(outGap) && intoGap !== outGap) return { direction: intoGap < outGap ? 'in' : 'out', sure: false }
  return { direction: 'in', sure: false }
}

// Directions for all of a person's journeys: when the guesses are unsure and collide, the earlier journey is To and the later From
export function directionsFor(journeys, event, airportCity) {
  const found = journeys.map(segments => detectDirection(segments, event, airportCity))
  if (journeys.length === 2 && found[0].direction === found[1].direction && !(found[0].sure && found[1].sure)) {
    const order = journeys.map((s, i) => ({ i, date: journeyEnds(s).departDate || '' }))
    if (order[0].date && order[1].date) order.sort((a, b) => a.date.localeCompare(b.date))
    found[order[0].i] = { direction: 'in', sure: false }
    found[order[1].i] = { direction: 'out', sure: false }
  }
  return found
}

export function farFromEvent(segments, event) {
  const j = journeyEnds(segments)
  const start = at(event?.load_in_date), end = at(event?.load_out_date || event?.load_in_date)
  const dates = [j.departDate, j.arriveDate].map(at).filter(Number.isFinite)
  if (!dates.length || !Number.isFinite(start)) return false
  return dates.some(d => d < start - FAR_DAYS * DAY || d > end + FAR_DAYS * DAY)
}

// A model that lumps an outbound and a return into one journey: split where more than a day passes between two legs
export function splitJourneys(segments) {
  const out = []
  for (const s of segments) {
    const group = out[out.length - 1]
    const prev = group?.[group.length - 1]
    const landed = prev && at(prev.arrive_date || prev.depart_date), next = at(s.depart_date)
    if (group && !(Number.isFinite(landed) && Number.isFinite(next) && next - landed > DAY)) group.push(s)
    else out.push([s])
  }
  return out
}
