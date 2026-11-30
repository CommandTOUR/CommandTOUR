'use client'

// The travel workspace on the event page. Structure follows docs/mockups/travel-workspace.html: a tab strip with the count on each tab
// and "+ Add Traveler" at the right of the Travelers tab. Every tab reads from one shared data load that refreshes after each write.
import { useEffect, useMemo, useRef, useState } from 'react'
import { useProfile } from '@/lib/auth/profile'
import { isEntered } from '@/lib/travel/trips'
import { reconcileNeedsRoom } from '@/lib/travel/rooming'
import { setTravelerFlag } from '@/lib/travel/travelers'
import { getSupabase } from '@/lib/supabase'
import useUndoable from '@/components/staffing/useUndoable'
import TravelersTab from './TravelersTab'
import ImportModal from './ImportModal'
import GroundTab from './GroundTab'
import HotelTab from './HotelTab'
import PerDiemTab from './PerDiemTab'
import CostsTab from './CostsTab'
import useTravelData from './useTravelData'
import { FS, LINE, BTN_P, BTN, personName } from './shared'

export default function TravelWorkspace({ eventId, event }) {
  const { role } = useProfile()
  const canEdit = ['admin', 'manager', 'coordinator'].includes(role) // Finance can see, not edit
  const canSee = canEdit || role === 'finance'
  const [tab, setTab] = useState('travelers')
  const [toast, setToast] = useState('')
  const [modalRequest, setModalRequest] = useState(0)
  const [importing, setImporting] = useState(null) // { staffId | null } while Import Itinerary is open
  const { data, loading, error, reload } = useTravelData(eventId)

  const { undoable, toastElement } = useUndoable({
    tourIdsFor: () => [event?.tour_id],
    onUndone: reload,
    onMessage: (m) => { setToast(m); setTimeout(() => setToast(''), 3000) },
  })

  // A person in a room always has Room checked: anyone already in a room whose box is unchecked gets it checked (and we say so)
  const reconciled = useRef(new Set())
  useEffect(() => {
    if (loading || !canEdit) return
    const missing = reconcileNeedsRoom(data.rooms, data.travelers).filter(id => !reconciled.current.has(id))
    if (!missing.length) return
    missing.forEach(id => reconciled.current.add(id))
    ;(async () => {
      try {
        for (const id of missing) await setTravelerFlag(getSupabase(), eventId, id, 'needs_room', true)
        const names = missing.map(id => personName(data.staffList.find(s => s.id === id))).join(', ')
        console.info('Room checked for people already in a room:', names)
        setToast(`Room Checked For ${names}`); setTimeout(() => setToast(''), 6000)
        reload()
      } catch (e) { console.error('Could not check Room for people already in rooms:', e) }
    })()
  }, [loading, canEdit, data.rooms, data.travelers, data.staffList, eventId, reload])

  const travelerCount = useMemo(() => {
    const ids = new Set(data.assignments.filter(a => a.staff_id).map(a => a.staff_id))
    for (const t of data.trips) if (isEntered(t) && !t.needs_rework) ids.add(t.staff_id)
    return ids.size
  }, [data.assignments, data.trips])

  if (!canSee) return <div style={{ fontSize: FS.body, color: 'var(--text-muted-legible)', padding: 16 }}>You do not have access to travel.</div>

  const TABS = [
    { key: 'travelers', label: `Travelers (${travelerCount})` },
    { key: 'ground', label: `Ground Transport (${data.trips.filter(t => isEntered(t) && !t.needs_rework).length})` },
    { key: 'hotel', label: `Hotel (${data.rooms.length})` },
    { key: 'perdiem', label: `Per Diem (${data.travelers.filter(t => t.per_diem_eligible).length})` },
    { key: 'costs', label: 'Costs' },
  ]

  return (
    <div className="travel-workspace" style={{ display: 'flex', flexDirection: 'column', flex: 1, minHeight: 0, overflow: 'hidden' }}>
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', margin: '0 0 12px', gap: 12, flexShrink: 0 }}>
        <div style={{ display: 'flex', gap: 4, borderBottom: `1px solid ${LINE}`, flex: 1 }}>
          {TABS.map(t => (
            <div key={t.key} role="tab" aria-selected={tab === t.key} onClick={() => setTab(t.key)}
              style={{ padding: '9px 16px', fontSize: FS.tab, fontWeight: 600, cursor: 'pointer', marginBottom: -1, color: tab === t.key ? 'var(--color-info)' : 'var(--text-muted-legible)', borderBottom: `3px solid ${tab === t.key ? 'var(--color-info)' : 'transparent'}` }}>{t.label}</div>
          ))}
        </div>
        {tab === 'travelers' && canEdit && (
          <div style={{ display: 'flex', gap: 8 }}>
            <button type="button" disabled={loading} onClick={() => setImporting({ staffId: null })} style={BTN}>Import Itinerary</button>
            <button type="button" onClick={() => setModalRequest(n => n + 1)} style={BTN_P}>+ Add Traveler</button>
          </div>
        )}
      </div>

      {error && <div role="alert" style={{ fontSize: FS.body, color: 'var(--color-danger)', marginBottom: 8 }}>{error}</div>}
      {loading ? <div style={{ fontSize: FS.body, color: 'var(--text-muted-legible)' }}>Loading…</div> : (
        <>
          {tab === 'travelers' && <TravelersTab eventId={eventId} event={event} data={data} canEdit={canEdit} undoable={undoable} reload={reload} modalRequest={modalRequest} onModalHandled={() => setModalRequest(0)} onImport={(staffId) => setImporting({ staffId })} />}
          {tab === 'ground' && <GroundTab eventId={eventId} data={data} canEdit={canEdit} reload={reload} undoable={undoable} />}
          {tab === 'hotel' && <HotelTab eventId={eventId} event={event} data={data} canEdit={canEdit} reload={reload} undoable={undoable} />}
          {tab === 'costs' && event && <CostsTab eventId={eventId} event={event} data={data} canEdit={canEdit} reload={reload} openTab={setTab} />}
          {tab === 'perdiem' && event && <PerDiemTab eventId={eventId} event={event} data={data} canEdit={canEdit} reload={reload} />}
        </>
      )}
      {importing && event && <ImportModal eventId={eventId} event={event} data={data} preselectedStaffId={importing.staffId} undoable={undoable} reload={reload} onClose={() => setImporting(null)} />}
      {toastElement}
      {toast && <div style={{ position: 'fixed', bottom: 80, left: '50%', transform: 'translateX(-50%)', zIndex: 100000, background: '#33FF99', color: '#0a1628', borderRadius: 10, padding: '10px 20px', fontSize: FS.body, fontWeight: 600, boxShadow: '0 4px 20px rgba(0,0,0,0.4)', whiteSpace: 'nowrap' }}>✓ {toast}</div>}
    </div>
  )
}
