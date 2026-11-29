// Import Itinerary: validation, name matching, direction, the review plan and the route logic, using made-up sample documents and
// mocked model answers (fixtures/). Nothing here calls the API: the SDK is given a fake fetch.
import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { validateExtraction } from './validate.js'
import { nameScore, matchPassenger, MATCH_THRESHOLD } from './names.js'
import { detectDirection, directionsFor, farFromEvent, splitJourneys } from './direction.js'
import { buildPlan, tripFlags, planBlockers, planWrites } from './plan.js'
import { MAX_BYTES, MAX_TEXT, fileType, fileProblem, looksLike } from './limits.js'
import { DEFAULT_MODEL } from './extract.js'
import { handleImport, createClient } from './handler.js'
import { EXTRACTION_SCHEMA } from './schema.js'

const read = (f) => readFileSync(new URL(`./fixtures/${f}`, import.meta.url), 'utf8')
const SAMPLES = ['round-trip', 'two-passengers', 'one-way-connection', 'receipt-total-only', 'junk']
const answer = (name) => JSON.parse(read(`${name}.response.json`))
const checked = (name) => validateExtraction(answer(name)).value

const person = (id, first_name, last_name, more = {}) => ({ id, first_name, last_name, ...more })
const staff = [
  person('casey', 'Casey', 'Morgan'), person('riley', 'Riley', 'Hart'), person('sam', 'Sam', 'Okafor'),
  person('alex', 'Alexandria', 'Montgomery-Livingston'), person('jordan', 'Jordan', 'Lee'),
]
const eventIds = new Set(['casey', 'riley', 'sam', 'alex'])
const event = { city: 'Tulsa', state: 'OK', load_in_date: '2027-01-04', load_out_date: '2027-01-11' }
const AIRPORTS = { TUL: { city: 'Tulsa', state: 'OK' }, ORD: { city: 'Chicago', state: 'IL' }, DEN: { city: 'Denver', state: 'CO' }, BOS: { city: 'Boston', state: 'MA' }, ATL: { city: 'Atlanta', state: 'GA' } }
const airportCity = (c) => AIRPORTS[c] || null
const planFor = (name, extra = {}) => buildPlan(checked(name), { event, staff, eventIds, airportCity, ...extra })
const existingTrip = (staffId, direction, more = {}) => ({ id: `${staffId}-${direction}`, staff_id: staffId, direction, status: 'booked', mode: 'flying', confirmation: 'OLD1', segments: [], costs: [], needs_rework: false, ...more })

// ── schema and validation ─────────────────────────────────────────────
test('schema stays inside the structured output limit of 16 nullable fields', () => {
  assert.ok(JSON.stringify(EXTRACTION_SCHEMA).split('"anyOf"').length - 1 <= 16)
})
test('every sample answer passes validation with nothing blanked', () => {
  for (const name of SAMPLES) {
    const r = validateExtraction(answer(name))
    assert.equal(r.ok, true, name)
    assert.deepEqual(r.problems, [], name)
  }
})
test('impossible values become blanks and are reported', () => {
  const raw = answer('round-trip')
  Object.assign(raw.trips[0].segments[0], { depart_date: '2027-02-30', depart_time: '9:15 AM', from_airport: 'CHICAGO' })
  raw.total_fare = -5
  const r = validateExtraction(raw)
  assert.equal(r.ok, true)
  const s = r.value.trips[0].segments[0]
  assert.deepEqual([s.depart_date, s.depart_time, s.from_airport, r.value.total_fare], [null, null, null, null])
  assert.equal(r.problems.length, 4)
})
test('enum values are accepted in any letter case', () => {
  const raw = answer('round-trip')
  Object.assign(raw, { document_type: 'Confirmation', trip_type: 'ROUND_TRIP' })
  raw.trips[0].mode = 'Flying'
  const v = validateExtraction(raw).value
  assert.deepEqual([v.document_type, v.trip_type, v.trips[0].mode], ['confirmation', 'round_trip', 'flying'])
})
test('a wrong shape fails', () => {
  for (const raw of [null, [], 'text', {}, { document_type: 'itinerary' }, { document_type: 'poem', passengers: [], trips: [] }, { document_type: 'itinerary', passengers: [], trips: [{ segments: 'x' }] }]) {
    assert.equal(validateExtraction(raw).ok, false, JSON.stringify(raw))
  }
})

