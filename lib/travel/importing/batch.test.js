// Importing several documents, receipts added to existing trips, saving as one Undo, and receipt cleanup. Mocked answers and a
// fake database only: nothing here calls the API.
import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { validateExtraction } from './validate.js'
import { buildPlan, planBlockers, planWrites, attachFlags, stamp } from './plan.js'
import { MAX_BYTES, MAX_FILES } from './limits.js'
import { PARALLEL, pickFiles, runQueue, readDocument, batchTotals, crossFlags, evaluate, docSummary, wouldLose } from './batch.js'
import { chooseDocuments, saveDocuments, undoLabel } from './save.js'
import { handleImport } from './handler.js'
import { airfareActual, setAirfareActual } from '../trips.js'
import { sweepReceipts } from '../receipts.js'

const answer = (name) => JSON.parse(readFileSync(new URL(`./fixtures/${name}.response.json`, import.meta.url), 'utf8'))
const person = (id, first_name, last_name) => ({ id, first_name, last_name })
const staff = [person('casey', 'Casey', 'Morgan'), person('riley', 'Riley', 'Hart'), person('sam', 'Sam', 'Okafor'), person('alex', 'Alexandria', 'Montgomery-Livingston'), person('jordan', 'Jordan', 'Lee')]
const eventIds = new Set(staff.map(s => s.id))
const event = { city: 'Tulsa', state: 'OK', load_in_date: '2027-01-04', load_out_date: '2027-01-11' }
const AIRPORTS = { TUL: { city: 'Tulsa', state: 'OK' }, ORD: { city: 'Chicago', state: 'IL' }, DEN: { city: 'Denver', state: 'CO' }, BOS: { city: 'Boston', state: 'MA' }, ATL: { city: 'Atlanta', state: 'GA' } }
const nameOf = (id) => staff.find(s => s.id === id)?.first_name
const context = (existing = []) => ({ event, existing })
const file = (name, size = 100, type = 'application/pdf') => ({ name, size, type, lastModified: 1 })
function doc(name, fixture = name, change = (x) => x, more = {}) {
  const extraction = validateExtraction(change(answer(fixture))).value
  return { id: name, name: `${name}.pdf`, file: file(`${name}.pdf`), phase: 'read', error: null, extraction, problems: [], plan: buildPlan(extraction, { event, staff, eventIds, airportCity: (c) => AIRPORTS[c] || null }), dirty: false, saved: false, saveError: null, ...more }
}
const trip = (staffId, direction, more = {}) => ({ id: `${staffId}-${direction}`, staff_id: staffId, direction, status: 'booked', mode: 'flying', confirmation: 'OLD1', segments: [], costs: [], needs_rework: false, updated_at: 'u1', ...more })

// ── choosing files ────────────────────────────────────────────────────
test('up to 10 files; wrong type, oversize, repeats and extras are each explained', () => {
  const first = pickFiles([], [file('a.pdf'), file('b.docx', 10, 'application/msword'), file('c.png', MAX_BYTES + 1, 'image/png'), file('d.txt', 5, 'text/plain'), file('a.pdf')])
  assert.deepEqual(first.files.map(f => f.name), ['a.pdf', 'd.txt'])
  assert.equal(first.errors.length, 3)
  assert.match(first.errors[0], /b\.docx: .*not supported/)
  assert.match(first.errors[1], /c\.png: .*larger than 4 MB/)
  assert.match(first.errors[2], /a\.pdf: Already added/)
  const full = pickFiles(first.files, Array.from({ length: 11 }, (_, i) => file(`x${i}.pdf`)))
  assert.equal(full.files.length, MAX_FILES)
  assert.match(full.errors[0], /Not added: x8\.pdf, x9\.pdf, x10\.pdf/)
})

