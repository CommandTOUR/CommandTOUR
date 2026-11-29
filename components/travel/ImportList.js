'use client'

// The documents of a batch, beside the review screen: file name, status, and who goes where.
import { docSummary, STATUS_LABEL } from '@/lib/travel/importing/batch'
import { FS, LINE, CARD, Chip } from './shared'

const TONE = { reading: 'grey', ready: 'green', attention: 'yellow', failed: 'red', saved: 'blue' }
const clip = { overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }

export default function ImportList({ docs, judged, current, onPick, nameOf }) {
  return (
    <div aria-label="Documents" style={{ ...CARD, width: 260, flexShrink: 0, alignSelf: 'flex-start', overflow: 'hidden', position: 'sticky', top: 0 }}>
      {docs.map(doc => {
        const { status } = judged.get(doc.id)
        const summary = docSummary(doc, nameOf)
        const on = doc.id === current
        return (
          <button key={doc.id} type="button" data-import-doc={status} aria-current={on} onClick={() => onPick(doc.id)}
            style={{ display: 'block', width: '100%', textAlign: 'left', fontFamily: 'inherit', cursor: 'pointer', padding: '8px 10px', border: 'none', borderBottom: `1px solid ${LINE}`, borderLeft: `3px solid ${on ? 'var(--color-info)' : 'transparent'}`, background: on ? 'color-mix(in srgb, var(--color-info) 8%, transparent)' : 'transparent', color: 'var(--text-primary)' }}>
            <div style={{ fontSize: FS.body, fontWeight: 600, ...clip }} title={doc.name}>{doc.name}</div>
            <div style={{ margin: '4px 0' }}><Chip tone={TONE[status]}>{STATUS_LABEL[status]}</Chip></div>
            <div style={{ fontSize: FS.small, color: 'var(--text-muted-legible)', ...clip }} title={summary}>{summary}</div>
          </button>
        )
      })}
    </div>
  )
}
