// Importing several documents at once. Pure apart from the fetch that is passed in.
// doc = { id, name, file | null, text, phase: 'queued' | 'reading' | 'read' | 'failed', error, extraction, problems, plan,
//         dirty: edited by the user, saved, saveError }
import { MAX_FILES, fileProblem } from './limits.js'
import { planBlockers, tripFlags, attachFlags, nameFlag, chosenParts } from './plan.js'

export const PARALLEL = 3
const ROUTE = '/api/itinerary-import'

// Add files to a selection. Returns { files, errors: ['name: why'] }: good files are added, bad ones are explained.
export function pickFiles(already, incoming) {
  const files = [...already], errors = [], over = []
  for (const f of incoming) {
    const problem = fileProblem(f)
    if (problem) errors.push(`${f.name}: ${problem}`)
    else if (files.some(o => o.name === f.name && o.size === f.size && o.lastModified === f.lastModified)) errors.push(`${f.name}: Already added.`)
    else if (files.length >= MAX_FILES) over.push(f.name)
    else files.push(f)
  }
  if (over.length) errors.push(`Only ${MAX_FILES} documents can be imported at once. Not added: ${over.join(', ')}.`)
  return { files, errors }
}

// Run worker(job) for every job, at most `limit` at a time. Each job is tried once; a failure never stops the others.
// After signal is aborted no new job starts. Returns one { ok, value | error } per job, or { ok: false, skipped: true }.
export async function runQueue(jobs, worker, { limit = PARALLEL, signal } = {}) {
  const results = jobs.map(() => ({ ok: false, skipped: true }))
  let next = 0
  const lane = async () => {
    while (next < jobs.length && !signal?.aborted) {
      const i = next++
      try { results[i] = { ok: true, value: await worker(jobs[i], i) } } catch (error) { results[i] = { ok: false, error } }
    }
  }
  await Promise.all(Array.from({ length: Math.min(limit, jobs.length) }, lane))
  return results
}

// One document, one request to the route. Throws an Error with a message safe to show (and .usage when the model was called).
export async function readDocument(fetch, doc, signal) {
  let body, headers
  if (doc.file) { body = new FormData(); body.append('file', doc.file) } else { body = JSON.stringify({ text: doc.text }); headers = { 'Content-Type': 'application/json' } }
  let res
  try { res = await fetch(ROUTE, { method: 'POST', body, headers, signal }) } catch (e) { throw new Error('Could not reach the server. Check your connection and try again.', { cause: e }) }
  if (res.redirected) throw new Error('Your session expired. Sign in again.')
  const answer = await res.json().catch(() => null)
  if (!res.ok || !answer?.extraction) throw Object.assign(new Error(answer?.error || 'Import failed. Try again, or enter the trip by hand.'), { usage: answer?.usage })
  return answer
}

// Totals of a finished batch from runQueue's results (counts only)
export function batchTotals(results) {
  const used = results.map(r => (r.ok ? r.value?.usage : r.error?.usage))
  const sum = (k) => used.reduce((a, u) => a + (Number(u?.[k]) || 0), 0)
  return { documents: results.length, read: results.filter(r => r.ok).length, failed: results.filter(r => !r.ok && !r.skipped).length, input_tokens: sum('input_tokens'), output_tokens: sum('output_tokens') }
}

// one line of counts in the server log when a batch finishes; losing it never matters
export const sendTotals = (fetch, totals) => fetch(ROUTE, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ batch: totals }) }).catch(() => {})

const norm = (c) => String(c || '').replace(/\s+/g, '').toUpperCase()
// the confirmation numbers as they stand after any editing; a document without trips (a receipt) has only what was read
const confirmations = (doc) => {
  const trips = (doc.plan?.items || []).flatMap(i => i.trips)
  const codes = trips.length ? trips.flatMap(t => [t.confirmation, ...t.segments.map(s => s.confirmation)]) : [doc.extraction?.confirmation]
  return new Set(codes.map(norm).filter(Boolean))
}
const targets = (doc) => new Set((doc.plan?.items || []).flatMap(i => (i.staffId ? chosenParts(i).filter(p => p.direction).map(p => `${i.staffId}|${p.direction}`) : [])))
const list = (names) => (names.length > 1 ? `${names.slice(0, -1).join(', ')} and ${names[names.length - 1]}` : names[0])