// ── the queue ─────────────────────────────────────────────────────────
const later = () => new Promise(r => setImmediate(r))
test('the queue runs at most 3 at a time, and runs every job once', async () => {
  let running = 0, most = 0
  const seen = []
  const results = await runQueue([...Array(10).keys()], async (n) => { running++; most = Math.max(most, running); seen.push(n); await later(); await later(); running--; return n * 2 })
  assert.equal(PARALLEL, 3)
  assert.equal(most, 3)
  assert.deepEqual(seen.sort((a, b) => a - b), [...Array(10).keys()])
  assert.deepEqual(results.map(r => r.value), [...Array(10).keys()].map(n => n * 2))
})
test('one failure never blocks the others and is not retried', async () => {
  const tries = {}
  const results = await runQueue([1, 2, 3, 4, 5, 6], async (n) => { tries[n] = (tries[n] || 0) + 1; await later(); if (n % 2) throw new Error(`bad ${n}`); return n })
  assert.deepEqual(results.map(r => r.ok), [false, true, false, true, false, true])
  assert.equal(results[2].error.message, 'bad 3')
  assert.ok(Object.values(tries).every(t => t === 1))
})
test('after closing, no further document is sent', async () => {
  const controller = new AbortController()
  let started = 0
  const results = await runQueue([...Array(8).keys()], async () => { started++; await later(); controller.abort() }, { signal: controller.signal })
  assert.equal(started, 3)
  assert.equal(results.filter(r => r.skipped).length, 5)
})
test('a batch of documents against a mocked route: one request each, failures isolated, totals counted', async () => {
  let calls = 0
  const fetch = async (url, init) => {
    calls++
    const name = init.body.get('file').name
    if (name === 'bad.pdf') return new Response(JSON.stringify({ error: 'The answer could not be understood.', usage: { input_tokens: 7, output_tokens: 1 } }), { status: 502 })
    if (name === 'offline.pdf') throw new TypeError('fetch failed')
    return new Response(JSON.stringify({ extraction: answer('round-trip'), problems: [], usage: { input_tokens: 100, output_tokens: 20 } }), { status: 200 })
  }
  const docs = ['a.pdf', 'bad.pdf', 'b.pdf', 'offline.pdf', 'c.pdf'].map(n => ({ file: new File(['%PDF'], n, { type: 'application/pdf' }) }))
  const results = await runQueue(docs, (d) => readDocument(fetch, d))
  assert.equal(calls, 5)
  assert.deepEqual(results.map(r => r.ok), [true, false, true, false, true])
  assert.match(results[3].error.message, /Could not reach the server/)
  assert.deepEqual(batchTotals(results), { documents: 5, read: 3, failed: 2, input_tokens: 307, output_tokens: 61 })
})
test('batch totals reach the server log as counts only, with no model call', async () => {
  const logs = []
  const request = new Request('http://localhost/x', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ batch: { documents: 3, read: 2, failed: 1, input_tokens: 300, output_tokens: -5, note: 'MORGAN' } }) })
  const never = { messages: { create: () => assert.fail('no call expected') } }
  const r = await handleImport(request, { getUser: async () => ({ id: 'u' }), getRole: async () => 'admin', env: {}, client: never, log: (...a) => logs.push(a) })
  assert.equal(r.status, 200)
  assert.deepEqual(logs, [['itinerary import batch', { documents: 3, read: 2, failed: 1, input_tokens: 300, output_tokens: 0 }]])
})

