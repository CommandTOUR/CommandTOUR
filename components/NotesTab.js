'use client'

import { useEffect, useRef, useState } from 'react'
import { getSupabase } from '../lib/supabase'
import { asNoteHtml, sanitizeNote } from '../lib/notes/sanitize'
import { createNoteSaver, loadEventNote, saveEventNote } from '../lib/notes/store'

const TOOLBAR_BTN = {
  fontFamily: 'Plus Jakarta Sans, sans-serif', fontSize: 15, fontWeight: 600, minWidth: 32, height: 32, padding: '0 8px', borderRadius: 6,
  border: '0.5px solid rgba(255,255,255,0.15)', background: 'rgba(255,255,255,0.08)', color: '#f1f5f9',
  cursor: 'pointer', display: 'flex', alignItems: 'center', justifyContent: 'center', flexShrink: 0,
}

const SELECT_STYLE = {
  fontFamily: 'Plus Jakarta Sans, sans-serif', fontSize: 15, padding: '6px 10px', borderRadius: 6,
  border: '1px solid rgba(255,255,255,0.15)', background: 'rgba(255,255,255,0.08)', color: '#f1f5f9',
  outline: 'none', cursor: 'pointer',
}

const COLOR_SWATCHES = [
  { name: 'White', value: '#f1f5f9' },
  { name: 'Green', value: '#33FF99' },
  { name: 'Amber', value: '#d97706' },
  { name: 'Red', value: '#dc2626' },
  { name: 'Blue', value: '#2563eb' },
]

const FONT_SIZE_OPTIONS = [
  { label: 'Small', px: '12' },
  { label: 'Normal', px: '14' },
  { label: 'Large', px: '18' },
  { label: 'XL', px: '24' },
]

const FONT_SIZE_MAP = { '12': '2', '14': '3', '18': '5', '24': '7' }

function AlignIcon({ align }) {
  const widths = align === 'justify' ? ['100%', '100%', '100%'] : ['100%', '65%', '85%']
  const itemsAlign = align === 'left' ? 'flex-start' : align === 'center' ? 'center' : align === 'right' ? 'flex-end' : 'stretch'
  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 2, width: 16 }}>
      {widths.map((w, i) => (
        <div key={i} style={{ height: 2, width: w, background: 'currentColor', borderRadius: 1, alignSelf: itemsAlign }} />
      ))}
    </div>
  )
}

