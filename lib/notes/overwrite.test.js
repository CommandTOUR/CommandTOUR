// Event notes are only ever written by the Notes tab, after an edit. Saving the master schedule's side panel leaves them alone.
import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync, readdirSync } from 'node:fs'
import { join } from 'node:path'
import { loadEventNote, saveEventNote, createNoteSaver } from './store.js'
import { savePanel } from '../masterSchedule/savePanel.js'

// a Supabase stand-in that keeps tables in memory and records every write
function fakeDb(tables, { fail = {} } = {}) {
  const writes = []
  const from = (table) => {
    let op = 'select', payload = null; const where = []
    const rows = () => (tables[table] ||= [])
    const run = () => {
      if (fail[`${table}.${op}`]) return { data: null, error: { message: fail[`${table}.${op}`] } }
      if (op !== 'select') writes.push({ table, op, payload })
      const match = rows().filter(r => where.every(([k, v]) => r[k] === v))
      if (op === 'update') match.forEach(r => Object.assign(r, payload))
      if (op === 'insert') { const added = payload.map((p, i) => ({ id: `new${rows().length + i}`, ...p })); rows().push(...added); return { data: added, error: null } }
      if (op === 'upsert') { const old = rows().find(r => r.event_id === payload.event_id); if (old) Object.assign(old, payload); else rows().push({ ...payload }) }
      return { data: match, error: null }
    }
    const one = () => { const r = run(); return Promise.resolve({ ...r, data: r.data?.[0] ?? null }) }
    const q = {
      select: () => q, eq: (k, v) => { where.push([k, v]); return q },
      update: (p) => { op = 'update'; payload = p; return q }, insert: (p) => { op = 'insert'; payload = p; return q },
      upsert: (p) => { op = 'upsert'; payload = p; return q }, delete: () => { op = 'delete'; return q },
      single: one, maybeSingle: one, then: (a, b) => Promise.resolve(run()).then(a, b),
    }
    return q
  }
  return { from, writes, tables }
}

const NOTE = { event_id: 'e1', content: '<b>Dock</b> is on the north side<ul><li>Radios</li></ul>', updated_at: '2026-11-01T00:00:00Z' }
const panel = (more = {}) => ({ eventId: 'e1', status: 'confirmed', loadInDate: '2026-12-04', bookingNote: '', venuePatch: null, shows: [], initialShows: [], ...more })
const seed = () => ({ events: [{ id: 'e1', booking_note: 'old', status: 'tentative' }], show_list: [{ id: 's1', event_id: 'e1', show_date: '2026-12-05', show_time: '7:00 PM' }], event_notes: [{ ...NOTE }] })

// ── the master schedule side panel ──
test('saving the side panel leaves existing notes unchanged, with an empty or a typed booking note', async () => {
  for (const bookingNote of ['', 'Hold until Friday']) {
    const db = fakeDb(seed())
    const before = structuredClone(db.tables.event_notes)
    const shows = [{ id: 's1', show_date: '2026-12-06', show_hour: '2', show_minute: '00', show_ampm: 'PM' }, { id: null, show_date: '2026-12-07', show_hour: '7', show_minute: '30', show_ampm: 'PM' }]
    const result = await savePanel(db, panel({ bookingNote, shows, initialShows: [{ id: 's1', show_date: '2026-12-05', show_hour: '7', show_minute: '00', show_ampm: 'PM' }] }))
    assert.equal(result.error, null)
    assert.deepEqual(db.tables.event_notes, before)
    assert.deepEqual([...new Set(db.writes.map(w => w.table))], ['events', 'show_list'])
    assert.equal(db.tables.events[0].booking_note, bookingNote)
    assert.deepEqual(db.writes.filter(w => w.table === 'show_list').map(w => w.op), ['update', 'insert'])
  }
})
test('the panel reports a failed save and writes no shows after a failed event save', async () => {
  const db = fakeDb(seed(), { fail: { 'events.update': 'denied' } })
  assert.deepEqual(await savePanel(db, panel({ shows: [{ id: null, show_date: '2026-12-07', show_hour: '7', show_minute: '30', show_ampm: 'PM' }] })), { event: null, error: 'Failed to save: denied' })
  assert.equal(db.writes.length, 0)
  const shows = fakeDb(seed(), { fail: { 'show_list.insert': 'no room' } })
  assert.equal((await savePanel(shows, panel({ shows: [{ id: null, show_date: '2026-12-07', show_hour: '7', show_minute: '30', show_ampm: 'PM' }] }))).error, 'Show save failed: no room')
})
test('only the Notes tab writes event_notes', () => {
  const root = new URL('../../', import.meta.url).pathname
  const walk = (d) => readdirSync(join(root, d), { withFileTypes: true }).flatMap(e => (e.isDirectory() ? walk(join(d, e.name)) : [join(d, e.name)]))
  const writers = ['app', 'components', 'lib'].flatMap(walk).filter(f => f.endsWith('.js') && !f.endsWith('.test.js'))
    .filter(f => /from\('event_notes'\)\s*\.\s*(insert|update|upsert|delete)/.test(readFileSync(join(root, f), 'utf8')))
  assert.deepEqual(writers, [join('lib', 'notes', 'store.js')])
  assert.match(readFileSync(join(root, 'app/bc/page.js'), 'utf8'), /await savePanel\(supabase, /)
})

// ── loading and saving a note ──
test('a note that cannot be read is an error, not an empty note', async () => {
  await assert.rejects(loadEventNote(fakeDb(seed(), { fail: { 'event_notes.select': 'offline' } }), 'e1'), /offline/)
  assert.deepEqual(await loadEventNote(fakeDb(seed()), 'e1'), { content: NOTE.content, updatedAt: NOTE.updated_at })
  assert.deepEqual(await loadEventNote(fakeDb(seed()), 'none'), { content: '', updatedAt: null })
  await assert.rejects(saveEventNote(fakeDb(seed(), { fail: { 'event_notes.upsert': 'denied' } }), 'e1', 'x'), /denied/)
})
const manualTimers = () => { let f = null; return { timers: { set: (fn) => { f = fn; return 1 }, clear: () => { f = null } }, tick: () => f?.() } }
test('nothing is saved until something is edited, and the last edit is saved once', async () => {
  const saved = [], clock = manualTimers()
  const saver = createNoteSaver({ save: async (id, content) => { saved.push([id, content]) }, timers: clock.timers })
  await saver.flush()
  assert.deepEqual(saved, [])
  let text = 'a'
  saver.edited('e1', () => text); text = 'ab'; saver.edited('e1', () => text)
  await clock.tick(); await saver.flush()
  assert.deepEqual(saved, [['e1', 'ab']])
})
test('a failed save keeps the text and tries again, without losing newer typing', async () => {
  const saved = [], errors = []; let fail = true
  const saver = createNoteSaver({ save: async (id, content) => { if (fail) throw new Error('offline'); saved.push(content) }, onError: (e) => errors.push(e.message), timers: manualTimers().timers })
  saver.edited('e1', () => 'first')
  await saver.flush()
  assert.deepEqual([errors, saver.pending()], [['offline'], true])
  fail = false; await saver.flush()
  assert.deepEqual(saved, ['first'])
})