// ── duplicates and status ─────────────────────────────────────────────
test('the same confirmation, and the same person and direction, are flagged on both documents', () => {
  const docs = [doc('one', 'round-trip'), doc('two', 'round-trip'), doc('other', 'one-way-connection')]
  const flags = crossFlags(docs, nameOf)
  assert.ok(flags.get('one').some(f => f === 'Confirmation QXK7PM is also in two.pdf.'))
  assert.ok(flags.get('one').some(f => f === 'Casey Travel To is also in two.pdf.'))
  assert.ok(flags.get('two').some(f => f === 'Casey Travel From is also in one.pdf.'))
  assert.deepEqual(flags.get('other'), [])
})
test('duplicates clear when a trip is left out; a saved document still counts for its confirmation', () => {
  const a = doc('one', 'round-trip'), b = doc('two', 'round-trip', (x) => ({ ...x, confirmation: 'ZZZ999' }))
  assert.equal(crossFlags([a, b], nameOf).get('one').length, 2)
  b.plan.items[0].trips.forEach(t => { t.include = false })
  assert.deepEqual(crossFlags([a, b], nameOf).get('one'), [])
  const saved = doc('done', 'round-trip', (x) => x, { saved: true })
  assert.deepEqual(crossFlags([saved, doc('again', 'round-trip')], nameOf).get('again'), ['Confirmation QXK7PM is also in done.pdf (already saved).'])
})
test('correcting a misread confirmation clears the flag; a receipt is compared too', () => {
  const a = doc('one', 'round-trip'), b = doc('two', 'one-way-connection', (x) => ({ ...x, confirmation: 'QXK7PM' }))
  assert.equal(crossFlags([a, b], nameOf).get('two').length, 1)
  b.plan.items[0].trips[0].confirmation = 'FIXED1'
  assert.deepEqual(crossFlags([a, b], nameOf).get('two'), [])
  const r = doc('r', 'receipt-total-only', (x) => ({ ...x, confirmation: 'qxk 7pm' }))
  assert.match(crossFlags([a, r], nameOf).get('r')[0], /QXK7PM is also in one\.pdf/)
})
test('status: ready, needs attention, failed, reading, saved', () => {
  const docs = [
    doc('good', 'round-trip'), doc('two', 'two-passengers'), doc('junk'),
    { id: 'f', name: 'f.pdf', phase: 'failed', error: 'No.' }, { id: 'r', name: 'r.pdf', phase: 'reading' },
    doc('blank', 'one-way-connection', (x) => { x.trips[0].segments[0].depart_time = null; return x }),
    doc('s', 'round-trip', (x) => x, { saved: true }),
  ]
  docs[0].plan.items[0].trips.forEach(t => { t.confirmation = 'UNIQUE1' })
  docs[0].plan.items[0].trips.forEach(t => t.segments.forEach(s => { s.confirmation = null }))
  docs[6].plan.items[0].staffId = 'jordan'
  const judged = evaluate(docs, context(), nameOf)
  assert.deepEqual(docs.map(d => judged.get(d.id).status), ['ready', 'attention', 'attention', 'failed', 'reading', 'attention', 'saved'])
  assert.match(judged.get('blank').reasons[0], /Depart Time left blank/)
})
test('a document that would replace a trip needs the answer; it counts only while that trip is unchanged', () => {
  const existing = [trip('casey', 'in')]
  const d = doc('one', 'round-trip')
  assert.match(evaluate([d], context(existing), nameOf).get('one').blockers[0], /Replace Existing or Cancel/)
  d.plan.items[0].trips[0].replaces = stamp(existing[0])
  assert.equal(evaluate([d], context(existing), nameOf).get('one').status, 'ready')
  const changed = [{ ...existing[0], updated_at: 'u2' }]
  assert.equal(evaluate([d], context(changed), nameOf).get('one').status, 'attention')
  assert.deepEqual(planWrites(d.plan, { existing: changed }).map(w => w.direction), ['out'])
})
test('opened from one person: someone else\'s name keeps the document out of Save All', () => {
  const d = doc('one', 'round-trip')
  d.plan = buildPlan(d.extraction, { event, staff, eventIds, preselectedStaffId: 'jordan' })
  assert.ok(evaluate([d], context(), nameOf).get('one').reasons.some(r => /name on the document differs/.test(r)))
})
test('summaries and what closing would lose', () => {
  assert.equal(docSummary(doc('one', 'round-trip'), nameOf), 'Casey · ORD → TUL, TUL → ORD')
  assert.equal(docSummary(doc('r', 'receipt-total-only'), nameOf), 'Casey · Receipt $289.40')
  assert.equal(docSummary({ phase: 'failed', error: 'No.' }, nameOf), 'No.')
  assert.equal(wouldLose([doc('one', 'round-trip')]), false)
  assert.equal(wouldLose([doc('one', 'round-trip', (x) => x, { dirty: true })]), true)
  assert.equal(wouldLose([doc('one', 'round-trip'), doc('j', 'junk')]), true)
  assert.equal(wouldLose([doc('one', 'round-trip', (x) => x, { saved: true, dirty: true }), doc('j', 'junk')]), false)
})

