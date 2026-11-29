'use client'

// One column definition drives the header AND every body row of a table, so their left edges always match.
//   cols: [{ key, label, width, align: 'left' | 'center' | 'right', render(row) }]         a fixed column: width in pixels, sized to its content
//           add wide / xwide for a more comfortable width on larger windows (from 1400px and 1700px wide; see app/globals.css)
//         [{ key, label, flex: true, min, render(row) }]                                    a text-heavy column: shares whatever width is left
// Only flex columns grow on wide screens, so related short columns stay close together. min is the narrowest a flex column may get.
import { LINE, SMALL_LABEL, CARD, FS } from './shared'

const CELL_PAD = 'var(--cell-pad, 8px 8px)'
const ROW_H = 38 // every body row is at least this tall, so rows with and without inputs line up
export const thStyle = (col) => ({ ...SMALL_LABEL, textAlign: col.align || 'left', padding: CELL_PAD, borderBottom: `1px solid ${LINE}`, background: 'var(--surface-raised)', position: 'sticky', top: 0, zIndex: 2, whiteSpace: 'normal', overflowWrap: 'normal', lineHeight: 1.25, verticalAlign: 'bottom', boxSizing: 'border-box' })
export const tdStyle = (col) => ({ textAlign: col.align || 'left', padding: CELL_PAD, borderBottom: `1px solid ${LINE}`, verticalAlign: 'middle', height: ROW_H, fontSize: FS.body, color: 'var(--text-primary)', boxSizing: 'border-box', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: col.wrap ? 'normal' : 'nowrap' })

// A card tile with its own scroll container; the header row stays locked while the body scrolls (same pattern as the staffing grid).
// Short tables shrink to fit.
const tierWidth = (c, tier) => (c.flex ? c.min : tier === 0 ? c.width : tier === 1 ? (c.wide ?? c.width) : (c.xwide ?? c.wide ?? c.width))
export const tableMinWidth = (cols, tier = 0) => cols.reduce((sum, c) => sum + tierWidth(c, tier), 0)
const px = (n) => `${n}px`

export function TableShell({ cols, children, tableRef, maxHeight = 'calc(100vh - 260px)', compact = false }) {
  return (
    <div data-table-card="" style={{ ...CARD, overflow: 'auto', flexShrink: 0, maxHeight, ...(compact ? { '--cell-pad': '8px 5px' } : {}) }}>
      <table ref={tableRef} className="travel-table" style={{ borderCollapse: 'separate', borderSpacing: 0, width: '100%', tableLayout: 'fixed', '--m1': px(tableMinWidth(cols, 0)), '--m2': px(tableMinWidth(cols, 1)), '--m3': px(tableMinWidth(cols, 2)) }}>
        <colgroup>{cols.map(c => <col key={c.key} data-col={c.key} className={c.flex ? undefined : 'tcol'} style={c.flex ? undefined : { '--w1': px(tierWidth(c, 0)), '--w2': px(tierWidth(c, 1)), '--w3': px(tierWidth(c, 2)) }} />)}</colgroup>
        <thead><tr>{cols.map(c => <th key={c.key} data-col={c.key} style={thStyle(c)}>{c.label}</th>)}</tr></thead>
        <tbody>{children}</tbody>
      </table>
    </div>
  )
}

export function BodyRow({ cols, row, onClick, hover = true, rowProps = {}, rowStyle = {} }) {
  return (
    <tr {...rowProps} onClick={onClick} style={{ cursor: onClick ? 'pointer' : 'default', ...rowStyle }}
      onMouseEnter={hover ? (e => { e.currentTarget.style.background = 'var(--glass-tile-hover)' }) : undefined} onMouseLeave={hover ? (e => { e.currentTarget.style.background = 'transparent' }) : undefined}>
      {cols.map(c => <td key={c.key} data-col={c.key} style={tdStyle(c)}>{c.render(row)}</td>)}
    </tr>
  )
}

export function GroupRow({ cols, children, right, rowProps = {}, rowStyle = {}, onClick }) {
  return (
    <tr {...rowProps} onClick={onClick} style={{ cursor: onClick ? 'pointer' : 'default', ...rowStyle }}><td colSpan={cols.length} style={{ ...SMALL_LABEL, fontSize: FS.header, padding: '6px 10px', background: 'color-mix(in srgb, var(--color-info) 6%, transparent)', borderBottom: `1px solid ${LINE}`, color: 'var(--color-info)' }}>
      <div style={{ display: 'flex', justifyContent: 'space-between' }}><span>{children}</span>{right ? <span>{right}</span> : null}</div>
    </td></tr>
  )
}

export function ExpandRow({ cols, children }) {
  return <tr><td colSpan={cols.length} style={{ padding: 0, background: 'var(--surface-raised, rgba(0,0,0,0.03))', borderBottom: `1px solid ${LINE}` }}>{children}</td></tr>
}

export function EmptyRow({ cols, children }) {
  return <tr><td colSpan={cols.length} style={{ padding: '10px 8px', fontSize: FS.body, color: 'var(--text-muted-legible)' }}>{children}</td></tr>
}

// A table's total line, with the same padding as every other row
export function TotalRow({ cols, children }) {
  return <tr><td colSpan={cols.length} style={{ padding: CELL_PAD, height: ROW_H, textAlign: 'right', fontWeight: 700, fontSize: FS.body, borderBottom: `1px solid ${LINE}` }}>{children}</td></tr>
}
// A full-width line inside a table (a drop target or a quick-add row)
export function FullRow({ cols, children, rowProps = {}, rowStyle = {} }) {
  return <tr {...rowProps} style={rowStyle}><td colSpan={cols.length} style={{ padding: CELL_PAD, height: ROW_H, fontSize: FS.body, borderBottom: `1px solid ${LINE}` }}>{children}</td></tr>
}
