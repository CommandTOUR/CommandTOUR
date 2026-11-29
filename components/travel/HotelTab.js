'use client'

// Hotel: a summary bar, the rooming list grouped by cost group (left) and a sidebar of travelers who still need a room plus totals (right).
// Drag a name onto a cost group to start a room, onto a room to add a roommate, between rooms to move, or back to the sidebar to unassign.
// Plans for every drop come from lib/travel/rooming.js; every change has the Undo toast.
import { useMemo, useRef, useState, useEffect } from 'react'
import { createPortal } from 'react-dom'
import { quickToast } from '@/lib/quickToast'
import { getSupabase } from '@/lib/supabase'
import { saveHotel, addRoom, updateRoom, deleteRoom, runRoomOps } from '@/lib/travel/hotelData'
import { setTravelerFlag } from '@/lib/travel/travelers'
import { hotelTotals, ROOM_TYPES } from '@/lib/travel/hotelCost'
import { planDrop, planSelectionDrop, planRoomToGroup, roomHasSpace, isHoldRoom, sheetRows, guestsAdded, searchGuests } from '@/lib/travel/rooming'
import { useAnchoredMenu } from '@/components/staffing/popup'
import { Z_MENU } from '@/components/staffing/shared'
import { TableShell, BodyRow, GroupRow, EmptyRow, TotalRow, FullRow } from './DataTable'
import HotelSettingsModal from './HotelSettingsModal'
import { downloadRoomingXlsx } from './roomingExport'
import { Chevron, Caret, DatePick, PickText, PickMenu, Typeahead } from './cells'
import { FS, LINE, SMALL_LABEL, BTN_S, BTN_P, CARD, Check, InlineInput, fmtDay, personName, money, SectionHead, Empty, CARD_PAD, BLOCK_GAP, BTN_XS, LINK_BTN } from './shared'

const muted = { color: 'var(--text-muted-legible)' }
const searchBox = { fontFamily: 'inherit', fontSize: FS.body, width: '100%', boxSizing: 'border-box', padding: '5px 8px', border: `1px solid ${LINE}`, borderRadius: 6, background: 'var(--surface-card)', color: 'var(--text-primary)', outline: 'none' }
const NO_GROUP = 'No Cost Group'
const link = LINK_BTN
const DROP_OK = { outline: '2px solid var(--color-info)', outlineOffset: -2, background: 'color-mix(in srgb, var(--color-info) 8%, transparent)' }
const DROP_HOT = { outline: '2px solid var(--color-info)', outlineOffset: -2, background: 'color-mix(in srgb, var(--color-info) 20%, transparent)' }
const handle = { cursor: 'grab', color: 'var(--text-muted-legible)', fontSize: FS.body, userSelect: 'none', lineHeight: 1, flexShrink: 0 }

// "Assign To…" click fallback for a name tile
function AssignMenu({ staffId, groups, rooms, nameOf, onAssign }) {
  const [open, setOpen] = useState(false)
  const anchorRef = useRef(null)
  const menuRef = useRef(null)
  const open1 = rooms.filter(roomHasSpace)
  const style = useAnchoredMenu(anchorRef, open, 240, Math.min(320, (groups.length + open1.length) * 30 + 40))
  useEffect(() => {
    if (!open) return
    const onDown = (e) => { if (!menuRef.current?.contains(e.target) && !anchorRef.current?.contains(e.target)) setOpen(false) }
    const onKey = (e) => { if (e.key === 'Escape') setOpen(false) }
    document.addEventListener('mousedown', onDown); document.addEventListener('keydown', onKey)
    return () => { document.removeEventListener('mousedown', onDown); document.removeEventListener('keydown', onKey) }
  }, [open])
  const item = { padding: '5px 8px', borderRadius: 6, cursor: 'pointer', fontSize: FS.body, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }
  const hover = { onMouseEnter: e => { e.currentTarget.style.background = 'var(--glass-tile-hover)' }, onMouseLeave: e => { e.currentTarget.style.background = 'transparent' } }
  return (
    <>
      <button ref={anchorRef} type="button" onClick={() => setOpen(o => !o)} style={BTN_XS}>Assign To…</button>
      {open && style && createPortal(
        <div ref={menuRef} role="menu" style={{ ...style, zIndex: Z_MENU, overflowY: 'auto', background: 'var(--surface-card)', border: `1px solid ${LINE}`, borderRadius: 10, padding: 4, boxShadow: '0 8px 28px rgba(0,0,0,0.35)', boxSizing: 'border-box' }}>
          <div style={{ ...SMALL_LABEL, padding: '4px 8px' }}>Start A New Room In</div>
          {groups.map(g => <div key={g || 'none'} role="menuitem" {...hover} style={item} onClick={() => { setOpen(false); onAssign({ type: 'group', group: g }) }}>{g || NO_GROUP}</div>)}
          {open1.length > 0 && <div style={{ ...SMALL_LABEL, padding: '8px 8px 4px' }}>Add As A Roommate</div>}
          {open1.map(r => <div key={r.id} role="menuitem" {...hover} style={item} onClick={() => { setOpen(false); onAssign({ type: 'room', roomId: r.id }) }}>{r.staff_id_1 ? nameOf(r.staff_id_1) : (r.notes || 'Hold Row')}{r.cost_group ? ` · ${r.cost_group}` : ''}</div>)}
        </div>, document.body)}
    </>
  )
}