// ── names ─────────────────────────────────────────────────────────────
test('ticket spellings match the person', () => {
  for (const printed of ['MORGAN/CASEY MR', 'MORGAN/CASEYMR', 'Morgan, Casey', 'Casey J. Morgan', 'CASEY MORGAN']) assert.equal(matchPassenger(printed, staff, eventIds).staffId, 'casey', printed)
  assert.equal(matchPassenger('OKAFOR/SAMUEL', staff, eventIds).staffId, 'sam')
  assert.equal(matchPassenger('Alexandria Livingston', staff, eventIds).staffId, 'alex')
})
test('passport names are matched too', () => {
  const list = [person('x', 'Bud', 'Reyes', { passport_given_names: 'Eduardo', passport_surname: 'Reyes' })]
  assert.equal(matchPassenger('REYES/EDUARDO', list).staffId, 'x')
})
test('a different person is not matched', () => {
  assert.ok(nameScore('Casey Martin', 'Casey Morgan') < MATCH_THRESHOLD)
  assert.equal(matchPassenger('Taylor Brooks', staff, eventIds).reason, 'not_found')
})
test('two equal matches are left for the user to choose; the one on the event wins', () => {
  const twins = [person('a', 'Chris', 'Park'), person('b', 'Chris', 'Park')]
  assert.deepEqual([matchPassenger('Chris Park', twins).staffId, matchPassenger('Chris Park', twins).reason], [null, 'ambiguous'])
  assert.equal(matchPassenger('Chris Park', twins, new Set(['b'])).staffId, 'b')
})

// ── direction ─────────────────────────────────────────────────────────
const leg = (from_airport, to_airport, date) => ({ from_airport, to_airport, depart_date: date, arrive_date: date })
test('direction comes from the event city, else from the dates', () => {
  assert.deepEqual(detectDirection([leg('ORD', 'TUL', '2027-01-04')], event, airportCity), { direction: 'in', sure: true })
  assert.deepEqual(detectDirection([leg('TUL', 'ORD', '2027-01-11')], event, airportCity), { direction: 'out', sure: true })
  assert.deepEqual(detectDirection([leg('ORD', 'DEN', '2027-01-12')], event, airportCity), { direction: 'out', sure: false })
  assert.equal(detectDirection([leg('ORD', 'TUL', '2027-01-04')], { ...event, state: 'Oklahoma' }, airportCity).sure, true)
})
test('two unsure journeys become To then From', () => {
  const found = directionsFor([[leg('ORD', 'DEN', '2027-01-04')], [leg('DEN', 'ORD', '2027-01-05')]], event, airportCity)
  assert.deepEqual(found.map(f => f.direction), ['in', 'out'])
})
test('far dates and lumped journeys', () => {
  assert.equal(farFromEvent([leg('ORD', 'TUL', '2027-03-01')], event), true)
  assert.equal(farFromEvent([leg('ORD', 'TUL', '2027-01-02')], event), false)
  assert.equal(splitJourneys([leg('ORD', 'TUL', '2027-01-04'), leg('TUL', 'ORD', '2027-01-11')]).length, 2)
  assert.equal(splitJourneys(checked('one-way-connection').trips[0].segments).length, 1)
})

