'use client'

// The "Arrives" menu and its hint, shared by "Add Flight Times" and the trip form so both read the same.
import { ARRIVAL_OFFSETS, offsetChoiceLabel } from '@/lib/travel/arrival'
import { FS, LINK_BTN } from './shared'

//   value  days after the departure date (0 = Same Day). A saved value outside the usual choices is listed too.
export function ArrivesMenu({ value, onChange, disabled, ariaLabel, className, style, autoFocus }) {
  const options = ARRIVAL_OFFSETS.includes(value) ? ARRIVAL_OFFSETS : [...ARRIVAL_OFFSETS, value]
  return (
    <select data-arrives="" autoFocus={autoFocus} aria-label={ariaLabel} className={className} disabled={disabled} value={value} onChange={e => onChange(Number(e.target.value))}
      style={{ fontFamily: 'inherit', cursor: disabled ? 'default' : 'pointer', ...style }}>
      {options.map(n => <option key={n} value={n}>{offsetChoiceLabel(n)}</option>)}
    </select>
  )
}

// Soft: nothing is blocked and nothing changes unless the button is pressed
export function EarlierHint({ onAddDay }) {
  return (
    <div data-earlier-hint="" role="status" style={{ display: 'flex', alignItems: 'baseline', flexWrap: 'wrap', columnGap: 10, fontSize: FS.small, color: 'var(--text-secondary)', marginTop: 4 }}>
      <span>Arrives Earlier Than It Departs. Add A Day?</span>
      <button type="button" onClick={onAddDay} style={LINK_BTN}>+1 Day</button>
    </div>
  )
}