// ── receipts with only a total ────────────────────────────────────────
const receipt = () => doc('receipt', 'receipt-total-only')
test('a total-only receipt is offered to an existing trip, direction chosen by the user', () => {
  const d = receipt()
  const [item] = d.plan.items
  assert.deepEqual([item.staffId, item.trips.length, item.attach.direction, item.attach.amount], ['casey', 0, null, 289.4])
  assert.match(planBlockers(d.plan, context())[0], /Choose Travel To or Travel From/)
  item.attach.direction = 'in'
  assert.match(planBlockers(d.plan, context())[0], /no Travel To trip/)
  const existing = [trip('casey', 'in', { costs: [{ id: 'c', category: 'airfare', estimated: 300, actual: null }] })]
  assert.deepEqual(planBlockers(d.plan, context(existing)), [])
  assert.deepEqual(planWrites(d.plan, context(existing)), [{ kind: 'airfare', staffId: 'casey', direction: 'in', tripId: 'casey-in', amount: 289.4 }])
  assert.equal(evaluate([d], context(existing), nameOf).get('receipt').status, 'ready')
})
test('an existing airfare amount is only overwritten after asking', () => {
  const existing = [trip('casey', 'in', { costs: [{ id: 'c', category: 'airfare', estimated: 300, actual: 250 }] })]
  const d = receipt()
  const [item] = d.plan.items
  item.attach.direction = 'in'
  assert.match(attachFlags(item, context(existing))[0].text, /already has an airfare amount of \$250\.00/)
  assert.deepEqual(planWrites(d.plan, context(existing)), [])
  item.attach.replaces = stamp(existing[0])
  assert.equal(planWrites(d.plan, context(existing)).length, 1)
  existing[0].costs[0].actual = 260
  assert.deepEqual(planWrites(d.plan, context(existing)), [], 'the amount changed since: ask again')
})
test('a receipt with no readable amount asks for one; a junk document is not offered', () => {
  const d = doc('receipt', 'receipt-total-only', (x) => ({ ...x, total_fare: null }))
  d.plan.items[0].attach.direction = 'in'
  assert.ok(planBlockers(d.plan, context([trip('casey', 'in')])).some(b => /Enter the airfare amount/.test(b)))
  assert.equal(doc('junk').plan.items.length, 0)
})

// a small stand-in for the database client, enough for cost lines and cleanup
function fakeDb(tables, log = []) {
  const from = (table) => {
    const q = { filters: [] }
    const api = {
      select: () => api, insert: (rows) => { q.op = 'insert'; q.rows = rows; return api }, update: (p) => { q.op = 'update'; q.patch = p; return api }, delete: () => { q.op = 'delete'; return api },
      eq: (k, v) => { q.filters.push(r => r[k] === v); return api }, in: (k, v) => { q.filters.push(r => v.includes(r[k])); return api },
      then: (done) => {
        log.push(`${q.op || 'select'} ${table}`)
        const match = (r) => q.filters.every(f => f(r))
        if (q.op === 'insert') tables[table].push(...q.rows)
        else if (q.op === 'update') tables[table].filter(match).forEach(r => Object.assign(r, q.patch))
        else if (q.op === 'delete') tables[table] = tables[table].filter(r => !match(r))
        done({ data: (tables[table] || []).filter(match), error: null })
      },
    }
    return api
  }
  return { from, tables, log }
}
test('adding airfare changes only airfare actuals: never flights, budget or other costs', async () => {
  const db = fakeDb({ trip_costs: [
    { id: '1', trip_id: 't', category: 'airfare', estimated: 300, actual: 200, note: 'a', created_at: '1' }, { id: '2', trip_id: 't', category: 'airfare', estimated: 50, actual: 40, created_at: '2' },
    { id: '3', trip_id: 't', category: 'baggage', estimated: 0, actual: 35, created_at: '3' }] })
  await setAirfareActual(db, 't', 289.4)
  assert.deepEqual(db.tables.trip_costs.map(c => [c.id, c.estimated, c.actual]), [['1', 300, 289.4], ['2', 50, null], ['3', 0, 35]])
  assert.equal(airfareActual({ costs: db.tables.trip_costs }), 289.4)
  assert.ok(db.log.every(l => l.endsWith('trip_costs')))
  await setAirfareActual(db, 'new', 10)
  assert.equal(airfareActual({ costs: db.tables.trip_costs.filter(c => c.trip_id === 'new') }), 10)
})