// The "⋯" menu at the end of a room row (shown on hover): Delete Room, Move To Cost Group…
function RoomMenu({ room, groups, onDelete, onMove }) {
  const [step, setStep] = useState(null) // null | 'root' | 'groups'
  const ref = useRef(null)
  const current = room.cost_group || ''
  const options = step === 'groups'
    ? [{ group: 'Move To Cost Group', items: groups.map(g => ({ value: g, label: g || NO_GROUP, disabled: g === current })) }]
    : [{ value: 'move', label: 'Move To Cost Group…' }, { value: 'delete', label: 'Delete Room' }]
  return (
    <>
      <button ref={ref} type="button" className="row-more" aria-label="Room Actions" title="Room Actions" aria-expanded={!!step} onClick={() => setStep(s0 => (s0 ? null : 'root'))}>⋯</button>
      <PickMenu anchorRef={ref} open={!!step} onClose={() => setStep(null)} options={options} value={step === 'groups' ? current : null} width={210}
        onPick={(v) => { if (step === 'groups') onMove(v); else if (v === 'move') setStep('groups'); else onDelete() }} />
    </>
  )
}

export default function HotelTab({ eventId, event, data, canEdit, reload, undoable }) {
  const { hotel, rooms, assignments, staffList, travelers, trips, costGroups } = data
  const [busy, setBusy] = useState(false)
  const [settingsOpen, setSettingsOpen] = useState(false)
  const [collapsed, setCollapsed] = useState(() => new Set())
  const [typingRoom, setTypingRoom] = useState('') // hold (or empty) room whose Guest 1 is being typed into
  const [drag, setDrag] = useState(null) // { staffId, fromRoomId, roomId } while something is being dragged
  const [hover, setHover] = useState('')
  const [search, setSearch] = useState('')
  const [selected, setSelected] = useState(() => new Set()) // people ticked in Needs A Room
  const [pair, setPair] = useState(false)
  const [assignOpen, setAssignOpen] = useState(false)
  const [roommateFor, setRoommateFor] = useState('') // room id whose empty Guest 2 is being typed into
  const lastTick = useRef(null)
  const assignRef = useRef(null)
  const dragRef = useRef(null)
  const people = useMemo(() => assignments.filter(a => a.staff_id), [assignments])
  const nameOf = (id) => personName(staffList.find(s => s.id === id) || people.find(p => p.staff_id === id)?.staff)

  const tripsByStaff = useMemo(() => { const m = new Map(); for (const t of trips) { (m.get(t.staff_id) || m.set(t.staff_id, []).get(t.staff_id)).push(t) } return m }, [trips])
  const totals = useMemo(() => hotelTotals(rooms, hotel || {}, tripsByStaff, costGroups), [rooms, hotel, tripsByStaff, costGroups])
  const sheet = useMemo(() => sheetRows(totals.rows, nameOf, costGroups), [totals, costGroups, staffList, assignments]) // eslint-disable-line react-hooks/exhaustive-deps
  const roomed = useMemo(() => new Set(rooms.flatMap(r => [r.staff_id_1, r.staff_id_2]).filter(Boolean)), [rooms])
  const needsRoom = useMemo(() => travelers.filter(t => t.needs_room && !roomed.has(t.staff_id)).map(t => t.staff_id), [travelers, roomed])
  const strangers = useMemo(() => {
    const q = search.trim().toLowerCase()
    if (!q) return []
    const taken = new Set([...people.map(p => p.staff_id), ...needsRoom, ...roomed])
    return staffList.filter(s => !taken.has(s.id) && personName(s).toLowerCase().includes(q)).slice(0, 6)
  }, [search, staffList, people, needsRoom, roomed])

  const selectedIds = needsRoom.filter(id => selected.has(id)) // in list order
  const tick = (id, e) => {
    const index = needsRoom.indexOf(id)
    setSelected(prev => {
      const next = new Set(prev)
      if (e?.shiftKey && lastTick.current !== null) {
        const [a, b] = [lastTick.current, index].sort((x, y) => x - y)
        needsRoom.slice(a, b + 1).forEach(x => next.add(x))
      } else if (next.has(id)) next.delete(id)
      else next.add(id)
      return next
    })
    lastTick.current = index
  }
  const clearSelection = () => { setSelected(new Set()); setPair(false); lastTick.current = null }
  const allGroups = [...costGroups, ''].filter((g, i, a) => a.indexOf(g) === i)
  const eventIds = useMemo(() => new Set(people.map(p => p.staff_id)), [people])
  const findGuests = (text) => searchGuests(text, staffList.map(x => ({ id: x.id, name: personName(x) })), eventIds, roomed)

  const guard = async (fn, message) => {
    if (!canEdit) return
    setBusy(true)
    try { await undoable(message, [eventId], fn) } catch (e) { console.error(e); quickToast(`Could not save: ${e.message}`) }
    setBusy(false)
    reload()
  }
  const sb = () => getSupabase()
  const upd = (id, patch, message = 'Room updated') => guard(() => updateRoom(sb(), id, patch), message)

  // ── drag and drop ───────────────────────────────────────────────────────
  const startDrag = (d) => (e) => {
    dragRef.current = d; setDrag(d)
    e.dataTransfer.effectAllowed = 'move'
    try { e.dataTransfer.setData('text/plain', d.staffId || d.roomId || d.staffIds?.join(',') || '') } catch {}
    if (d.staffIds) { // several people drag together: the drag image says how many
      const ghost = document.createElement('div')
      ghost.textContent = `${d.staffIds.length} People`
      Object.assign(ghost.style, { position: 'fixed', top: '-1000px', left: '-1000px', padding: '6px 12px', borderRadius: '8px', background: 'var(--color-info)', color: 'var(--text-on-info)', font: '600 13px sans-serif', whiteSpace: 'nowrap' })
      document.body.appendChild(ghost)
      e.dataTransfer.setDragImage(ghost, 12, 12)
      setTimeout(() => ghost.remove(), 0)
    }
  }
  // a ticked tile drags the whole selection; an unticked one drags only itself
  const tileDrag = (id) => (selected.has(id) && selectedIds.length > 1 ? { staffIds: selectedIds, fromRoomId: null } : { staffId: id, fromRoomId: null })
  const endDrag = () => { dragRef.current = null; setDrag(null); setHover('') }
  const validTarget = (t) => {
    if (!drag) return false
    if (drag.roomId) return t.type === 'group' // a whole room only changes cost group
    if (drag.staffIds) return t.type === 'group' || (t.type === 'room' && rooms.some(r => r.id === t.roomId && isHoldRoom(r)))
    if (t.type === 'group') return true
    if (t.type === 'unassign') return !!drag.fromRoomId
    const room = rooms.find(r => r.id === t.roomId)
    return !!room && room.id !== drag.fromRoomId && roomHasSpace(room)
  }
  // several people dropped on a room are accepted only to say why that does not work
  const acceptsDrop = (t) => validTarget(t) || (!!drag?.staffIds && t.type === 'room')
  const dropProps = (t, key) => ({
    onDragOver: (e) => { if (acceptsDrop(t)) { e.preventDefault(); if (hover !== key) setHover(key) } },
    onDragLeave: () => { if (hover === key) setHover('') },
    onDrop: (e) => { e.preventDefault(); const d = dragRef.current; endDrag(); if (d && canEdit) performDrop(d, t) },
  })
  const dropStyle = (t, key) => (validTarget(t) ? (hover === key ? DROP_HOT : DROP_OK) : {})

  const performDrop = async (d, t) => {
    if (d.roomId) {
      const room = rooms.find(r => r.id === d.roomId)
      const plan = room ? planRoomToGroup(room, t.group) : { ops: [] }
      if (plan.ops.length) await guard(() => runRoomOps(sb(), eventId, plan.ops), 'Room moved to another cost group')
      return
    }
    if (d.staffIds) return assignSelection(d.staffIds, t)
    const plan = planDrop(rooms, d, t)
    if (plan.error) { quickToast(plan.error); return }
    if (!plan.ops.length && !plan.ensureNeedsRoom) return
    await guard(async () => {
      await runRoomOps(sb(), eventId, plan.ops, () => confirm('This room has a confirmation number. Remove the room too? Cancel keeps the empty room.'))
      if (plan.ensureNeedsRoom) await setTravelerFlag(sb(), eventId, d.staffId, 'needs_room', true)
      for (const id of guestsAdded(plan.ops)) await setTravelerFlag(sb(), eventId, id, 'needs_room', true) // a person in a room always has Room checked
    }, `${nameOf(d.staffId)}: ${t.type === 'unassign' ? 'Removed From Room' : t.type === 'group' ? 'New Room' : 'Added To Room'}`)
  }

  // The whole selection is one change with one Undo
  const assignSelection = async (ids, t) => {
    const plan = planSelectionDrop(rooms, ids, t, { pair: pair && ids.length > 1 })
    if (plan.error) { quickToast(plan.error); return }
    if (!plan.ops.length) return
    await guard(async () => {
      await runRoomOps(sb(), eventId, plan.ops)
      for (const id of guestsAdded(plan.ops)) await setTravelerFlag(sb(), eventId, id, 'needs_room', true)
    }, ids.length === 1 ? `${nameOf(ids[0])}: New Room` : `${ids.length} People Assigned To Rooms`)
    clearSelection()
  }

  const addHold = (group, label) => guard(() => addRoom(sb(), eventId, { cost_group: group || null, notes: label }), 'Hold row added')
  const removeRoom = (r) => {
    if (String(r.confirmation_number || '').trim() && !confirm('This room has a confirmation number. Delete it anyway?')) return
    guard(() => deleteRoom(sb(), r.id), 'Room deleted')
  }

  // ── cells ───────────────────────────────────────────────────────────────
  const guestOptions = (slot) => {
    const ids = new Set(people.map(p => p.staff_id))
    return [
      ...(slot === 2 ? [{ value: '__none__', label: 'No Roommate' }] : []),
      { group: 'On This Event', items: people.map(p => ({ value: p.staff_id, label: personName(p.staff) })) },
      { group: 'Someone Not On This Event', items: staffList.filter(x => !ids.has(x.id)).map(x => ({ value: x.id, label: personName(x) })) },
    ]
  }
  const pickGuest = (r, slot, v) => {
    const key = `staff_id_${slot}`
    if (v === '__none__') { upd(r.id, { [key]: null }, 'Roommate removed'); return }
    guard(async () => { await updateRoom(sb(), r.id, { [key]: v }); await setTravelerFlag(sb(), eventId, v, 'needs_room', true) }, 'Guest changed')
  }
  const guestCell = (r, slot) => {
    const key = `staff_id_${slot}`
    const staffId = r[key]
    // A hold row, or a room with no guest yet: click the text and type a name. Picking a person replaces the hold;
    // Enter on text that matches nobody keeps it as the hold label; Escape cancels.
    if (slot === 1 && !staffId) {
      if (canEdit && typingRoom === r.id) {
        return <Typeahead autoFocus ariaLabel="Guest Or Hold Label" placeholder="Name Or Hold Label" initial={r.notes || ''} holdLabel="Keep As Hold" search={findGuests} onDone={() => setTypingRoom('')}
          onPick={(id) => performDrop({ staffId: id, fromRoomId: null }, { type: 'room', roomId: r.id })} onHold={(text) => { if (text !== (r.notes || '')) upd(r.id, { notes: text }, 'Hold renamed') }} />
      }
      return <button type="button" className="plain-text-btn" disabled={!canEdit} title={canEdit ? 'Click To Add A Guest Or Rename The Hold' : undefined} onClick={() => setTypingRoom(r.id)} style={{ cursor: canEdit ? 'text' : 'default', whiteSpace: 'normal', ...(r.notes ? {} : muted) }}>{r.notes || 'Select Guest'}</button>
    }
    if (slot === 2 && !staffId) {
      if (canEdit && roommateFor === r.id) return <Typeahead autoFocus ariaLabel="Add Roommate" placeholder="Add Roommate…" search={findGuests} onDone={() => setRoommateFor('')} onPick={(id) => performDrop({ staffId: id, fromRoomId: null }, { type: 'room', roomId: r.id })} />
      return <button type="button" className="plain-text-btn" disabled={!canEdit} onClick={() => setRoommateFor(r.id)} style={{ ...muted, fontStyle: 'italic', fontSize: FS.small, whiteSpace: 'normal', cursor: canEdit ? 'text' : 'default' }}>Drop Roommate Here</button>
    }
    return (
      <div draggable={!!(staffId && canEdit)} onDragStart={staffId && canEdit ? startDrag({ staffId, fromRoomId: r.id }) : undefined} onDragEnd={endDrag} style={{ display: 'flex', gap: 4, alignItems: 'center', minWidth: 0 }}>
        <PickText ariaLabel={`Guest ${slot}`} disabled={!canEdit} value={staffId || ''} searchable width={230} options={guestOptions(slot)} onPick={(v) => pickGuest(r, slot, v)} title="Click To Change Guest" style={{ whiteSpace: 'normal' }}>
          {nameOf(staffId)}
        </PickText>
      </div>
    )
  }
  const dateCell = (x, which) => {
    const isIn = which === 'in'
    const date = isIn ? x.info.dates.checkIn : x.info.dates.checkOut
    const auto = isIn ? x.info.dates.autoIn : x.info.dates.autoOut
    return (
      <div style={{ lineHeight: 1.25 }}>
        <DatePick ariaLabel={isIn ? 'Check In' : 'Check Out'} disabled={!canEdit} value={date} clearLabel="Use Trip Dates" onPick={v => upd(x.room.id, { [isIn ? 'check_in_date' : 'check_out_date']: v || null }, 'Dates changed')} />
        {auto && date && <span title="From the guests' trips. Pick a date to override." style={{ marginLeft: 4, fontSize: FS.header, ...muted }}>Auto</span>}
      </div>
    )
  }

  const cols = [
    { key: 'n', label: '#', width: 28, wide: 32, render: x => (canEdit ? <span draggable onDragStart={startDrag({ roomId: x.room.id })} onDragEnd={endDrag} title="Drag This Room To Another Cost Group" style={{ ...handle, fontSize: FS.body }}>{x.index}</span> : x.index) },
    { key: 'g1', label: 'Guest 1', width: 104, wide: 165, xwide: 220, wrap: true, render: x => guestCell(x.room, 1) },
    { key: 'g2', label: 'Guest 2', width: 104, wide: 165, xwide: 220, wrap: true, render: x => guestCell(x.room, 2) },
    { key: 'type', label: 'Type', width: 52, wide: 56, render: x => <PickText ariaLabel="Room Type" disabled={!canEdit} width={150} value={ROOM_TYPES.includes(x.room.room_type) ? x.room.room_type : '1 Bed'} options={ROOM_TYPES.map(t => ({ value: t, label: t }))} onPick={v => { if (v !== x.room.room_type) upd(x.room.id, { room_type: v }, 'Room type changed') }} /> },
    { key: 'in', label: 'Check In', width: 86, wide: 90, xwide: 96, wrap: true, render: x => dateCell(x, 'in') },
    { key: 'out', label: 'Check Out', width: 86, wide: 90, xwide: 96, wrap: true, render: x => dateCell(x, 'out') },
    { key: 'nights', label: 'Nights', width: 58, align: 'center', render: x => x.info.nights },
    { key: 'early', label: 'Early Check-In', width: 72, wide: 76, align: 'center', render: x => <Check checked={!!x.room.early_check_in} disabled={!canEdit} label="Early Check-In" onChange={() => upd(x.room.id, { early_check_in: !x.room.early_check_in })} /> },
    { key: 'conf', label: 'Conf #', width: 92, wide: 100, xwide: 110, render: x => <InlineInput ariaLabel="Confirmation" disabled={!canEdit} value={x.room.confirmation_number} onSave={v => upd(x.room.id, { confirmation_number: v })} /> },
    { key: 'parking', label: 'Parking', width: 64, wide: 68, render: x => <PickText ariaLabel="Parking" disabled={!canEdit} width={150} value={x.room.parking || ''} options={[{ value: '', label: 'None' }, { value: 'self', label: 'Self' }, { value: 'valet', label: 'Valet' }]} onPick={v => { if (v !== (x.room.parking || '')) upd(x.room.id, { parking: v || null }, 'Parking changed') }} /> },
    { key: 'more', label: '', width: 28, wide: 32, align: 'center', render: x => (canEdit ? <RoomMenu room={x.room} groups={allGroups} onDelete={() => removeRoom(x.room)} onMove={(g) => guard(() => runRoomOps(sb(), eventId, planRoomToGroup(x.room, g).ops), 'Room moved to another cost group')} /> : null) },
    { key: 'fill', label: '', flex: true, min: 0, render: () => null }, // takes any leftover width, so the data columns stay together
  ]

  const groups = totals.subtotals.map(s => ({ ...s, name: s.group || NO_GROUP, list: totals.rows.filter(r => (r.room.cost_group || '') === s.group) })).filter(g => g.list.length || g.group)
  let counter = 0
  const toggleGroup = (g) => setCollapsed(prev => { const n = new Set(prev); n.has(g) ? n.delete(g) : n.add(g); return n })

  // ── summary bar and exports ─────────────────────────────────────────────
  const chip = (label, value) => <span key={label} style={{ border: `1px solid ${LINE}`, borderRadius: 6, padding: '3px 8px', fontSize: FS.small, whiteSpace: 'nowrap' }}><span style={muted}>{label} </span><b>{value}</b></span>
  const hasHotel = !!(hotel && (hotel.hotel_name || hotel.address || hotel.phone || hotel.single_rate != null || hotel.double_rate != null))
  const saveSettings = async (f) => {
    setBusy(true)
    try { await undoable('Hotel details saved', [eventId], () => saveHotel(sb(), eventId, hotel, f)); setSettingsOpen(false) } catch (e) { console.error(e); quickToast(`Could not save: ${e.message}`) }
    setBusy(false)
    reload()
  }
  const downloadPdf = async () => {
    try {
      const res = await fetch(`/api/event-packet/${eventId}/hotel?tz=${encodeURIComponent(Intl.DateTimeFormat().resolvedOptions().timeZone)}`)
      if (!res.ok || !(res.headers.get('Content-Type') || '').includes('pdf')) throw new Error(res.redirected ? 'Your session expired. Sign in again.' : 'Could not build the rooming list')
      const star = /filename\*=UTF-8''([^;]+)/i.exec(res.headers.get('Content-Disposition') || '')
      const url = URL.createObjectURL(await res.blob())
      const a = document.createElement('a'); a.href = url; a.download = star ? decodeURIComponent(star[1]) : 'Rooming List.pdf'; document.body.appendChild(a); a.click(); a.remove()
      setTimeout(() => URL.revokeObjectURL(url), 10000)
    } catch (e) { quickToast(`Download failed: ${e.message}`) }
  }
  const downloadExcel = async () => {
    try { await downloadRoomingXlsx({ event, hotel, sheet, fileName: `${[event?.city, event?.state].filter(Boolean).join(' ') || 'Event'} Rooming List.xlsx` }) } catch (e) { console.error(e); quickToast(`Download failed: ${e.message}`) }
  }

  const dropRow = (g) => {
    const t = { type: 'group', group: g.group }
    const show = drag && !drag.roomId ? true : g.list.length === 0
    if (!show) return null
    return (
      <FullRow key={`drop-${g.group || 'none'}`} cols={cols} rowProps={dropProps(t, `drop-${g.group}`)} rowStyle={dropStyle(t, `drop-${g.group}`)}>
        <div style={{ textAlign: 'center', fontStyle: 'italic', fontSize: FS.small, ...muted }}>Drop Here To Start A Room</div>
      </FullRow>
    )
  }

  return (
    <div style={{ flex: 1, minHeight: 0, overflowY: 'auto', paddingBottom: 12 }}>
      <div style={{ ...CARD, padding: CARD_PAD, marginBottom: BLOCK_GAP, display: 'flex', alignItems: 'flex-start', gap: 10 }}>
        <div style={{ flex: 1, minWidth: 0, display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap' }}>
        {hasHotel ? (
          <>
            <div style={{ minWidth: 0, marginRight: 6 }}>
              <div style={{ fontSize: FS.title, fontWeight: 700 }}>{hotel.hotel_name || 'Hotel'}</div>
              <div style={{ fontSize: FS.small, ...muted }}>{[hotel.address, hotel.phone].filter(Boolean).join(' · ') || '—'}</div>
            </div>
            {chip('Single', money(hotel.single_rate))}{chip('Double', money(hotel.double_rate))}{chip('Suite', money(hotel.suite_rate))}
            {chip('Tax', hotel.tax_rate != null ? `${hotel.tax_rate}%` : '—')}
            {chip('Parking', `Self ${money(hotel.self_parking_rate)} · Valet ${money(hotel.valet_parking_rate)}`)}
            {chip('Cutoff Date', hotel.cutoff_date ? fmtDay(hotel.cutoff_date) : '—')}
            {chip('Rooming List Sent', hotel.rooming_list_sent_on ? fmtDay(hotel.rooming_list_sent_on) : 'Not Sent')}
          </>
        ) : (canEdit ? <button type="button" onClick={() => setSettingsOpen(true)} style={BTN_P}>Add Hotel Details</button> : <Empty title="No Hotel Details Yet" />)}
        </div>
        {canEdit && hasHotel && <button type="button" onClick={() => setSettingsOpen(true)} style={BTN_S}>Hotel Settings</button>}
      </div>

      <div className="travel-hotel-layout">
        <div style={{ minWidth: 0 }}>
          <SectionHead title={`Rooming List · ${rooms.length} ${rooms.length === 1 ? 'Room' : 'Rooms'} · ${totals.roomNights} Room Nights`} />
          <TableShell cols={cols} compact>
            {groups.length === 0 && <EmptyRow cols={cols}><Empty title="No Cost Groups Yet" hint="Add groups in Settings, Travel." /></EmptyRow>}
            {groups.map(g => {
              const t = { type: 'group', group: g.group }
              const open = !collapsed.has(g.group || '')
              return (
                <Frag key={g.group || 'none'}>
                  <GroupRow cols={cols} onClick={() => toggleGroup(g.group || '')} rowProps={dropProps(t, `head-${g.group}`)} rowStyle={dropStyle(t, `head-${g.group}`)}
                    right={<>{g.count} {g.count === 1 ? 'Room' : 'Rooms'} · {g.nights} Nights · {money(g.subtotal)}{canEdit && g.group ? <button type="button" disabled={busy} onClick={(e) => { e.stopPropagation(); guard(() => addRoom(sb(), eventId, { cost_group: g.group, notes: `Hold - ${g.group}` }), 'Hold row added') }} style={{ ...BTN_XS, marginLeft: 10 }}>+ Hold</button> : null}</>}>
                    <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}><Chevron open={open} />{g.name}</span>
                  </GroupRow>
                  {open && g.list.map(info => <BodyRow key={info.room.id} cols={cols} row={{ room: info.room, info, index: ++counter }} hover={false} rowProps={dropProps({ type: 'room', roomId: info.room.id }, `room-${info.room.id}`)} rowStyle={dropStyle({ type: 'room', roomId: info.room.id }, `room-${info.room.id}`)} />)}
                  {open && dropRow(g)}
                  {open && canEdit && (
                    <FullRow cols={cols} rowProps={{ 'data-quick-add': '' }}>
                      <div style={{ maxWidth: 320, paddingLeft: 22 }}>
                        <Typeahead ariaLabel={`Add Guest To ${g.name}`} placeholder="Add Guest…" search={findGuests} onPick={(id) => performDrop({ staffId: id, fromRoomId: null }, t)} onHold={(text) => addHold(g.group, text)} />
                      </div>
                    </FullRow>
                  )}
                </Frag>
              )
            })}
            {rooms.length > 0 && <TotalRow cols={cols}>Hotel Total · {totals.roomNights} Room Nights · {money(totals.total)}</TotalRow>}
          </TableShell>
          <div style={{ marginTop: 8, fontSize: FS.small, ...muted }}>Check In and Check Out fill from the earliest arrival and latest departure of the guests and can be edited. Budget Total uses the room-type rates in Hotel Settings plus tax, the other fee and parking per night. Rooms in the Pay On Own group are not counted.</div>
        </div>

        <aside className="travel-hotel-side" style={{ display: 'flex', flexDirection: 'column', gap: 12, minWidth: 0 }}>
          <div {...dropProps({ type: 'unassign' }, 'sidebar')} style={{ ...CARD, padding: CARD_PAD, ...dropStyle({ type: 'unassign' }, 'sidebar') }}>
            <div style={{ ...SMALL_LABEL, marginBottom: 8 }}>Needs A Room · {needsRoom.length}</div>
            {canEdit && needsRoom.length > 0 && (
              <div style={{ display: 'flex', flexDirection: 'column', gap: 6, marginBottom: 8 }}>
                <div style={{ display: 'flex', alignItems: 'center', gap: 10, fontSize: FS.small }}>
                  <button type="button" onClick={() => setSelected(new Set(needsRoom))} style={link}>Select All</button>
                  <button type="button" disabled={!selectedIds.length} onClick={clearSelection} style={{ ...link, opacity: selectedIds.length ? 1 : 0.5 }}>Clear</button>
                  <span style={{ marginLeft: 'auto', ...muted }}>{selectedIds.length} Selected</span>
                </div>
                {selectedIds.length >= 2 && (
                  <label style={{ display: 'flex', alignItems: 'center', gap: 8, fontSize: FS.small, cursor: 'pointer' }}>
                    <Check checked={pair} label="Pair As Roommates" onChange={() => setPair(v => !v)} />Pair As Roommates
                  </label>
                )}
                {selectedIds.length > 0 && (
                  <>
                    <button ref={assignRef} type="button" onClick={() => setAssignOpen(o => !o)} style={{ ...BTN_S, display: 'inline-flex', alignItems: 'center', justifyContent: 'center', gap: 4 }}>Assign Selected To…<Caret /></button>
                    <PickMenu anchorRef={assignRef} open={assignOpen} onClose={() => setAssignOpen(false)} value={null} width={220}
                      options={[{ group: 'Cost Group', items: allGroups.map(g => ({ value: g, label: g || NO_GROUP })) }]} onPick={(g) => assignSelection(selectedIds, { type: 'group', group: g })} />
                  </>
                )}
              </div>
            )}
            {needsRoom.length === 0 && <div style={{ marginBottom: 8 }}>{drag?.fromRoomId ? <Empty title="Drop Here To Unassign" /> : <Empty title="Everyone Has A Room" hint="Check Room on the Travelers tab to add people." />}</div>}
            <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
              {needsRoom.map(id => {
                const on = selected.has(id)
                const dragging = !!drag && !drag.fromRoomId && (drag.staffId === id || !!drag.staffIds?.includes(id))
                return (
                  <div key={id} draggable={canEdit} onDragStart={(e) => startDrag(tileDrag(id))(e)} onDragEnd={endDrag}
                    style={{ display: 'flex', alignItems: 'center', flexWrap: 'wrap', justifyContent: 'flex-end', gap: 8, border: `1px solid ${on ? 'var(--color-info)' : 'var(--text-primary)'}`, borderRadius: 6, padding: '4px 8px', background: on ? 'color-mix(in srgb, var(--color-info) 10%, transparent)' : 'var(--surface-card)', cursor: canEdit ? 'grab' : 'default', opacity: dragging ? 0.4 : 1, userSelect: 'none' }}>
                    {canEdit && <Check checked={on} label={`Select ${nameOf(id)}`} onChange={(e) => tick(id, e)} />}
                    <span style={{ width: 8, height: 8, borderRadius: '50%', background: 'var(--color-success)', flexShrink: 0 }} />
                    <span style={{ flex: '1 1 110px', fontSize: FS.body, fontWeight: 500, minWidth: 0, lineHeight: 1.3 }}>{nameOf(id)}</span>
                    {canEdit && <AssignMenu staffId={id} groups={allGroups} rooms={rooms} nameOf={nameOf} onAssign={(t) => performDrop({ staffId: id, fromRoomId: null }, t)} />}
                  </div>
                )
              })}
            </div>
            {canEdit && (
              <div style={{ marginTop: 10 }}>
                <input aria-label="Add Someone Not On This Event" value={search} onChange={e => setSearch(e.target.value)} placeholder="Add Someone Not On This Event" style={searchBox} />
                {strangers.map(s => (
                  <div key={s.id} role="button" onClick={() => { setSearch(''); guard(() => setTravelerFlag(sb(), eventId, s.id, 'needs_room', true), `${personName(s)}: Needs A Room`) }}
                    style={{ padding: '4px 8px', fontSize: FS.body, cursor: 'pointer', borderRadius: 6 }} onMouseEnter={e => { e.currentTarget.style.background = 'var(--glass-tile-hover)' }} onMouseLeave={e => { e.currentTarget.style.background = 'transparent' }}>{personName(s)}</div>
                ))}
              </div>
            )}
          </div>

          <div style={{ ...CARD, padding: CARD_PAD }}>
            <div style={{ ...SMALL_LABEL, marginBottom: 8 }}>Totals</div>
            {[['Rooms', sheet.totals.rooms], ['Room Nights', sheet.totals.roomNights], ['First Check-In', sheet.totals.firstCheckIn ? fmtDay(sheet.totals.firstCheckIn) : '—'], ['Last Check-Out', sheet.totals.lastCheckOut ? fmtDay(sheet.totals.lastCheckOut) : '—']].map(([k, v]) => (
              <div key={k} style={{ display: 'flex', justifyContent: 'space-between', padding: '2px 0', fontSize: FS.body }}><span style={muted}>{k}</span><b>{v}</b></div>
            ))}
            <div style={{ display: 'flex', justifyContent: 'space-between', padding: '6px 0 0', marginTop: 4, borderTop: `1px solid ${LINE}`, fontSize: FS.body, fontWeight: 700 }}><span>Budget Total</span><span>{money(totals.total)}</span></div>
            <div style={{ display: 'flex', gap: 8, marginTop: 10, flexWrap: 'wrap' }}>
              <button type="button" onClick={downloadPdf} disabled={!rooms.length} style={BTN_S}>Download Rooming List (PDF)</button>
              <button type="button" onClick={downloadExcel} disabled={!rooms.length} style={BTN_S}>Excel</button>
            </div>
          </div>
        </aside>
      </div>

      {settingsOpen && <HotelSettingsModal hotel={hotel} saving={busy} onSave={saveSettings} onClose={() => setSettingsOpen(false)} />}
    </div>
  )
}

function Frag({ children }) { return <>{children}</> }