// What the documents say about each other: Map(id -> [plain sentences]). nameOf(staffId) -> name
export function crossFlags(docs, nameOf = () => 'The same person') {
  const read = docs.filter(d => d.phase === 'read' && d.plan)
  const out = new Map(read.map(d => [d.id, []]))
  for (const doc of read) {
    if (doc.saved) continue
    const mine = confirmations(doc), myTargets = targets(doc)
    for (const code of mine) {
      const others = read.filter(o => o.id !== doc.id && confirmations(o).has(code))
      if (others.length) out.get(doc.id).push(`Confirmation ${code} is also in ${list(others.map(o => (o.saved ? `${o.name} (already saved)` : o.name)))}.`)
    }
    // saved documents are left out here: their trips now exist, so the replace question covers them
    for (const key of myTargets) {
      const others = read.filter(o => o.id !== doc.id && !o.saved && targets(o).has(key))
      const [staffId, direction] = key.split('|')
      if (others.length) out.get(doc.id).push(`${nameOf(staffId)} ${direction === 'in' ? 'Travel To' : 'Travel From'} is also in ${list(others.map(o => o.name))}.`)
    }
  }
  return out
}

export const STATUS_LABEL = { reading: 'Reading', ready: 'Ready', attention: 'Needs Attention', failed: 'Failed', saved: 'Saved' }

// Map(id -> { status, blockers (why it cannot be saved), cross, reasons (why Save All skips it) })
//   context { event, existing: trips }
export function evaluate(docs, context, nameOf) {
  const cross = crossFlags(docs, nameOf)
  return new Map(docs.map(doc => {
    const done = (status, reasons = [], blockers = [], others = []) => [doc.id, { status, reasons: [...new Set(reasons)], blockers, cross: others }]
    if (doc.saved) return done('saved')
    if (doc.phase === 'failed') return done('failed', [doc.error || 'Could not be read.'])
    if (doc.phase !== 'read') return done('reading', ['Still being read.'])
    const { plan } = doc
    const blockers = planBlockers(plan, context)
    const others = cross.get(doc.id) || []
    const flags = plan.items.flatMap(i => (chosenParts(i).length ? [nameFlag(i), ...i.trips.flatMap(t => tripFlags(i, t, context)).map(f => f.text), ...attachFlags(i, context).map(f => f.text)].filter(Boolean) : []))
    const fareEntered = plan.items.some(i => chosenParts(i).some(p => ![null, undefined, ''].includes(p.fare ?? p.amount)))
    const reasons = [...blockers, ...others, ...flags, ...(plan.fareBlank && !fareEntered ? ['A fare was left blank.'] : []), ...(!doc.dirty ? doc.problems || [] : []), ...(doc.saveError ? [doc.saveError] : [])]
    return done(reasons.length ? 'attention' : 'ready', reasons, blockers, others)
  }))
}

// One line about a document: who, and where to
export function docSummary(doc, nameOf) {
  if (doc.phase === 'failed') return doc.error || 'Could not be read'
  if (doc.phase !== 'read') return doc.phase === 'reading' ? 'Reading the document…' : 'Waiting'
  const items = doc.plan.items
  if (!items.length) return 'No travel found'
  const who = items.map(i => (i.staffId ? nameOf(i.staffId) : i.passengerName || 'No name'))
  const routes = items.flatMap(i => i.trips.map(t => [t.segments[0]?.from_airport || '?', t.segments[t.segments.length - 1]?.to_airport || '?'].join(' → ')))
  const money = doc.extraction?.total_fare
  const what = routes.length ? [...new Set(routes)].join(', ') : items.some(i => i.attach) ? `Receipt${money === null || money === undefined ? '' : ` $${money.toFixed(2)}`}` : 'No trips'
  return `${[...new Set(who)].join(', ')} · ${what}`
}

// Would closing now lose something? Edits that are not saved; in a batch, also documents that were read (or are being read) and not saved.
export function wouldLose(docs) {
  const open = docs.filter(d => !d.saved)
  if (open.some(d => d.dirty)) return true
  return docs.length > 1 && open.some(d => d.phase === 'queued' || d.phase === 'reading' || (d.phase === 'read' && d.plan.items.some(i => chosenParts(i).length)))
}
