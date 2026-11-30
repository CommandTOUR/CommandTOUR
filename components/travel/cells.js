'use client'

// Plain-text grid cells: they read as text until hovered or focused. Choices open a small popup menu (portal) instead of a native select.
import { useEffect, useMemo, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { IconPlane, IconTrain, IconCar, IconTicket, IconPointFilled, IconChevronDown, IconChevronRight, IconChevronUp, IconCheck } from '@tabler/icons-react'
import { useAnchoredMenu } from '@/components/staffing/popup'
import { Z_MENU } from '@/components/staffing/shared'
import { FS, LINE, SMALL_LABEL, fmtDay } from './shared'

const muted = { color: 'var(--text-muted-legible)' }
export const ICON_SIZE = 14 // every chevron and caret in the workspace

// One chevron size everywhere. open = pointing down (or up when dir="up"); closed = pointing right.
export function Chevron({ open, dir = 'down', style }) {
  const Icon = dir === 'up' ? (open ? IconChevronUp : IconChevronDown) : (open ? IconChevronDown : IconChevronRight)
  return <Icon size={ICON_SIZE} stroke={2} aria-hidden="true" style={{ flexShrink: 0, color: 'var(--text-muted-legible)', ...style }} />
}
// A caret that sits after text (status pills, menus)
export const Caret = ({ style }) => <IconChevronDown size={ICON_SIZE} stroke={2} aria-hidden="true" style={{ flexShrink: 0, ...style }} />

// ── mode icons ──────────────────────────────────────────────────────────
const MODE_ICON = { flying: IconPlane, rail: IconTrain, driving: IconCar, carpool: IconCar, books_own: IconTicket, other: IconPointFilled }
const MODE_NAME = { flying: 'Flying', rail: 'Rail', driving: 'Driving', carpool: 'Carpool', books_own: 'Books Own', other: 'Other' }
export const modeName = (m) => MODE_NAME[m] || m
export function ModeIcon({ mode, size = 16 }) {
  const Icon = MODE_ICON[mode] || IconPointFilled
  return <Icon size={size} stroke={1.75} aria-hidden="true" style={{ flexShrink: 0 }} />
}
// To first, then From; the same mode in both shows once; "—" when there are none
export function ModeIcons({ toMode, fromMode }) {
  const label = [toMode && `To: ${modeName(toMode)}`, fromMode && `From: ${modeName(fromMode)}`].filter(Boolean).join(' · ')
  if (!toMode && !fromMode) return <span style={muted}>—</span>
  const same = toMode && fromMode && toMode === fromMode
  return (
    <span role="img" aria-label={label || 'No Travel'} title={label} style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
      {same || !fromMode ? <ModeIcon mode={toMode} /> : !toMode ? <ModeIcon mode={fromMode} /> : (<><ModeIcon mode={toMode} /><span aria-hidden="true" style={{ width: 1, height: 14, background: LINE }} /><ModeIcon mode={fromMode} /></>)}
    </span>
  )
}

// The people sharing a ride or a car: names in a row, with the count once there are more than two
export function Riders({ names, bold }) {
  if (!names.length) return <span style={muted}>—</span>
  return <span style={{ fontWeight: bold ? 700 : 400 }}>{names.join(', ')}{names.length > 2 ? <span style={{ ...muted, fontWeight: 400, whiteSpace: 'nowrap' }}> · {names.length} Riders</span> : null}</span>
}

// ── popup menu ──────────────────────────────────────────────────────────
// options: [{ value, label, icon?, hint?, disabled? }] or [{ group: 'Name', items: [...] }]
export function PickMenu({ anchorRef, open, onClose, options, value, onPick, searchable, width = 220 }) {
  const menuRef = useRef(null)
  const [q, setQ] = useState('')
  const flat = useMemo(() => options.flatMap(o => (o.group ? o.items : [o])), [options])
  const style = useAnchoredMenu(anchorRef, open, width, Math.min(320, flat.length * 30 + (searchable ? 90 : 40)))
  useEffect(() => {
    if (!open) return
    const onDown = (e) => { if (!menuRef.current?.contains(e.target) && !anchorRef.current?.contains(e.target)) onClose() }
    const onKey = (e) => { if (e.key === 'Escape') onClose() }
    document.addEventListener('mousedown', onDown); document.addEventListener('keydown', onKey)
    return () => { document.removeEventListener('mousedown', onDown); document.removeEventListener('keydown', onKey) }
  }, [open, onClose, anchorRef])
  useEffect(() => { if (!open) setQ('') }, [open])
  if (!open || !style) return null
  const match = (o) => !q.trim() || String(o.label).toLowerCase().includes(q.trim().toLowerCase())
  const item = (o) => (
    <div key={String(o.value)} role="menuitem" aria-disabled={!!o.disabled} onClick={(e) => { e.stopPropagation(); if (o.disabled) return; onClose(); onPick(o.value) }}
      style={{ display: 'flex', alignItems: 'center', gap: 8, padding: '5px 8px', borderRadius: 6, cursor: o.disabled ? 'default' : 'pointer', fontSize: FS.body, color: o.disabled ? 'var(--text-muted-legible)' : 'var(--text-primary)', opacity: o.disabled ? 0.7 : 1, fontWeight: o.value === value ? 700 : 400 }}
      onMouseEnter={e => { if (!o.disabled) e.currentTarget.style.background = 'var(--glass-tile-hover)' }} onMouseLeave={e => { e.currentTarget.style.background = 'transparent' }}>
      {o.icon || null}<span style={{ flex: 1, minWidth: 0, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{o.label}</span>{o.hint ? <span style={{ ...muted, fontSize: FS.small }}>{o.hint}</span> : null}{o.value === value ? <IconCheck size={ICON_SIZE} stroke={2} aria-hidden="true" /> : null}
    </div>
  )
  return createPortal(
    <div ref={menuRef} role="menu" onClick={e => e.stopPropagation()} style={{ ...style, zIndex: Z_MENU, overflowY: 'auto', background: 'var(--surface-card)', border: `1px solid ${LINE}`, borderRadius: 10, padding: 4, boxShadow: '0 8px 28px rgba(0,0,0,0.35)', boxSizing: 'border-box' }}>
      {searchable && <input autoFocus value={q} onChange={e => setQ(e.target.value)} placeholder="Search" className="plain-cell" style={{ margin: '2px 4px 6px', width: 'calc(100% - 8px)', borderBottom: `1px solid ${LINE}` }} />}
      {options.map((o, i) => (o.group
        ? (o.items.filter(match).length ? <div key={o.group || i}><div style={{ ...SMALL_LABEL, padding: '6px 8px 2px' }}>{o.group}</div>{o.items.filter(match).map(item)}</div> : null)
        : (match(o) ? item(o) : null)))}
    </div>, document.body)
}

// Plain text that opens a popup menu. children = what to show (defaults to the chosen option's label).
export function PickText({ value, options, onPick, disabled, placeholder = '—', children, searchable, width, title = 'Click To Change', ariaLabel, style }) {
  const [open, setOpen] = useState(false)
  const ref = useRef(null)
  const flat = options.flatMap(o => (o.group ? o.items : [o]))
  const current = flat.find(o => o.value === value)
  const content = children ?? (current ? current.label : null)
  return (
    <>
      <button ref={ref} type="button" className="plain-text-btn" aria-label={ariaLabel} title={disabled ? undefined : title} disabled={disabled} onClick={(e) => { e.stopPropagation(); setOpen(o => !o) }} style={{ cursor: disabled ? 'default' : 'pointer', ...style }}>
        {content || <span style={muted}>{placeholder}</span>}
      </button>
      <PickMenu anchorRef={ref} open={open} onClose={() => setOpen(false)} options={options} value={value} onPick={onPick} searchable={searchable} width={width} />
    </>
  )
}

// ── typeahead ───────────────────────────────────────────────────────────
// A plain-text search that opens results below it. search(text) -> [{ id, name, onEvent, roomed }]. Enter or a click picks.
// With onHold, text that matches nobody offers "<holdLabel>: <text>". initial starts the box with that text, selected so typing replaces it.
export function Typeahead({ search, onPick, onHold, holdLabel = 'Add Hold', initial = '', placeholder, ariaLabel, autoFocus, onDone, style }) {
  const [q, setQ] = useState(initial)
  const [focus, setFocus] = useState(false)
  const [at, setAt] = useState(0)
  const ref = useRef(null)
  const text = q.trim()
  const results = text ? search(text) : []
  const choices = [
    ...results.map(r => ({ key: r.id, label: r.name, hint: r.roomed ? 'Already In A Room' : r.onEvent ? '' : 'Not On Event', disabled: r.roomed, run: () => onPick(r.id) })),
    ...(onHold && text && results.length === 0 ? [{ key: '__hold__', label: `${holdLabel}: ${text}`, run: () => onHold(text) }] : []),
  ]
  const firstOk = choices.findIndex(c => !c.disabled)
  const active = choices[at] && !choices[at].disabled ? at : firstOk
  const open = focus && !!text
  const menu = useAnchoredMenu(ref, open, 260, Math.min(300, Math.max(1, choices.length) * 30 + 12))
  const choose = (c) => { if (!c || c.disabled) return; setQ(''); setAt(0); c.run(); onDone?.() }
  const step = (d) => { let i = active; for (let n = 0; n < choices.length; n++) { i = (i + d + choices.length) % choices.length; if (!choices[i].disabled) break } setAt(i) }
  return (
    <>
      <input ref={ref} className="plain-cell" role="combobox" aria-expanded={open} aria-label={ariaLabel || placeholder} autoFocus={autoFocus} value={q} placeholder={placeholder} style={style}
        onChange={e => { setQ(e.target.value); setAt(0) }} onFocus={e => { setFocus(true); if (initial) e.currentTarget.select() }} onBlur={() => { setFocus(false); onDone?.() }}
        onKeyDown={e => {
          if (e.key === 'Enter') { e.preventDefault(); choose(choices[active]) }
          else if (e.key === 'ArrowDown') { e.preventDefault(); step(1) }
          else if (e.key === 'ArrowUp') { e.preventDefault(); step(-1) }
          else if (e.key === 'Escape') { setQ(''); e.currentTarget.blur() } // cancel: nothing is saved
        }} />
      {open && menu && createPortal(
        <div role="listbox" style={{ ...menu, zIndex: Z_MENU, overflowY: 'auto', background: 'var(--surface-card)', border: `1px solid ${LINE}`, borderRadius: 10, padding: 4, boxShadow: '0 8px 28px rgba(0,0,0,0.35)', boxSizing: 'border-box' }}>
          {choices.length === 0 && <div style={{ padding: '5px 8px', fontSize: FS.body, ...muted }}>No Match</div>}
          {choices.map((c, i) => (
            <div key={c.key} role="option" aria-selected={i === active} aria-disabled={!!c.disabled} onMouseDown={e => { e.preventDefault(); choose(c) }} onMouseEnter={() => { if (!c.disabled) setAt(i) }}
              style={{ display: 'flex', gap: 8, padding: '5px 8px', borderRadius: 6, cursor: c.disabled ? 'default' : 'pointer', fontSize: FS.body, background: i === active ? 'var(--glass-tile-hover)' : 'transparent', color: c.disabled ? 'var(--text-muted-legible)' : 'var(--text-primary)' }}>
              <span style={{ flex: 1, minWidth: 0, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{c.label}</span>
              {c.hint ? <span style={{ fontSize: FS.small, ...muted, whiteSpace: 'nowrap' }}>{c.hint}</span> : null}
            </div>
          ))}
        </div>, document.body)}
    </>
  )
}

// ── date picker ─────────────────────────────────────────────────────────
const pad = (n) => String(n).padStart(2, '0')
const ymd = (y, m, d) => `${y}-${pad(m + 1)}-${pad(d)}`
const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December']

// Plain text date ("Mon, Jan 4") that opens a small calendar. onPick('YYYY-MM-DD'); the Clear button calls onPick('').
// A blank date stays blank until a day is picked. anchor: the date whose month an empty picker opens on (without one, this month).
// today={false} leaves out the Today button: used for flight and trip dates, which are never defaulted to today.
export function DatePick({ value, onPick, disabled, placeholder = '—', clearLabel = 'Clear', ariaLabel, anchor, today: offerToday = true, text, autoFocus, style: buttonStyle }) {
  const [open, setOpen] = useState(false)
  const ref = useRef(null)
  const menuRef = useRef(null)
  const base = /^(\d{4})-(\d{2})-(\d{2})/.exec(value || '')
  const today = new Date()
  const start = base || /^(\d{4})-(\d{2})-(\d{2})/.exec(anchor || '')
  const month = () => ({ y: start ? +start[1] : today.getFullYear(), m: start ? +start[2] - 1 : today.getMonth() })
  const [view, setView] = useState(month)
  const style = useAnchoredMenu(ref, open, 236, 290)
  useEffect(() => { if (open) setView(month()) }, [open]) // eslint-disable-line react-hooks/exhaustive-deps
  // the keyboard moves into the calendar when it opens, and back to the date when it closes
  const placed = !!style
  useEffect(() => { if (open && placed) (menuRef.current?.querySelector('[data-day-focus]') || menuRef.current?.querySelector('button[data-day]'))?.focus() }, [open, placed])
  const close = () => { setOpen(false); ref.current?.focus() }
  useEffect(() => {
    if (!open) return
    const onDown = (e) => { if (!menuRef.current?.contains(e.target) && !ref.current?.contains(e.target)) setOpen(false) }
    // Escape closes only the calendar, not the form or editor around it
    const onKey = (e) => { if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); setOpen(false); ref.current?.focus() } }
    document.addEventListener('mousedown', onDown); document.addEventListener('keydown', onKey, true)
    return () => { document.removeEventListener('mousedown', onDown); document.removeEventListener('keydown', onKey, true) }
  }, [open])
  const first = new Date(view.y, view.m, 1).getDay()
  const days = new Date(view.y, view.m + 1, 0).getDate()
  const cells = [...Array(first).fill(null), ...Array.from({ length: days }, (_, i) => i + 1)]
  const shift = (n) => setView(v => { const d = new Date(v.y, v.m + n, 1); return { y: d.getFullYear(), m: d.getMonth() } })
  const nav = { background: 'none', border: 'none', cursor: 'pointer', color: 'var(--text-primary)', fontFamily: 'inherit', fontSize: FS.title, padding: '0 8px' }
  return (
    <>
      <button ref={ref} type="button" className="plain-text-btn" autoFocus={autoFocus} aria-label={ariaLabel} title={disabled ? undefined : 'Click To Pick A Date'} disabled={disabled} onClick={() => setOpen(o => !o)} style={{ cursor: disabled ? 'default' : 'pointer', ...buttonStyle }}>
        {value ? (text || fmtDay)(value) : <span style={muted}>{placeholder}</span>}
      </button>
      {open && style && createPortal(
        <div ref={menuRef} role="dialog" aria-label="Pick A Date" style={{ ...style, zIndex: Z_MENU, background: 'var(--surface-card)', border: `1px solid ${LINE}`, borderRadius: 10, padding: 8, boxShadow: '0 8px 28px rgba(0,0,0,0.35)', boxSizing: 'border-box', maxHeight: 'none' }}>
          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: 6 }}>
            <button type="button" aria-label="Previous Month" onClick={() => shift(-1)} style={nav}>‹</button>
            <b style={{ fontSize: FS.body }}>{MONTHS[view.m]} {view.y}</b>
            <button type="button" aria-label="Next Month" onClick={() => shift(1)} style={nav}>›</button>
          </div>
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(7, 1fr)', gap: 2, textAlign: 'center' }}>
            {['S', 'M', 'T', 'W', 'T', 'F', 'S'].map((d, i) => <div key={i} style={{ ...SMALL_LABEL, padding: '2px 0' }}>{d}</div>)}
            {cells.map((d, i) => {
              const v = d ? ymd(view.y, view.m, d) : ''
              const sel = v && v === value
              return d ? (
                <button key={i} type="button" data-day={v} data-day-focus={v === (value || anchor) ? '' : undefined} onClick={() => { close(); onPick(v) }}
                  style={{ fontFamily: 'inherit', fontSize: FS.body, padding: '5px 0', borderRadius: 6, border: 'none', cursor: 'pointer', background: sel ? 'var(--color-info)' : 'transparent', color: sel ? 'var(--text-on-info)' : 'var(--text-primary)', fontWeight: sel ? 700 : 400 }}
                  onMouseEnter={e => { if (!sel) e.currentTarget.style.background = 'var(--glass-tile-hover)' }} onMouseLeave={e => { if (!sel) e.currentTarget.style.background = 'transparent' }}>{d}</button>
              ) : <span key={i} />
            })}
          </div>
          <div style={{ display: 'flex', justifyContent: 'space-between', marginTop: 6 }}>
            {offerToday ? <button type="button" className="plain-text-btn" onClick={() => { close(); onPick(ymd(today.getFullYear(), today.getMonth(), today.getDate())) }} style={{ color: 'var(--color-info)', fontSize: FS.small, fontWeight: 600 }}>Today</button> : <span />}
            <button type="button" className="plain-text-btn" onClick={() => { close(); onPick('') }} style={{ color: 'var(--color-info)', fontSize: FS.small, fontWeight: 600 }}>{clearLabel}</button>
          </div>
        </div>, document.body)}
    </>
  )
}
