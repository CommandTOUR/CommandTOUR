'use client'

// Per Diem: rates and meal times, the meals the venue provides each day, and what each eligible traveler is owed.
// Calculation lives in lib/travel/perDiem.js (see the rules there).
import { useEffect, useMemo, useRef, useState } from 'react'
import { quickToast } from '@/lib/quickToast'
import { getSupabase } from '@/lib/supabase'
import { computePerDiem, estimateLabel, daysBetween, MEALS } from '@/lib/travel/perDiem'
import { missingInfo } from '@/lib/travel/missing'
import MissingWarning from './MissingWarning'
import { getOrCreateRates, saveRate, setMealProvided } from '@/lib/travel/perDiemData'
import { setTravelerFlag } from '@/lib/travel/travelers'
import { formatTime } from '@/lib/travel/time'
import { withOffset } from '@/lib/travel/arrival'
import { TableShell, BodyRow, EmptyRow, TotalRow } from './DataTable'
import { FS, LINE, SMALL_LABEL, CARD, Check, InlineMoney, fmtDay, personName, money, SectionHead, Empty, StatTile, CARD_PAD, BLOCK_GAP, TILE_FIELD } from './shared'

const muted = { color: 'var(--text-muted-legible)' }
const MEAL_LABEL = { breakfast: 'Breakfast', lunch: 'Lunch', dinner: 'Dinner' }
const LETTER = { breakfast: 'B', lunch: 'L', dinner: 'D' }
const shortDay = (d) => { const m = /^\d{4}-(\d{2})-(\d{2})/.exec(d || ''); return m ? `${+m[1]}/${+m[2]}` : '' }
// A travel start or end. A time nobody entered is never shown as if it were known.
const NO_TIME = { event: 'Event Date', no_time: 'No Time' }
const stamp = (v, source, offset) => { const m = /^(\d{4}-\d{2}-\d{2})T(\d{2}:\d{2})/.exec(v || ''); return m ? `${fmtDay(m[1])} · ${NO_TIME[source] || withOffset(formatTime(m[2]), offset)}` : '—' }