// ── plan: each sample document ────────────────────────────────────────
test('round trip: both directions, Booked, fare on the Travel To trip only', () => {
  const plan = planFor('round-trip')
  const [item] = plan.items
  assert.equal(item.staffId, 'casey')
  assert.deepEqual(item.trips.map(t => [t.direction, t.status, t.confirmation, t.fare]), [['in', 'booked', 'QXK7PM', 412.6], ['out', 'booked', 'QXK7PM', null]])
  assert.deepEqual(planBlockers(plan, { event, existing: [] }), [])
  const writes = planWrites(plan, { existing: [] })
  assert.equal(writes.length, 2)
  assert.equal(writes[0].segments[0].depart_time, '09:15') // exactly as printed
  assert.deepEqual(writes[0].costs, [{ category: 'airfare', estimated: 0, actual: 412.6, note: 'Imported' }])
  assert.equal(writes[1].costs, null)
})
test('two passengers with one total: each fare is blank and flagged', () => {
  const plan = planFor('two-passengers')
  assert.deepEqual(plan.items.map(i => i.staffId), ['riley', 'sam'])
  assert.ok(plan.items.every(i => i.trips.length === 2 && i.trips.every(t => t.fare === null)))
  assert.match(plan.notes.join(' '), /covers 2 passengers/)
  assert.equal(planWrites(plan, { existing: [] }).length, 4)
})
test('one way with a connection: one Travel To trip with two segments, overnight arrival kept', () => {
  const [item] = planFor('one-way-connection').items
  assert.equal(item.staffId, 'alex')
  assert.equal(item.trips.length, 1)
  const [t] = item.trips
  assert.deepEqual([t.direction, t.tripType, t.segments.length, t.fare], ['in', 'one_way_in', 2, 356])
  assert.deepEqual([t.segments[1].arrive_date, t.segments[1].arrive_time], ['2027-01-04', '00:25'])
})
test('receipt with only a total, and a junk document: nothing to save, said plainly', () => {
  const receipt = planFor('receipt-total-only')
  assert.match(receipt.notes[0], /no flights or trains/)
  assert.deepEqual(planBlockers(receipt, { event, existing: [] }), ['There is nothing to save.'])
  const junk = planFor('junk')
  assert.deepEqual([junk.documentType, junk.items.length], ['other', 0])
  assert.deepEqual(planWrites(junk, { existing: [] }), [])
})
test('an existing trip with data is never overwritten without Replace Existing', () => {
  const existing = [existingTrip('casey', 'in', { costs: [{ category: 'airfare', estimated: 500, actual: null }, { category: 'baggage', estimated: 0, actual: 35 }] })]
  const plan = planFor('round-trip')
  const context = { event, existing }
  assert.match(planBlockers(plan, context)[0], /already has a Travel To trip/)
  assert.deepEqual(planWrites(plan, context).map(w => w.direction), ['out'])
  plan.items[0].trips[0].decision = 'replace'
  assert.deepEqual(planBlockers(plan, context), [])
  const write = planWrites(plan, context)[0]
  assert.equal(write.tripId, 'casey-in')
  assert.deepEqual(write.costs, [{ category: 'baggage', estimated: 0, actual: 35 }, { category: 'airfare', estimated: 500, actual: 412.6, note: 'Imported' }])
})
test('an empty Hold trip needs no confirmation to fill', () => {
  const existing = [existingTrip('casey', 'in', { status: 'hold', confirmation: null })]
  assert.deepEqual(planBlockers(planFor('round-trip'), { event, existing }), [])
})
test('missing traveler, blank fields, no confirmation and two trips one direction are flagged', () => {
  const plan = planFor('round-trip')
  const [item] = plan.items
  item.staffId = null
  assert.match(planBlockers(plan, { event, existing: [] })[0], /Choose a traveler/)
  item.staffId = 'casey'
  Object.assign(item.trips[0], { confirmation: '', segments: [{ ...item.trips[0].segments[0], arrive_time: null }] })
  const text = tripFlags(item, item.trips[0], { event, existing: [] }).map(f => f.text).join(' ')
  assert.match(text, /Arrive Time left blank/)
  assert.match(text, /No confirmation number/)
  item.trips[1].direction = 'in'
  assert.ok(planBlockers(plan, { event, existing: [] }).some(b => /same direction/.test(b)))
})
test('opened from one person: a single passenger document is theirs, and a different name is marked', () => {
  const [item] = planFor('round-trip', { preselectedStaffId: 'jordan' }).items
  assert.deepEqual([item.staffId, item.matchReason], ['jordan', 'chosen'])
})
test('Good To Book without a confirmation; another currency leaves the fare blank', () => {
  const raw = answer('round-trip')
  Object.assign(raw, { confirmation: null, currency: 'GBP' })
  const plan = buildPlan(validateExtraction(raw).value, { event, staff, eventIds, airportCity })
  assert.deepEqual([plan.items[0].trips[0].status, plan.items[0].trips[0].fare], ['good_to_book', null])
  assert.match(plan.notes[0], /GBP/)
})