// ── saving ────────────────────────────────────────────────────────────
function fakeIO({ failTripFor } = {}) {
  const calls = []
  return {
    calls,
    upload: async (f) => { calls.push(`upload ${f.name}`); return { path: f.name } },
    link: async (id, s) => calls.push(`link ${id} ${s.path}`),
    trip: async (staffId, direction) => { if (staffId === failTripFor) throw new Error('Save trip: refused'); calls.push(`trip ${staffId} ${direction}`); return { id: `${staffId}-${direction}` } },
    segments: async (id) => calls.push(`segments ${id}`), costs: async (id) => calls.push(`costs ${id}`), rework: async (id) => calls.push(`rework ${id}`),
    airfare: async (id, amount) => calls.push(`airfare ${id} ${amount}`),
  }
}
const unique = (name, fixture, code, more) => doc(name, fixture, (x) => ({ ...x, confirmation: code }), more)
function fakeUndo() {
  const u = { calls: [], inside: false, undo: null }
  u.undoable = async (message, eventIds, fn, onUndo) => { u.calls.push(message); u.inside = true; await fn(); u.inside = false; u.undo = onUndo }
  return u
}
test('Save All saves only ready documents and lists the rest with the reason', () => {
  const docs = [unique('good', 'round-trip', 'A1'), unique('alex', 'one-way-connection', 'B2'), doc('junk'), { id: 'f', name: 'f.pdf', phase: 'failed', error: 'Could not be read.' }, unique('two', 'two-passengers', 'C3')]
  const { jobs, skipped } = chooseDocuments(docs, context(), { mode: 'all', nameOf })
  assert.deepEqual(jobs.map(j => j.doc.id), ['good', 'alex'])
  assert.deepEqual(skipped.map(s => s.id), ['junk', 'f', 'two'])
  assert.equal(skipped[1].reason, 'Could not be read.')
  assert.match(skipped[2].reason, /fare was left blank/)
})
test('Save All skips both of two duplicates; saving one by itself is allowed', () => {
  const docs = [doc('one', 'round-trip'), doc('two', 'round-trip')]
  assert.equal(chooseDocuments(docs, context(), { mode: 'all', nameOf }).jobs.length, 0)
  const one = chooseDocuments(docs, context(), { mode: 'one', id: 'two', nameOf })
  assert.deepEqual([one.jobs.map(j => j.doc.id), one.skipped], [['two'], []])
})
test('saving one document is refused while something blocks it, judged against the trips as they are now', () => {
  const docs = [unique('good', 'round-trip', 'A1')]
  const { jobs, skipped } = chooseDocuments(docs, context([trip('casey', 'out')]), { mode: 'one', id: 'good', nameOf })
  assert.equal(jobs.length, 0)
  assert.match(skipped[0].reason, /already has a Travel From trip/)
})
test('however many documents are saved, it is one Undo', async () => {
  const docs = [unique('good', 'round-trip', 'A1'), unique('alex', 'one-way-connection', 'B2')]
  const { jobs } = chooseDocuments(docs, context(), { mode: 'all', nameOf })
  const io = fakeIO(), u = fakeUndo()
  const writes = []
  for (const k of ['upload', 'trip', 'link']) { const real = io[k]; io[k] = (...a) => { writes.push(u.inside); return real(...a) } }
  let undone = null
  const results = await saveDocuments({ jobs, eventId: 'e', io, undoable: u.undoable, onUndo: (ids) => { undone = ids } })
  assert.deepEqual(u.calls, ['Imported 2 documents'])
  assert.ok(writes.length === 8 && writes.every(Boolean), 'every write happens inside the one undoable')
  assert.ok(results.every(r => r.ok))
  assert.deepEqual(io.calls.filter(c => c.startsWith('link')), ['link casey-in good.pdf', 'link casey-out good.pdf', 'link alex-in alex.pdf'])
  u.undo()
  assert.deepEqual(undone, ['good', 'alex'])
})
test('one document failing to save does not stop the others, and Undo still covers what was written', async () => {
  const docs = [unique('alex', 'one-way-connection', 'B2'), unique('good', 'round-trip', 'A1')]
  const { jobs } = chooseDocuments(docs, context(), { mode: 'all', nameOf })
  const io = fakeIO({ failTripFor: 'alex' }), u = fakeUndo()
  const results = await saveDocuments({ jobs, eventId: 'e', io, undoable: u.undoable })
  assert.deepEqual(results.map(r => [r.id, r.ok, r.touched, r.error]), [['alex', false, false, 'Save trip: refused'], ['good', true, true, null]])
  assert.equal(u.calls.length, 1)
})
test('a receipt is saved as airfare plus its file, with no trip or flight writes', async () => {
  const d = receipt()
  d.plan.items[0].attach.direction = 'in'
  const { jobs } = chooseDocuments([d], context([trip('casey', 'in')]), { mode: 'one', id: 'receipt', nameOf })
  const io = fakeIO()
  await saveDocuments({ jobs, eventId: 'e', io, undoable: fakeUndo().undoable })
  assert.deepEqual(io.calls, ['upload receipt.pdf', 'airfare casey-in 289.4', 'link casey-in receipt.pdf'])
  assert.equal(undoLabel(jobs), 'Added airfare from a receipt')
})
test('nothing to save means no Undo entry', async () => {
  const u = fakeUndo()
  assert.deepEqual(await saveDocuments({ jobs: [], eventId: 'e', io: fakeIO(), undoable: u.undoable }), [])
  assert.equal(u.calls.length, 0)
})