export default function PerDiemTab({ eventId, event, data, canEdit, reload }) {
  const { assignments, trips, travelers, meals, rates, perDiemSettings, staffList } = data
  const [busy, setBusy] = useState(false)
  const seeded = useRef(false)

  // first use: copy the company defaults into this event's rates
  useEffect(() => {
    if (rates || seeded.current || !canEdit) return
    seeded.current = true
    getOrCreateRates(getSupabase(), eventId, perDiemSettings).then(reload).catch(e => console.error('Could not create per diem rates:', e))
  }, [rates, canEdit, eventId, perDiemSettings, reload])

  const effRates = rates || perDiemSettings.rates
  const mealTimes = perDiemSettings.mealTimes
  const guard = async (fn) => {
    if (!canEdit) return
    setBusy(true)
    try { await fn() } catch (e) { console.error(e); quickToast(`Could not save: ${e.message}`) }
    setBusy(false)
    reload()
  }

  const roleOf = (id) => assignments.find(a => a.staff_id === id)?.position?.title || '—'
  const eligible = useMemo(() => travelers.filter(t => t.per_diem_eligible), [travelers])
  const tripsByStaff = useMemo(() => { const m = new Map(); for (const t of trips) { (m.get(t.staff_id) || m.set(t.staff_id, []).get(t.staff_id)).push(t) } return m }, [trips])
  const provided = useMemo(() => new Map(meals.map(m => [m.meal_date, m])), [meals])
  const result = useMemo(() => computePerDiem({ travelers: eligible, tripsByStaff, event, rates: effRates, mealTimes, provided }), [eligible, tripsByStaff, event, effRates, mealTimes, provided])

  const eventDays = useMemo(() => {
    const set = new Set(daysBetween(event?.load_in_date, event?.load_out_date))
    for (const r of result.rows) for (const d of r.days) set.add(d.date)
    return [...set].sort()
  }, [event, result])

  const nameOf = (id) => personName(staffList.find(s => s.id === id) || assignments.find(a => a.staff_id === id)?.staff)
  const byStaff = (id) => travelers.find(t => t.staff_id === id)
  const missingFor = (id) => ['in', 'out'].flatMap(direction => (tripsByStaff.get(id) || []).filter(t => t.direction === direction)
    .flatMap(t => missingInfo(t).map(m => `${direction === 'in' ? 'Travel To' : 'Travel From'}: ${m.label}`)))
  const unknown = result.rows.some(r => r.unknown)
  const totalNote = unknown ? 'Not Complete: Dates Missing' : result.estimated ? 'Includes Estimates' : ''

  const cols = [
    { key: 'name', label: 'Name', width: 220, wrap: true, render: r => (<div style={{ lineHeight: 1.3 }}><div style={{ display: 'flex', alignItems: 'center', gap: 8 }}><b>{nameOf(r.staff_id)}</b><MissingWarning labels={missingFor(r.staff_id)} /></div><div style={{ fontSize: FS.small, ...muted }}>{roleOf(r.staff_id)}</div>{r.estimated && <div data-estimate="" style={{ fontSize: FS.header, fontStyle: 'italic', ...muted }}>{estimateLabel(r)}</div>}</div>) },
    { key: 'start', label: 'Travel Start', width: 165, wrap: true, render: r => stamp(r.start, r.startSource) },
    { key: 'end', label: 'Travel End', width: 165, wrap: true, render: r => stamp(r.end, r.endSource, r.endOffset) },
    { key: 'strip', label: 'Day-By-Day', flex: true, min: 300, wrap: true, render: r => (
      <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
        {r.days.map(d => (
          <div key={d.date} title={`${fmtDay(d.date)}: ${money(d.total)}`} style={{ textAlign: 'center', minWidth: 42 }}>
            <div style={{ fontSize: FS.header, ...muted }}>{shortDay(d.date)}</div>
            <div style={{ display: 'flex', gap: 2, justifyContent: 'center' }}>
              {MEALS.map(m => (
                <span key={m} title={`${MEAL_LABEL[m]}: ${d.meals[m].provided ? 'Provided By The Venue' : d.meals[m].owed ? 'Owed' : 'Not Owed'}`}
                  style={{ fontSize: FS.small, fontWeight: d.meals[m].owed ? 700 : 400, width: 12, textAlign: 'center', color: d.meals[m].owed ? 'var(--color-success)' : 'var(--text-muted-legible)', textDecoration: d.meals[m].provided ? 'line-through' : 'none' }}>{LETTER[m]}</span>
              ))}
            </div>
          </div>
        ))}
      </div>) },
    { key: 'extra', label: 'Extra Day', width: 72, align: 'center', render: r => <Check checked={!!byStaff(r.staff_id)?.extra_day} disabled={!canEdit} label={`Extra Day For ${nameOf(r.staff_id)}`} onChange={() => guard(() => setTravelerFlag(getSupabase(), eventId, r.staff_id, 'extra_day', !byStaff(r.staff_id)?.extra_day))} /> },
    { key: 'total', label: 'Total Owed', width: 100, align: 'right', render: r => (r.unknown ? <><b>—</b><div style={{ fontSize: FS.header, fontStyle: 'italic', ...muted }}>No Dates</div></> : <><b>{money(r.total)}</b>{r.estimated && <div style={{ fontSize: FS.header, fontStyle: 'italic', ...muted }}>Estimated</div>}</>) },
  ]

  return (
    <div style={{ flex: 1, minHeight: 0, overflowY: 'auto', paddingBottom: 12 }}>
      <div style={{ display: 'flex', gap: BLOCK_GAP, marginBottom: 8, flexWrap: 'wrap' }}>
        {MEALS.map(m => (
          <StatTile key={m} label={`${MEAL_LABEL[m]} · ${formatTime(mealTimes[m])}`}>
            <div style={TILE_FIELD}><InlineMoney ariaLabel={`${MEAL_LABEL[m]} Rate`} disabled={!canEdit || !rates || busy} value={effRates[`${m}_rate`]} onSave={v => guard(() => saveRate(getSupabase(), eventId, `${m}_rate`, v))} /></div>
          </StatTile>
        ))}
        <StatTile label="Full Day">{money(MEALS.reduce((a, m) => a + (Number(effRates[`${m}_rate`]) || 0), 0))}</StatTile>
        <StatTile label={`Total Owed · ${eligible.length} ${eligible.length === 1 ? 'Traveler' : 'Travelers'}`}>{money(result.total)}{totalNote && <div data-total-note="" style={{ fontSize: FS.small, fontWeight: 600, ...muted }}>{totalNote}</div>}</StatTile>
      </div>
      <div style={{ fontSize: FS.small, ...muted, marginBottom: BLOCK_GAP }}>Rates start from the company defaults and can be changed for this event. Meal times come from Settings, Travel.</div>

      <div style={{ ...CARD, padding: CARD_PAD, marginBottom: BLOCK_GAP }}>
        <div style={{ ...SMALL_LABEL, marginBottom: 8 }}>Meals Provided By The Venue</div>
        {eventDays.length === 0 ? <Empty title="No Event Dates Yet" hint="Add load-in and load-out dates to the event to mark meals the venue provides." /> : (
          <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap' }}>
            {eventDays.map(d => (
              <div key={d} style={{ border: `1px solid ${LINE}`, borderRadius: 6, padding: '6px 10px', minWidth: 118 }}>
                <div style={{ fontSize: FS.small, fontWeight: 600, marginBottom: 4 }}>{fmtDay(d)}</div>
                {MEALS.map(m => (
                  <label key={m} style={{ display: 'flex', alignItems: 'center', gap: 6, fontSize: FS.body, cursor: canEdit ? 'pointer' : 'default' }}>
                    <Check checked={!!provided.get(d)?.[`${m}_provided`]} disabled={!canEdit || busy} label={`${MEAL_LABEL[m]} Provided On ${fmtDay(d)}`} onChange={() => guard(() => setMealProvided(getSupabase(), eventId, d, m, !provided.get(d)?.[`${m}_provided`]))} />
                    {MEAL_LABEL[m]}
                  </label>
                ))}
              </div>
            ))}
          </div>
        )}
      </div>

      <SectionHead title="Per Diem By Traveler" />
      <TableShell cols={cols}>
        {result.rows.length === 0 && <EmptyRow cols={cols}><Empty title="No Eligible Travelers Yet" hint="Check Per Diem for a traveler on the Travelers tab." /></EmptyRow>}
        {result.rows.map(r => <BodyRow key={r.staff_id} cols={cols} row={r} hover={false} />)}
        {result.rows.length > 0 && <TotalRow cols={cols}>Per Diem Total · {money(result.total)}{totalNote ? ` · ${totalNote}` : ''}</TotalRow>}
      </TableShell>
      <div style={{ marginTop: 8, fontSize: FS.small, ...muted }}>A meal is owed when travel starts before the meal time and ends after it, unless the venue provides it. Travel Start and End come from the trips. Without a trip date the event date is used, and without a time the whole day is counted; either way the row is marked Estimated.</div>
    </div>
  )
}