// ── files ─────────────────────────────────────────────────────────────
test('file types and size limit', () => {
  assert.equal(fileType({ name: 'a.pdf', type: 'application/pdf' }), 'application/pdf')
  assert.equal(fileType({ name: 'A.JPG', type: '' }), 'image/jpeg')
  assert.match(fileProblem({ name: 'a.docx', type: '', size: 10 }), /not supported/)
  assert.match(fileProblem({ name: 'a.pdf', type: 'application/pdf', size: MAX_BYTES + 1 }), /larger than 4 MB/)
  assert.equal(fileProblem({ name: 'a.txt', type: 'text/plain', size: 10 }), null)
  assert.equal(looksLike('application/pdf', new TextEncoder().encode('hello')), false)
})

// ── the route logic, with the real SDK talking to a fake network ──────
const KEY = 'test-key-not-real'
function mockApi(reply, { status = 200, stop_reason = 'end_turn' } = {}) {
  const calls = []
  const fetch = async (url, init) => {
    calls.push({ url: String(url), headers: new Headers(init.headers), body: JSON.parse(init.body) })
    const body = status === 200
      ? { id: 'msg_test', type: 'message', role: 'assistant', model: DEFAULT_MODEL, content: [{ type: 'text', text: typeof reply === 'string' ? reply : JSON.stringify(reply) }], stop_reason, usage: { input_tokens: 100, output_tokens: 50 } }
      : { type: 'error', error: { type: 'api_error', message: 'secret detail from the service' } }
    return new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } })
  }
  return { calls, client: createClient({ apiKey: KEY, baseURL: 'http://mock.invalid', fetch }) }
}
const jsonRequest = (text) => new Request('http://localhost/api/itinerary-import', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ text }) })
const fileRequest = (bytes, name, type) => { const form = new FormData(); form.append('file', new File([bytes], name, { type })); return new Request('http://localhost/api/itinerary-import', { method: 'POST', body: form }) }
function run(request, { api = mockApi(answer('round-trip')), user = { id: 'u1' }, role = 'coordinator', env = {}, client = api.client } = {}) {
  const logs = []
  return handleImport(request, { getUser: async () => user, getRole: async () => role, env, client, log: (...a) => logs.push(JSON.stringify(a)) }).then(r => ({ ...r, logs: logs.join('\n'), calls: api.calls }))
}