export default function NotesTab({ eventId }) {
  const [note, setNote] = useState(null) // { eventId, content } once loaded
  const [loadError, setLoadError] = useState('')
  const [saveError, setSaveError] = useState('')
  const [updatedAt, setUpdatedAt] = useState(null)
  const editorRef = useRef(null)
  const saverRef = useRef(null)
  if (!saverRef.current) {
    saverRef.current = createNoteSaver({
      save: (id, content) => saveEventNote(getSupabase(), id, content),
      onSaved: (at) => { setSaveError(''); setUpdatedAt(at) },
      onError: (e) => setSaveError(`Your Last Change Is Not Saved: ${e.message}`),
    })
  }

  useEffect(() => {
    let current = true
    setNote(null); setLoadError(''); setSaveError('')
    loadEventNote(getSupabase(), eventId)
      .then(({ content, updatedAt: at }) => { if (current) { setNote({ eventId, content }); setUpdatedAt(at) } })
      // no editor without the saved note: typing into an empty box would write over it
      .catch((e) => { if (current) setLoadError(e.message) })
    const saver = saverRef.current
    return () => { current = false; saver.flush() }
  }, [eventId])

  useEffect(() => {
    if (note && editorRef.current) editorRef.current.innerHTML = sanitizeNote(asNoteHtml(note.content))
  }, [note])

  const queueSave = () => {
    const editor = editorRef.current
    // the editor element is kept, so a change made just before leaving the tab is still read and saved
    if (editor && note) saverRef.current.edited(note.eventId, () => sanitizeNote(editor.innerHTML))
  }
  const handleBlur = () => { saverRef.current.flush() }

  // pasted formatting is cleaned before it reaches the page
  const handlePaste = (e) => {
    const html = e.clipboardData?.getData('text/html')
    if (!html) return
    e.preventDefault()
    document.execCommand('insertHTML', false, sanitizeNote(html))
    queueSave()
  }

  const exec = (command, value = null) => {
    editorRef.current?.focus()
    document.execCommand(command, false, value)
    queueSave()
  }

  const applyFontSize = (px) => {
    editorRef.current?.focus()
    document.execCommand('fontSize', false, FONT_SIZE_MAP[px])
    const editor = editorRef.current
    if (editor) {
      editor.querySelectorAll(`font[size="${FONT_SIZE_MAP[px]}"]`).forEach(font => {
        font.removeAttribute('size')
        font.style.fontSize = `${px}px`
      })
    }
    queueSave()
  }

  if (loadError) return <div role="alert" style={{ fontSize: 16, color: '#dc2626' }}>Notes Could Not Be Loaded: {loadError}</div>
  if (!note || note.eventId !== eventId) return <div style={{ fontSize: 16, color: '#94a3b8' }}>Loading notes...</div>

  return (
    <div style={{ width: '100%' }}>
      <div style={{ fontSize: 17, fontWeight: 600, marginBottom: 16, color: '#f1f5f9' }}>Notes</div>

      <div className="glass-card" style={{ padding: 12, marginBottom: 10, display: 'flex', flexWrap: 'nowrap', alignItems: 'center', gap: 4, overflowX: 'auto' }}>
        {/* Text style */}
        <button type="button" style={TOOLBAR_BTN} onClick={() => exec('bold')} title="Bold"><b>B</b></button>
        <button type="button" style={{ ...TOOLBAR_BTN, fontStyle: 'italic' }} onClick={() => exec('italic')} title="Italic">I</button>
        <button type="button" style={{ ...TOOLBAR_BTN, textDecoration: 'underline' }} onClick={() => exec('underline')} title="Underline">U</button>
        <button type="button" style={{ ...TOOLBAR_BTN, textDecoration: 'line-through' }} onClick={() => exec('strikeThrough')} title="Strikethrough">S</button>

        <div style={{ width: 1, height: 20, background: 'rgba(255,255,255,0.12)', margin: '0 6px', flexShrink: 0 }} />

        {/* Alignment */}
        <button type="button" style={TOOLBAR_BTN} onClick={() => exec('justifyLeft')} title="Align left"><AlignIcon align="left" /></button>
        <button type="button" style={TOOLBAR_BTN} onClick={() => exec('justifyCenter')} title="Align center"><AlignIcon align="center" /></button>
        <button type="button" style={TOOLBAR_BTN} onClick={() => exec('justifyRight')} title="Align right"><AlignIcon align="right" /></button>
        <button type="button" style={TOOLBAR_BTN} onClick={() => exec('justifyFull')} title="Justify"><AlignIcon align="justify" /></button>

        <div style={{ width: 1, height: 20, background: 'rgba(255,255,255,0.12)', margin: '0 6px', flexShrink: 0 }} />

        {/* Lists */}
        <button type="button" style={TOOLBAR_BTN} onClick={() => exec('insertUnorderedList')} title="Bullet list">• ≡</button>
        <button type="button" style={TOOLBAR_BTN} onClick={() => exec('insertOrderedList')} title="Numbered list">1. ≡</button>

        <div style={{ width: 1, height: 20, background: 'rgba(255,255,255,0.12)', margin: '0 6px', flexShrink: 0 }} />

        {/* Font size */}
        <select style={SELECT_STYLE} defaultValue="14" onChange={e => applyFontSize(e.target.value)}>
          {FONT_SIZE_OPTIONS.map(opt => (
            <option key={opt.px} value={opt.px}>{opt.label} ({opt.px}px)</option>
          ))}
        </select>

        <div style={{ width: 1, height: 20, background: 'rgba(255,255,255,0.12)', margin: '0 6px', flexShrink: 0 }} />

        {/* Text color */}
        {COLOR_SWATCHES.map(c => (
          <div
            key={c.value}
            onClick={() => exec('foreColor', c.value)}
            title={c.name}
            style={{ width: 22, height: 22, borderRadius: '50%', background: c.value, border: '1px solid rgba(255,255,255,0.20)', cursor: 'pointer', flexShrink: 0 }}
          />
        ))}
        <input
          type="color"
          onChange={e => exec('foreColor', e.target.value)}
          title="Custom color"
          style={{ width: 28, height: 28, padding: 0, border: '0.5px solid rgba(255,255,255,0.15)', borderRadius: 6, background: 'transparent', cursor: 'pointer', flexShrink: 0 }}
        />
      </div>

      <div
        ref={editorRef}
        className="notes-editor"
        contentEditable
        suppressContentEditableWarning
        onInput={queueSave}
        onBlur={handleBlur}
        onPaste={handlePaste}
        data-placeholder="Add notes about this event..."
        style={{
          fontFamily: 'Plus Jakarta Sans, sans-serif', fontSize: 16, padding: '14px 16px', borderRadius: 10,
          border: '1px solid rgba(255,255,255,0.15)', background: 'rgba(255,255,255,0.06)', color: '#f1f5f9', caretColor: '#33FF99',
          outline: 'none', width: '100%', minHeight: 400, lineHeight: 1.6,
        }}
      />

      {saveError && <div role="alert" style={{ fontSize: 14, color: '#dc2626', marginTop: 8 }}>{saveError}</div>}

      {updatedAt && (
        <div style={{ fontSize: 14, color: '#64748b', marginTop: 8 }}>
          Last updated {new Date(updatedAt).toLocaleString('en-US', { dateStyle: 'medium', timeStyle: 'short' })}
        </div>
      )}
    </div>
  )
}
