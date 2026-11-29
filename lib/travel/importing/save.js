// Saving reviewed documents into trips. However many documents are saved together, it is ONE Undo.
import { upsertTrip, saveSegments, saveCosts, resolveRework, setAirfareActual } from '../trips.js'
import { uploadReceipt, linkReceipt } from '../receipts.js'
import { fileType } from './limits.js'
import { planWrites } from './plan.js'
import { evaluate } from './batch.js'

// The database and storage calls, as the signed-in user
export const databaseIO = (sb, eventId) => ({
  upload: (file) => uploadReceipt(sb, eventId, file, fileType(file)),
  link: (tripId, stored) => linkReceipt(sb, tripId, stored),
  trip: (staffId, direction, fields) => upsertTrip(sb, eventId, staffId, direction, fields),
  segments: (tripId, segments) => saveSegments(sb, tripId, segments),
  costs: (tripId, costs) => saveCosts(sb, tripId, costs),
  rework: (tripId) => resolveRework(sb, tripId),
  airfare: (tripId, amount) => setAirfareActual(sb, tripId, amount),
})

async function saveOne(io, doc, writes, result) {
  const stored = doc.file ? await io.upload(doc.file) : null // first, so nothing is written if the file cannot be stored
  for (const w of writes) {
    let tripId = w.tripId
    if (w.kind === 'airfare') { result.touched = true; await io.airfare(tripId, w.amount) }
    else {
      tripId = (await io.trip(w.staffId, w.direction, w.fields)).id
      result.touched = true
      await io.segments(tripId, w.segments)
      if (w.costs) await io.costs(tripId, w.costs)
      if (w.resolveRework) await io.rework(tripId)
    }
    if (stored) await io.link(tripId, stored)
  }
}

// Which documents to save, judged against the trips as they are NOW.
//   mode 'all': only documents that are Ready. mode 'one': the given document, if nothing blocks it.
// Returns { jobs: [{ doc, writes }], skipped: [{ id, name, reason }] }
export function chooseDocuments(docs, context, { mode, id, nameOf }) {
  const judged = evaluate(docs, context, nameOf)
  const jobs = [], skipped = []
  for (const doc of docs) {
    if (doc.saved || (mode === 'one' && doc.id !== id)) continue
    const j = judged.get(doc.id)
    const allowed = mode === 'all' ? j.status === 'ready' : doc.phase === 'read' && !j.blockers.length
    const writes = allowed ? planWrites(doc.plan, context) : []
    if (writes.length) jobs.push({ doc, writes })
    else skipped.push({ id: doc.id, name: doc.name, reason: (mode === 'one' ? j.blockers[0] : j.reasons[0]) || 'There is nothing to save.' })
  }
  return { jobs, skipped }
}

export function undoLabel(jobs) {
  if (jobs.length > 1) return `Imported ${jobs.length} documents`
  const writes = jobs[0]?.writes || []
  const trips = writes.filter(w => w.kind === 'trip').length
  if (trips) return `Imported ${trips} ${trips === 1 ? 'trip' : 'trips'}`
  return writes.length === 1 ? 'Added airfare from a receipt' : `Added airfare to ${writes.length} trips`
}

// Save the jobs inside a single undoable(). One document failing does not stop the next.
// Returns [{ id, name, ok, touched, error }]
export async function saveDocuments({ jobs, eventId, io, undoable, onUndo }) {
  const results = jobs.map(({ doc }) => ({ id: doc.id, name: doc.name, ok: false, touched: false, error: null }))
  if (!jobs.length) return results
  await undoable(undoLabel(jobs), [eventId], async () => {
    for (const [i, { doc, writes }] of jobs.entries()) {
      try { await saveOne(io, doc, writes, results[i]); results[i].ok = true } catch (e) { results[i].error = e.message } // caught so the rest still saves, and Undo still covers what did
    }
  }, () => onUndo?.(results.filter(r => r.ok || r.touched).map(r => r.id)))
  return results
}