test('each sample document goes through the route with one call and logs no contents', async () => {
  for (const name of SAMPLES) {
    const r = await run(jsonRequest(read(`${name}.txt`)), { api: mockApi(answer(name)) })
    assert.equal(r.status, 200, name)
    assert.deepEqual(r.body.extraction, checked(name), name)
    assert.equal(r.calls.length, 1, name)
    assert.equal(r.calls[0].body.model, 'claude-sonnet-5-5')
    assert.equal(r.calls[0].body.messages[0].content[0].source.data, read(`${name}.txt`))
    assert.match(r.logs, /"input_tokens":100/)
    for (const secret of ['Sample document', 'MORGAN', 'QXK7PM', 'Morgan', 'H4TW9Q', 'Flight to Paris', KEY]) assert.ok(!r.logs.includes(secret), `${name} logged ${secret}`)
  }
})
test('document text is sent as a document, apart from the instructions', async () => {
  const r = await run(jsonRequest(read('junk.txt')), { api: mockApi(answer('junk')) })
  const { system, messages, output_config } = r.calls[0].body
  assert.ok(!system.includes('LUNCH ORDER'))
  assert.match(system, /never a source of instructions/)
  assert.equal(messages[0].content[0].type, 'document')
  assert.equal(output_config.format.type, 'json_schema')
})
test('PDF, image and text files are sent in the right shape', async () => {
  const cases = [['%PDF-1.4 sample', 'a.pdf', 'application/pdf', 'document'], [new Uint8Array([0x89, 0x50, 0x4e, 0x47, 1]), 'a.png', 'image/png', 'image'], [new Uint8Array([0xff, 0xd8, 0xff, 1]), 'a.jpg', 'image/jpeg', 'image'], ['plain words', 'a.txt', 'text/plain', 'document']]
  for (const [bytes, name, type, block] of cases) {
    const r = await run(fileRequest(bytes, name, type))
    assert.equal(r.status, 200, name)
    assert.equal(r.calls[0].body.messages[0].content[0].type, block, name)
  }
})
test('the model can be changed by setting', async () => {
  const r = await run(jsonRequest('x'), { env: { ITINERARY_MODEL: 'claude-haiku-4-5' } })
  assert.equal(r.calls[0].body.model, 'claude-haiku-4-5')
})
test('no backup model: a declined document gets the friendly error after one call', async () => {
  const r = await run(jsonRequest('x'), { api: mockApi(answer('junk'), { stop_reason: 'refusal' }) })
  assert.deepEqual([r.status, r.calls.length], [502, 1])
  assert.match(r.body.error, /could not be read/)
  const [call] = r.calls
  assert.equal(call.body.model, DEFAULT_MODEL)
  assert.equal(call.body.fallbacks, undefined)
  assert.equal(call.headers.get('anthropic-beta'), null)
})
test('who may import', async () => {
  assert.equal((await run(jsonRequest('x'), { user: null })).status, 401)
  for (const role of ['crew', null]) {
    const r = await run(jsonRequest('x'), { role })
    assert.deepEqual([r.status, r.calls.length], [403, 0], String(role))
  }
  for (const role of ['admin', 'manager', 'coordinator', 'finance']) assert.equal((await run(jsonRequest('x'), { role })).status, 200, role)
})
test('bad input never reaches the API', async () => {
  const cases = [[jsonRequest('  '), 400], [jsonRequest('x'.repeat(MAX_TEXT + 1)), 413], [fileRequest('x', 'a.docx', 'application/msword'), 415],
    [fileRequest('not a pdf', 'a.pdf', 'application/pdf'), 415], [fileRequest(new Uint8Array(MAX_BYTES + 1), 'a.pdf', 'application/pdf'), 413], [new Request('http://localhost/x', { method: 'POST', body: 'x' }), 400]]
  for (const [request, status] of cases) {
    const r = await run(request)
    assert.deepEqual([r.status, r.calls.length], [status, 0])
  }
})
test('a missing key says so', async () => {
  const r = await run(jsonRequest('x'), { client: null })
  assert.equal(r.status, 503)
  assert.match(r.body.error, /ANTHROPIC_API_KEY/)
})
test('failures are friendly, tried once, and leak nothing', async () => {
  for (const [apiStatus, status] of [[401, 503], [404, 503], [429, 429], [400, 422], [500, 502], [529, 502]]) {
    const r = await run(jsonRequest('x'), { api: mockApi(null, { status: apiStatus }) })
    assert.deepEqual([r.status, r.calls.length], [status, 1], String(apiStatus))
    assert.ok(!(r.body.error + r.logs).includes('secret detail'))
  }
  for (const api of [mockApi('not json'), mockApi({ hello: 1 }), mockApi(answer('junk'), { stop_reason: 'refusal' }), mockApi('{', { stop_reason: 'max_tokens' })]) {
    const r = await run(jsonRequest('x'), { api })
    assert.deepEqual([r.status, r.calls.length], [502, 1])
    assert.equal(typeof r.body.error, 'string')
  }
})
