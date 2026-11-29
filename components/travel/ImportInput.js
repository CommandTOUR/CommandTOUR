'use client'

// The first step of Import Itinerary: up to 10 files (dropped or chosen), or one pasted text.
import { useRef, useState } from 'react'
import { pickFiles } from '@/lib/travel/importing/batch'
import { ACCEPT, MAX_FILES } from '@/lib/travel/importing/limits'
import { FS, LINE, SMALL_LABEL, BTN_S } from './shared'

const muted = { color: 'var(--text-muted-legible)' }

//   value { files, text, errors }
export default function ImportInput({ value, onChange }) {
  const { files, text, errors } = value
  const [over, setOver] = useState(false)
  const input = useRef(null)
  const add = (list) => {
    if (!list?.length) return
    const picked = pickFiles(files, [...list])
    onChange({ files: picked.files, errors: picked.errors, text: picked.files.length ? '' : text })
  }
  return (
    <>
      <div data-import-drop=""
        onDragOver={(e) => { e.preventDefault(); setOver(true) }} onDragLeave={() => setOver(false)}
        onDrop={(e) => { e.preventDefault(); setOver(false); add(e.dataTransfer.files) }}
        style={{ border: '2px dashed color-mix(in srgb, var(--color-info) 45%, transparent)', background: `color-mix(in srgb, var(--color-info) ${over ? 18 : 8}%, transparent)`, borderRadius: 10, padding: 22, textAlign: 'center', fontSize: FS.body, fontWeight: 600 }}>
        Drop PDF, PNG, JPG Or TXT Files Here · or <button type="button" onClick={() => input.current?.click()} style={{ ...BTN_S, marginLeft: 6 }}>Choose Files</button>
        <input ref={input} type="file" multiple accept={ACCEPT} hidden onChange={(e) => { add(e.target.files); e.target.value = '' }} />
        <div style={{ ...muted, fontWeight: 400, fontSize: FS.small, marginTop: 6 }}>Up to {MAX_FILES} documents at once, 4 MB each.</div>
      </div>
      {errors.length > 0 && (
        <ul role="alert" style={{ margin: '10px 0 0', paddingLeft: 18, fontSize: FS.body, color: 'var(--color-danger)' }}>{errors.map(e => <li key={e}>{e}</li>)}</ul>
      )}
      {files.length > 0 && (
        <div style={{ marginTop: 10 }}>
          <div style={{ ...SMALL_LABEL, marginBottom: 4 }}>{files.length} {files.length === 1 ? 'Document' : 'Documents'} Chosen</div>
          {files.map((f, i) => (
            <div key={`${f.name}${i}`} data-import-file="" style={{ display: 'flex', alignItems: 'center', gap: 10, fontSize: FS.body, padding: '4px 0', borderBottom: `1px solid ${LINE}` }}>
              <span style={{ flex: 1, minWidth: 0, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{f.name}</span>
              <span style={muted}>{Math.max(1, Math.round(f.size / 1024))} KB</span>
              <button type="button" onClick={() => onChange({ files: files.filter((_, n) => n !== i), errors: [], text })} style={BTN_S}>Remove</button>
            </div>
          ))}
        </div>
      )}
      <div style={{ ...SMALL_LABEL, margin: '14px 0 6px' }}>Or Paste The Text Of One Document</div>
      <textarea value={text} disabled={files.length > 0} onChange={(e) => onChange({ files, errors: [], text: e.target.value })} placeholder={files.length ? 'Remove the files to paste text instead.' : 'Paste a confirmation email or itinerary here.'}
        style={{ width: '100%', boxSizing: 'border-box', minHeight: 150, resize: 'vertical', fontFamily: 'inherit', fontSize: FS.body, border: `1px solid ${LINE}`, borderRadius: 6, padding: '9px 12px', background: 'var(--surface-card)', color: 'var(--text-primary)', outline: 'none' }} />
      <div style={{ ...muted, fontSize: FS.small, marginTop: 6 }}>Documents are sent to Anthropic&apos;s AI service to be read. Nothing is saved until you press Save.</div>
    </>
  )
}