// ── receipt cleanup ───────────────────────────────────────────────────
test('the sweep removes exactly what the database lists, then clears its notes', async () => {
  const db = fakeDb({ receipt_cleanup: [{ storage_path: 'e/a.pdf' }, { storage_path: 'e/waiting.pdf' }] })
  const removed = []
  db.rpc = async () => ({ data: [{ storage_path: 'e/a.pdf' }], error: null })
  db.storage = { from: () => ({ remove: async (p) => { removed.push(...p); return { data: [], error: null } } }) }
  assert.equal(await sweepReceipts(db), 1)
  assert.deepEqual(removed, ['e/a.pdf'])
  assert.deepEqual(db.tables.receipt_cleanup, [{ storage_path: 'e/waiting.pdf' }])
})
test('if removing fails the note is kept for next time; before the SQL is run the sweep does nothing', async () => {
  const db = fakeDb({ receipt_cleanup: [{ storage_path: 'e/a.pdf' }] })
  db.rpc = async () => ({ data: [{ storage_path: 'e/a.pdf' }], error: null })
  db.storage = { from: () => ({ remove: async () => ({ data: null, error: { message: 'down' } }) }) }
  await assert.rejects(sweepReceipts(db), /down/)
  assert.equal(db.tables.receipt_cleanup.length, 1)
  db.rpc = async () => ({ data: null, error: { message: 'function does not exist' } })
  assert.equal(await sweepReceipts(db), 0)
})
