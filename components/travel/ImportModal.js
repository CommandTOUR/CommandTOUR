'use client'

// Import Itinerary: choose up to 10 files (or paste one text), each is read on its own, you check "What We Found" for each, then save.
// Nothing is written until you save. Whatever is saved together is one Undo. Closing with unsaved work asks first.
import { useEffect, useMemo, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { getSupabase } from '@/lib/supabase'
import { listTripsForEvent } from '@/lib/travel/trips'
import { buildPlan, chosenParts } from '@/lib/travel/importing/plan'
import { runQueue, readDocument, batchTotals, sendTotals, evaluate, wouldLose } from '@/lib/travel/importing/batch'
import { databaseIO, chooseDocuments, saveDocuments } from '@/lib/travel/importing/save'
import { MAX_TEXT } from '@/lib/travel/importing/limits'
import { Z_POPUP } from '@/components/staffing/shared'
import ImportInput from './ImportInput'
import ImportList from './ImportList'
import ImportReview from './ImportReview'
import { FONT, FS, LINE, CARD, CARD_PAD, BLOCK_GAP, BTN, BTN_P, BTN_S, personName } from './shared'

const muted = { color: 'var(--text-muted-legible)' }
const EMPTY_INPUT = { files: [], text: '', errors: [] }
const plural = (n, word) => `${n} ${word}${n === 1 ? '' : 's'}`
const COUNTS = [['ready', 'Ready'], ['attention', 'Need Attention', 'Needs Attention'], ['reading', 'Reading'], ['failed', 'Failed'], ['saved', 'Saved']]

function saveProblem(result) {
  const why = /bucket not found|trip_files/i.test(result.error || '') ? 'Receipt storage is not set up yet (its SQL has not been run).' : result.error
  return result.touched ? `Not everything was saved: ${why} Use Undo to take back what was.` : `Nothing was saved: ${why}`
}

export default function ImportModal({ eventId, event, data, preselectedStaffId, undoable, reload, onClose }) {
  const [input, setInput] = useState(EMPTY_INPUT)
  const [docs, setDocs] = useState([]) // empty = still choosing
  const [current, setCurrent] = useState(null)
  const [staff, setStaff] = useState(data.staffList)
  const [saving, setSaving] = useState(false)
  const [report, setReport] = useState(null) // after a save: { saved: [names], skipped: [{ id, name, reason }] }
  const abort = useRef(null)
  const lookups = useRef(null)
  const seq = useRef(0)
  const body = useRef(null)

  const eventIds = useMemo(() => new Set(data.assignments.map(a => a.staff_id).filter(Boolean)), [data.assignments])
  const context = { event, existing: data.trips }
  const nameOf = (id) => personName(staff.find(s => s.id === id))
  const judged = evaluate(docs, context, nameOf)
  const batch = docs.length > 1
  const doc = docs.find(d => d.id === current) || null
  const lose = wouldLose(docs)
  const reading = docs.some(d => d.phase === 'queued' || d.phase === 'reading')
  const dim = (off) => (off ? { opacity: 0.6, cursor: 'default' } : {})

  const patch = (id, change) => setDocs(list => list.map(d => (d.id === id ? { ...d, ...change } : d)))

  useEffect(() => () => abort.current?.abort(), []) // closing stops reading: no further documents are sent
  useEffect(() => { if (report && body.current) body.current.scrollTop = 0 }, [report]) // what was and was not saved is at the top
  useEffect(() => {
    if (!lose) return
    const warn = (e) => { e.preventDefault(); e.returnValue = '' }
    window.addEventListener('beforeunload', warn)
    return () => window.removeEventListener('beforeunload', warn)
  }, [lose])
  useEffect(() => {
    const onKey = (e) => { if (e.key === 'Escape' && !docs.length) onClose() }
    document.addEventListener('keydown', onKey)
    return () => document.removeEventListener('keydown', onKey)
  }, [onClose, docs.length])

  const mayDiscard = () => !lose || window.confirm('Discard Changes?')
  const close = () => { if (!saving && mayDiscard()) onClose() }
  const startOver = () => {
    if (!mayDiscard()) return
    abort.current?.abort(); abort.current = null
    setDocs([]); setCurrent(null); setReport(null); setInput(EMPTY_INPUT)
  }

  // ── reading ─────────────────────────────────────────────────────────────
  const loadLookups = async () => {
    // extra name spellings for matching (passport names are how tickets are usually written)
    const full = await getSupabase().from('staff').select('id, first_name, last_name, display_name, passport_given_names, passport_surname, passport_name').order('last_name', { ascending: true })
    const people = full.data || data.staffList
    const airports = new Map((await import('@/lib/airports.json')).default.map(a => [a.iata, a]))
    setStaff(people)
    return { people, airportCity: (code) => airports.get(code) || null }
  }
  const read = async (list) => {
    const controller = abort.current || (abort.current = new AbortController())
    const { signal } = controller
    list.forEach(d => patch(d.id, { phase: 'queued', error: null }))
    const results = await runQueue(list, async (d) => {
      patch(d.id, { phase: 'reading' })
      try {
        const answer = await readDocument((...a) => window.fetch(...a), d, signal)
        lookups.current ||= loadLookups().catch(e => { lookups.current = null; throw e }) // loaded once; a failure is tried again next time
        const { people, airportCity } = await lookups.current
        const plan = buildPlan(answer.extraction, { event, staff: people, eventIds, airportCity, preselectedStaffId })
        patch(d.id, { phase: 'read', extraction: answer.extraction, problems: answer.problems || [], plan })
        return answer
      } catch (e) { patch(d.id, { phase: 'failed', error: e.message || 'Import failed.' }); throw e }
    }, { signal })
    if (list.length > 1 && !signal.aborted) sendTotals((...a) => window.fetch(...a), batchTotals(results))
  }
  const start = () => {
    if (!input.files.length && !input.text.trim()) { setInput({ ...input, errors: ['Paste the text or choose a file first.'] }); return }
    if (!input.files.length && input.text.length > MAX_TEXT) { setInput({ ...input, errors: ['That text is too long. Paste just the part with the travel details.'] }); return }
    const blank = (name, file, text) => ({ id: `d${++seq.current}`, name, file, text, phase: 'queued', error: null, extraction: null, problems: [], plan: null, dirty: false, saved: false, saveError: null })
    const list = input.files.length ? input.files.map(f => blank(f.name, f, '')) : [blank('Pasted Text', null, input.text)]
    setDocs(list); setCurrent(list[0].id); setReport(null)
    read(list)
  }

  // ── saving ──────────────────────────────────────────────────────────────
  const save = async (mode, id) => {
    setSaving(true); setReport(null)
    try {
      const sb = getSupabase()
      const fresh = await listTripsForEvent(sb, eventId) // judge against the trips as they are now, not as they were when this opened
      const { jobs, skipped } = chooseDocuments(docs, { event, existing: fresh }, { mode, id, nameOf })
      const results = await saveDocuments({
        jobs, eventId, io: databaseIO(sb, eventId), undoable,
        onUndo: (ids) => { setDocs(list => list.map(d => (ids.includes(d.id) ? { ...d, saved: false, saveError: null } : d))); setReport(null) },
      })
      setDocs(list => list.map(d => { const r = results.find(x => x.id === d.id); return !r ? d : r.ok ? { ...d, saved: true, saveError: null } : { ...d, saveError: saveProblem(r) } }))
      await reload()
      const failed = results.filter(r => !r.ok).map(r => ({ id: r.id, name: r.name, reason: saveProblem(r) }))
      const saved = results.filter(r => r.ok).map(r => r.name)
      const everything = docs.every(d => d.saved || results.some(r => r.id === d.id && r.ok))
      if (everything && saved.length) { setSaving(false); onClose(); return }
      setReport({ saved, skipped: [...failed, ...skipped] })
    } catch (e) {
      console.error('Import save failed:', e.message)
      setReport({ saved: [], skipped: [{ id: 'all', name: 'Save', reason: `Nothing was saved: ${e.message}` }] })
    }
    setSaving(false)
  }

  // ── screen ──────────────────────────────────────────────────────────────
  const verdict = doc ? judged.get(doc.id) : null
  const canSave = !!doc && doc.phase === 'read' && !doc.saved && !verdict.blockers.length && doc.plan.items.some(i => chosenParts(i).length)
  const count = (s) => docs.filter(d => judged.get(d.id).status === s).length
  const ready = count('ready')
  const note = !docs.length ? 'Files are stored only when you save.'
    : batch ? COUNTS.filter(([s]) => count(s)).map(([s, many, one = many]) => `${count(s)} ${count(s) === 1 ? one : many}`).join(' · ')
      : doc?.phase === 'read' && !doc.saved ? (verdict.blockers[0] || (doc.file ? 'The original file is stored privately and linked to each trip saved.' : 'Pasted text has no file, so no receipt is stored.')) : ''

  const panel = () => {
    if (!doc) return null
    if (doc.phase === 'queued' || doc.phase === 'reading') return <div role="status" style={{ fontSize: FS.body, ...muted, padding: '24px 0' }}>{doc.phase === 'reading' ? 'Reading the document…' : 'Waiting to be read…'}</div>
    if (doc.phase === 'failed') return (
      <div style={{ ...CARD, padding: CARD_PAD }}>
        <div role="alert" style={{ fontSize: FS.body, color: 'var(--color-danger)', marginBottom: 8 }}>{doc.error}</div>
        <button type="button" disabled={reading} title={reading ? 'Wait until the other documents have been read' : undefined} onClick={() => read([doc])} style={{ ...BTN_S, ...dim(reading) }}>Try Again</button>
      </div>
    )
    if (doc.saved) return <div role="status" style={{ ...CARD, padding: CARD_PAD, fontSize: FS.body }}><b>Saved.</b> Use Undo straight away to take it back, or change the trips on the Travelers tab.</div>
    return (
      <fieldset disabled={saving} style={{ border: 'none', margin: 0, padding: 0, minWidth: 0 }}>
        {doc.saveError && <div role="alert" style={{ fontSize: FS.body, color: 'var(--color-danger)', marginBottom: 8 }}>{doc.saveError}</div>}
        <ImportReview key={doc.id} doc={doc} cross={verdict.cross} context={context} staff={staff} eventIds={eventIds}
          onChange={(change) => { setDocs(list => list.map(d => (d.id === doc.id ? { ...d, plan: change(d.plan), dirty: true, saveError: null } : d))); setReport(null) }} />
      </fieldset>
    )
  }

  if (typeof document === 'undefined') return null
  return createPortal(
    <div className="travel-modal" style={{ position: 'fixed', inset: 0, zIndex: Z_POPUP, display: 'flex', alignItems: 'flex-start', justifyContent: 'center', background: 'rgba(20,33,58,0.45)', padding: '36px 20px', fontFamily: FONT }}>
      <div role="dialog" aria-modal="true" aria-label="Import Itinerary" style={{ background: 'var(--surface-card)', border: `1px solid ${LINE}`, borderRadius: 10, width: batch ? 1240 : 960, maxWidth: '100%', maxHeight: '100%', display: 'flex', flexDirection: 'column', boxShadow: '0 20px 60px rgba(20,33,58,0.3)', color: 'var(--text-primary)' }}>
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', padding: '14px 20px', borderBottom: `1px solid ${LINE}` }}>
          <div style={{ fontSize: FS.title, fontWeight: 700 }}>Import Itinerary Or Receipt{preselectedStaffId ? ` · ${nameOf(preselectedStaffId)}` : ''}</div>
          <button type="button" onClick={close} disabled={saving} style={BTN_S}>Close</button>
        </div>

        <div ref={body} data-import-body="" style={{ padding: '16px 20px', overflowY: 'auto', minHeight: 0 }}>
          {!docs.length ? <ImportInput value={input} onChange={setInput} /> : (
            <>
              {report && (
                <div data-import-report="" role="status" style={{ ...CARD, padding: CARD_PAD, marginBottom: BLOCK_GAP, fontSize: FS.body }}>
                  <b>{report.saved.length ? `Saved ${plural(report.saved.length, 'Document')}` : 'Nothing Was Saved'}</b>
                  {report.skipped.length > 0 && (
                    <>
                      <div style={{ marginTop: 4 }}>Not Saved:</div>
                      <ul style={{ margin: '2px 0 0', paddingLeft: 18 }}>{report.skipped.map(s => <li key={s.id}><b>{s.name}</b>: {s.reason}</li>)}</ul>
                    </>
                  )}
                </div>
              )}
              <div style={{ display: 'flex', gap: BLOCK_GAP, alignItems: 'flex-start' }}>
                {batch && <ImportList docs={docs} judged={judged} current={current} onPick={(id) => { setCurrent(id); if (body.current) body.current.scrollTop = 0 }} nameOf={nameOf} />}
                <div style={{ flex: 1, minWidth: 0 }}>{panel()}</div>
              </div>
            </>
          )}
        </div>

        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 12, padding: '14px 20px', borderTop: `1px solid ${LINE}`, background: 'var(--surface-raised, rgba(0,0,0,0.03))', borderRadius: '0 0 10px 10px', flexWrap: 'wrap' }}>
          <span data-import-footnote="" style={{ fontSize: FS.small, ...muted, flex: 1, minWidth: 200 }}>{note}</span>
          <div style={{ display: 'flex', gap: 8 }}>
            {!docs.length ? (
              <>
                <button type="button" onClick={close} style={BTN}>Cancel</button>
                <button type="button" onClick={start} style={BTN_P}>{input.files.length > 1 ? `Read ${input.files.length} Documents` : 'Read Document'}</button>
              </>
            ) : (
              <>
                <button type="button" disabled={saving} onClick={startOver} style={BTN}>Start Over</button>
                <button type="button" disabled={saving || !canSave} onClick={() => save('one', doc.id)} style={{ ...(batch ? BTN : BTN_P), ...dim(saving || !canSave) }}>{batch ? 'Save This Document' : saving ? 'Saving…' : 'Save'}</button>
                {batch && <button type="button" disabled={saving || !ready} onClick={() => save('all')} style={{ ...BTN_P, ...dim(saving || !ready) }}>{saving ? 'Saving…' : `Save All Ready (${ready})`}</button>}
              </>
            )}
          </div>
        </div>
      </div>
    </div>,
    document.body
  )
}
